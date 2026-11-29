package com.khuoo.portfolio.tool.controller;

import com.khuoo.portfolio.authentication.security.AccountPrincipal;
import com.khuoo.portfolio.common.error.ApiException;
import com.khuoo.portfolio.common.error.ErrorCode;
import com.khuoo.portfolio.common.error.FieldErrorResponse;
import com.khuoo.portfolio.tool.dto.QuizSubjectListResponse;
import com.khuoo.portfolio.tool.dto.QuizSubjectRequest;
import com.khuoo.portfolio.tool.dto.QuizSubjectResponse;
import com.khuoo.portfolio.tool.dto.QuizSubjectUpdateRequest;
import com.khuoo.portfolio.tool.service.QuizSubjectService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

// 인증 사용자 Quiz 과목 관리 API
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/tools/quiz-subjects")
public class QuizSubjectController {

    private final QuizSubjectService quizSubjectService;

    // 현재 사용자 소유 과목 생성순 목록 조회
    @Operation(summary = "Quiz 과목 목록 조회")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Quiz 과목 목록 조회 성공"),
            @ApiResponse(responseCode = "401", description = "비로그인 상태"),
            @ApiResponse(responseCode = "404", description = "Quiz Tool 비활성 상태")
    })
    @GetMapping
    public QuizSubjectListResponse findSubjects(@AuthenticationPrincipal AccountPrincipal currentAccount) {
        return quizSubjectService.findSubjects(currentAccount);
    }

    // 현재 사용자 소유 과목 생성
    @Operation(summary = "Quiz 과목 생성")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Quiz 과목 생성 성공"),
            @ApiResponse(responseCode = "400", description = "과목명 검증 실패"),
            @ApiResponse(responseCode = "401", description = "비로그인 상태"),
            @ApiResponse(responseCode = "403", description = "CSRF 검증 실패"),
            @ApiResponse(responseCode = "409", description = "동일 과목명 존재")
    })
    @PostMapping
    public ResponseEntity<QuizSubjectResponse> create(
            @RequestBody QuizSubjectRequest request,
            @AuthenticationPrincipal AccountPrincipal currentAccount
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(quizSubjectService.create(request, currentAccount));
    }

    // 현재 사용자 소유 과목명과 표시 상태 변경
    @Operation(summary = "Quiz 과목 변경")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Quiz 과목명 변경 성공"),
            @ApiResponse(responseCode = "400", description = "과목명 검증 실패"),
            @ApiResponse(responseCode = "401", description = "비로그인 상태"),
            @ApiResponse(responseCode = "403", description = "CSRF 검증 실패"),
            @ApiResponse(responseCode = "404", description = "과목 없음"),
            @ApiResponse(responseCode = "409", description = "동일 과목명 존재")
    })
    @PatchMapping("/{subjectId}")
    public QuizSubjectResponse update(
            @PathVariable Long subjectId,
            @RequestBody QuizSubjectUpdateRequest request,
            @AuthenticationPrincipal AccountPrincipal currentAccount
    ) {
        return quizSubjectService.update(subjectId, request, currentAccount);
    }

    // 현재 사용자 소유 과목 삭제와 소속 Quiz 선택 처리
    @Operation(summary = "Quiz 과목 삭제", description = "deleteQuizzes 생략 또는 false는 Quiz 보존, true는 연쇄 삭제")
    @ApiResponses({
            @ApiResponse(responseCode = "204", description = "Quiz 과목 삭제 성공"),
            @ApiResponse(responseCode = "400", description = "삭제 옵션 검증 실패"),
            @ApiResponse(responseCode = "401", description = "비로그인 상태"),
            @ApiResponse(responseCode = "403", description = "CSRF 검증 실패"),
            @ApiResponse(responseCode = "404", description = "과목 없음")
    })
    @DeleteMapping("/{subjectId}")
    public ResponseEntity<Void> delete(
            @PathVariable Long subjectId,
            @Parameter(description = "소속 Quiz 연쇄 삭제 여부, 기본 false", example = "false")
            @RequestParam(required = false) String deleteQuizzes,
            @AuthenticationPrincipal AccountPrincipal currentAccount
    ) {
        if (deleteQuizzes != null && !deleteQuizzes.equals("true") && !deleteQuizzes.equals("false")) {
            throw new ApiException(ErrorCode.COMMON_VALIDATION_ERROR,
                    List.of(new FieldErrorResponse("deleteQuizzes", "true 또는 false 필요")));
        }
        quizSubjectService.delete(subjectId, "true".equals(deleteQuizzes), currentAccount);
        return ResponseEntity.noContent().build();
    }
}
