package com.khuoo.portfolio.tool.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import tools.jackson.databind.JsonNode;

// 과목 부분 변경 요청의 생략 및 null 구분
public record QuizSubjectUpdateRequest(
        @Schema(description = "과목명", implementation = String.class) JsonNode name,
        @Schema(description = "숨김 여부", implementation = Boolean.class) JsonNode hidden
) {
}
