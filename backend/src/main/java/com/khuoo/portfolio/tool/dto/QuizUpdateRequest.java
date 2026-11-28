package com.khuoo.portfolio.tool.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import tools.jackson.databind.JsonNode;

// Quiz 수정 필드의 미전달과 explicit null 구분 요청
public record QuizUpdateRequest(
        @Schema(description = "저장 Quiz 표시 제목", implementation = String.class)
        JsonNode title,

        @Schema(description = "Quiz 문제 원본 JSON", implementation = Object.class)
        JsonNode quizJson,

        @Schema(description = "현재 사용자 풀이 JSON", implementation = Object.class, nullable = true)
        JsonNode responseJson,

        @Schema(description = "상세 설명 요청 문항 ID 배열 또는 위치 참조. 생략 시 기존 상태 유지", type = "array", example = "[]")
        JsonNode explanationRequests,

        @Schema(description = "연결 과목 식별자", implementation = Long.class, nullable = true)
        JsonNode subjectId
) {
}
