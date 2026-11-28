package com.khuoo.portfolio.tool.repository;

import com.khuoo.portfolio.tool.domain.Tool;
import com.khuoo.portfolio.tool.domain.ToolLink;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

// JPA 기반 Tool Launcher와 Links 목록 조회 구현
@Repository
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ToolQueryRepositoryImpl implements ToolQueryRepository {

    private final EntityManager entityManager;

    // 활성 상태와 고정 Tool Key 순서 기반 Registry 조회
    @Override
    public List<Tool> findEnabledTools() {
        return entityManager.createQuery("""
                        SELECT tool
                        FROM Tool tool
                        WHERE tool.enabled = true
                        ORDER BY tool.toolKey DESC
                        """, Tool.class)
                .getResultList();
    }

    // 비활성 포함 고정 Tool Key 순서 기반 Registry 전체 조회
    @Override
    public List<Tool> findTools() {
        return entityManager.createQuery("""
                        SELECT tool
                        FROM Tool tool
                        ORDER BY tool.toolKey DESC
                        """, Tool.class)
                .getResultList();
    }

    // 공개 상태와 표시 순서를 반영한 Tool Link 전체 조회
    @Override
    public List<ToolLink> findEnabledLinks() {
        return entityManager.createQuery("""
                        SELECT link
                        FROM ToolLink link
                        WHERE link.enabled = true
                        ORDER BY link.displayOrder ASC, link.id ASC
                        """, ToolLink.class)
                .getResultList();
    }

    // 비활성 포함 표시 순서 기반 Tool Link 전체 조회
    @Override
    public List<ToolLink> findLinks() {
        return entityManager.createQuery("""
                        SELECT link
                        FROM ToolLink link
                        ORDER BY link.displayOrder ASC, link.id ASC
                        """, ToolLink.class)
                .getResultList();
    }

    // JSONB 본문을 제외한 사용자 소유 Quiz 최근 수정순 요약 조회
    @Override
    public List<QuizSummaryView> findQuizSummaries(Long accountId) {
        List<?> rows = entityManager.createNativeQuery("""
                        SELECT quiz.id,
                               quiz.title,
                               quiz.subject_id,
                               quiz.created_at,
                               quiz.updated_at,
                               CASE
                                   WHEN jsonb_typeof(quiz.quiz_json -> 'description') = 'string'
                                       THEN quiz.quiz_json ->> 'description'
                                   ELSE NULL
                               END AS description,
                               CASE
                                   WHEN jsonb_typeof(quiz.quiz_json -> 'questions') = 'array'
                                       THEN jsonb_array_length(quiz.quiz_json -> 'questions')
                                   ELSE 0
                               END AS question_count
                        FROM tool_quizzes quiz
                        WHERE quiz.account_id = :accountId
                        ORDER BY quiz.updated_at DESC
                        """)
                .setParameter("accountId", accountId)
                .getResultList();

        return rows.stream()
                .map(result -> (Object[]) result)
                .map(row -> new QuizSummaryView(
                        ((Number) row[0]).longValue(),
                        (String) row[1],
                        row[2] == null ? null : ((Number) row[2]).longValue(),
                        utc(row[3]),
                        utc(row[4]),
                        (String) row[5],
                        ((Number) row[6]).intValue()
                ))
                .toList();
    }

    // NativeQuery 시각 값의 UTC OffsetDateTime 변환
    private OffsetDateTime utc(Object value) {
        if (value instanceof Instant instant) {
            return instant.atOffset(ZoneOffset.UTC);
        }
        return (OffsetDateTime) value;
    }
}
