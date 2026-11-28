package com.khuoo.portfolio.tool.service;

import com.khuoo.portfolio.common.error.ApiException;
import com.khuoo.portfolio.common.error.ErrorCode;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.util.HashSet;
import java.util.Set;

// Frontend QuizPage 계약과 동일한 Quiz JSON 구조 검증
@Component
public class QuizJsonValidator {

    private static final Set<String> QUESTION_TYPES = Set.of("single", "multiple", "short", "essay");

    // 최상위 Quiz와 문항별 필수 구조 검증
    public void validate(JsonNode quizJson) {
        if (quizJson == null || !quizJson.isObject()) {
            throw invalid();
        }

        validateMetadata(quizJson);

        JsonNode questions = quizJson.get("questions");
        if (questions == null || !questions.isArray() || questions.size() == 0) {
            throw invalid();
        }

        Set<String> ids = new HashSet<>();
        for (JsonNode question : questions) {
            validateQuestion(question, ids);
        }
    }

    // 현재 Quiz에 속한 실제 ID 또는 ID 없는 문항의 위치 참조만 허용
    public void validateExplanationRequests(JsonNode quizJson, JsonNode explanationRequests) {
        JsonNode questions = quizJson == null ? null : quizJson.get("questions");
        if (questions == null || !questions.isArray() || explanationRequests == null || !explanationRequests.isArray()) {
            throw invalid();
        }

        Set<String> available = new HashSet<>();
        for (int index = 0; index < questions.size(); index++) {
            JsonNode id = questions.get(index).get("id");
            available.add(id == null ? positionKey(index) : referenceKey(id));
        }

        Set<String> selected = new HashSet<>();
        for (JsonNode reference : explanationRequests) {
            String key = reference.isObject() ? positionReferenceKey(reference) : referenceKey(reference);
            if (key == null || !available.contains(key) || !selected.add(key)) {
                throw invalid();
            }
        }
    }

    // 선택 Quiz 메타데이터의 기존 문자열 계약 검증
    private void validateMetadata(JsonNode quizJson) {
        JsonNode title = quizJson.get("title");
        if (title != null
                && (!title.isString()
                || title.stringValue().isBlank()
                || title.stringValue().length() > 200)) {
            throw invalid();
        }

        JsonNode description = quizJson.get("description");
        if (description != null && !description.isString()) {
            throw invalid();
        }
    }

    // 문항 ID·유형·선지·코드 구조 검증
    private void validateQuestion(JsonNode question, Set<String> ids) {
        if (question == null || !question.isObject()) {
            throw invalid();
        }

        JsonNode id = question.get("id");
        if (id != null) {
            String normalizedId;
            if (id.isString() && !id.stringValue().isBlank()) {
                normalizedId = id.stringValue();
            } else if (id.isNumber()) {
                normalizedId = id.toString();
            } else {
                throw invalid();
            }
            if (!ids.add(normalizedId)) {
                throw invalid();
            }
        }

        JsonNode typeValue = question.get("type");
        JsonNode questionValue = question.get("question");
        if (typeValue == null
                || !typeValue.isString()
                || !QUESTION_TYPES.contains(typeValue.stringValue())
                || questionValue == null
                || !questionValue.isString()
                || questionValue.stringValue().isEmpty()) {
            throw invalid();
        }

        String type = typeValue.stringValue();
        if ("single".equals(type) || "multiple".equals(type)) {
            validateChoices(question.get("choices"));
        } else if (question.get("choices") != null) {
            throw invalid();
        }

        JsonNode codeBlocks = question.get("codeBlocks");
        if (codeBlocks != null) {
            validateCodeBlocks(codeBlocks);
        }
    }

    private String positionReferenceKey(JsonNode reference) {
        JsonNode position = reference.get("position");
        if (reference.size() != 1 || position == null || !position.isIntegralNumber()
                || !position.canConvertToInt() || position.intValue() < 0) {
            return null;
        }
        return positionKey(position.intValue());
    }

    private String referenceKey(JsonNode reference) {
        if (reference == null) {
            return null;
        }
        if (reference.isString() && !reference.stringValue().isBlank()) {
            return "string:" + reference.stringValue();
        }
        if (reference.isNumber()) {
            return "number:" + reference.decimalValue().stripTrailingZeros().toPlainString();
        }
        return null;
    }

    private String positionKey(int index) {
        return "position:" + index;
    }

    private void validateChoices(JsonNode choices) {
        if (choices == null || !choices.isArray() || choices.size() == 0) {
            throw invalid();
        }
        for (JsonNode choice : choices) {
            if (!choice.isString()) {
                throw invalid();
            }
        }
    }

    // 문자열 하위 호환과 code 필수 객체 형식 검증
    private void validateCodeBlocks(JsonNode codeBlocks) {
        if (!codeBlocks.isArray()) {
            throw invalid();
        }
        for (JsonNode block : codeBlocks) {
            if (block.isString()) {
                continue;
            }
            JsonNode code = block.isObject() ? block.get("code") : null;
            if (code == null || !code.isString()) {
                throw invalid();
            }
        }
    }

    private ApiException invalid() {
        return new ApiException(ErrorCode.COMMON_VALIDATION_ERROR);
    }
}
