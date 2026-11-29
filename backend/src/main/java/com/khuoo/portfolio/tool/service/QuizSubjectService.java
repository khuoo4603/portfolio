package com.khuoo.portfolio.tool.service;

import com.khuoo.portfolio.authentication.security.AccountPrincipal;
import com.khuoo.portfolio.common.error.ApiException;
import com.khuoo.portfolio.common.error.ErrorCode;
import com.khuoo.portfolio.common.error.FieldErrorResponse;
import com.khuoo.portfolio.common.util.PortfolioConstants;
import com.khuoo.portfolio.tool.domain.ToolQuizSubject;
import com.khuoo.portfolio.tool.dto.QuizSubjectListResponse;
import com.khuoo.portfolio.tool.dto.QuizSubjectRequest;
import com.khuoo.portfolio.tool.dto.QuizSubjectResponse;
import com.khuoo.portfolio.tool.dto.QuizSubjectUpdateRequest;
import com.khuoo.portfolio.tool.repository.QuizSubjectQueryRepository;
import com.khuoo.portfolio.tool.repository.QuizSubjectRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;

// 현재 Session 계정의 Quiz 과목 CRUD와 소유권 검증
@Service
@RequiredArgsConstructor
public class QuizSubjectService {

    private static final ZoneId SERVICE_ZONE = ZoneId.of("Asia/Seoul");

    private final ToolService toolService;
    private final QuizSubjectRepository quizSubjectRepository;
    private final QuizSubjectQueryRepository quizSubjectQueryRepository;

    // QUIZ 활성 상태 확인 후 현재 계정 과목 목록 조회
    public QuizSubjectListResponse findSubjects(AccountPrincipal currentAccount) {
        toolService.requireEnabled(PortfolioConstants.ToolKey.QUIZ);
        return new QuizSubjectListResponse(
                quizSubjectQueryRepository.findSubjects(currentAccount.id()).stream()
                        .map(QuizSubjectResponse::from)
                        .toList()
        );
    }

    // QUIZ 활성 상태 확인 후 현재 계정 과목 생성
    @Transactional
    public QuizSubjectResponse create(QuizSubjectRequest request, AccountPrincipal currentAccount) {
        toolService.requireEnabled(PortfolioConstants.ToolKey.QUIZ);
        String name = name(request == null ? null : request.name());
        ensureAvailableName(currentAccount.id(), name, null);
        return QuizSubjectResponse.from(
                quizSubjectRepository.save(ToolQuizSubject.create(currentAccount.id(), name))
        );
    }

    // QUIZ 활성 상태 확인 후 현재 계정 과목명 변경
    @Transactional
    public QuizSubjectResponse update(Long subjectId, QuizSubjectUpdateRequest request, AccountPrincipal currentAccount) {
        toolService.requireEnabled(PortfolioConstants.ToolKey.QUIZ);
        ToolQuizSubject subject = requireOwned(subjectId, currentAccount.id());
        if (request == null || (request.name() == null && request.hidden() == null)) {
            throw invalid("name", "변경할 필드 필요");
        }
        if (request.name() != null) {
            if (!request.name().isString()) throw invalid("name", "과목명 문자열 필요");
            String value = request.name().stringValue().strip();
            if (value.isBlank() || value.length() > 100) throw invalid("name", "과목명은 1~100자 필요");
            ensureAvailableName(currentAccount.id(), value, subjectId);
            subject.rename(value, now());
        }
        if (request.hidden() != null) {
            if (!request.hidden().isBoolean()) throw invalid("hidden", "불리언 값 필요");
            subject.changeVisibility(request.hidden().booleanValue(), now());
        }
        quizSubjectRepository.flush();
        quizSubjectRepository.refresh(subject);
        return QuizSubjectResponse.from(subject);
    }

    // QUIZ 활성과 소유권 확인 후 소속 Quiz 선택 처리 및 과목 삭제
    @Transactional
    public void delete(Long subjectId, boolean deleteQuizzes, AccountPrincipal currentAccount) {
        toolService.requireEnabled(PortfolioConstants.ToolKey.QUIZ);
        ToolQuizSubject subject = requireOwned(subjectId, currentAccount.id());
        if (!deleteQuizzes) {
            // FK 연쇄 삭제 이전 연결 해제 SQL의 선행 반영
            quizSubjectRepository.clearQuizSubject(subjectId, currentAccount.id(), now());
            quizSubjectRepository.flush();
        }
        quizSubjectRepository.delete(subject);
    }

    private ToolQuizSubject requireOwned(Long subjectId, Long accountId) {
        return quizSubjectRepository.lockSubjects(accountId).stream()
                .filter(subject -> subject.getId().equals(subjectId))
                .findFirst().orElseThrow(() -> new ApiException(ErrorCode.QUIZ_SUBJECT_NOT_FOUND));
    }

    private ApiException invalid(String field, String message) {
        return new ApiException(ErrorCode.COMMON_VALIDATION_ERROR, List.of(new FieldErrorResponse(field, message)));
    }

    private void ensureAvailableName(Long accountId, String name, Long excludedSubjectId) {
        if (quizSubjectRepository.existsName(accountId, name, excludedSubjectId)) {
            throw new ApiException(ErrorCode.QUIZ_SUBJECT_NAME_CONFLICT);
        }
    }

    private String name(String value) {
        if (value == null) {
            throw new ApiException(ErrorCode.COMMON_VALIDATION_ERROR);
        }
        String normalized = value.strip();
        if (normalized.isBlank() || normalized.length() > 100) {
            throw new ApiException(ErrorCode.COMMON_VALIDATION_ERROR);
        }
        return normalized;
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(SERVICE_ZONE);
    }
}
