package com.khuoo.portfolio.tool.repository;

import com.khuoo.portfolio.tool.domain.Tool;
import com.khuoo.portfolio.tool.domain.ToolLink;
import com.khuoo.portfolio.tool.domain.ToolQuiz;

import java.util.Optional;
import java.util.List;

// Tool 단건 저장·변경 Repository 경계
public interface ToolRepository {

    // Tool Key 기반 Registry 조회
    Optional<Tool> findTool(String toolKey);

    // Tool Link 식별자 조회
    Optional<ToolLink> findLink(Long linkId);

    // Tool Link 전체의 배타 잠금 조회
    List<ToolLink> findLinksForUpdate();

    // 신규 Tool Link 저장
    ToolLink saveLink(ToolLink link);

    // Tool Link 삭제
    void deleteLink(ToolLink link);

    // 사용자 소유 Quiz 단건 조회
    Optional<ToolQuiz> findOwnedQuiz(Long quizId, Long accountId);

    // 수정 대상 Quiz의 배타 잠금 조회
    Optional<ToolQuiz> findOwnedQuizForUpdate(Long quizId, Long accountId);

    // 신규 Quiz 저장
    ToolQuiz saveQuiz(ToolQuiz quiz);

    // Quiz 삭제
    void deleteQuiz(ToolQuiz quiz);

    // 변경 SQL 즉시 반영
    void flush();
}
