package com.khuoo.portfolio.tool.service;

import com.khuoo.portfolio.common.error.ApiException;
import com.khuoo.portfolio.common.error.ErrorCode;
import com.khuoo.portfolio.common.error.FieldErrorResponse;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.nio.charset.StandardCharsets;

// Frontend QuizPage 계약과 동일한 Quiz JSON 구조 검증
@Component
public class QuizJsonValidator {

    private static final Set<String> QUESTION_TYPES = Set.of("single", "multiple", "short", "essay");

    // 최상위 Quiz와 문항별 필수 구조 검증
    public void validate(JsonNode quizJson) {
        if (quizJson == null || !quizJson.isObject()) {
            throw invalid("quizJson", "Quiz JSON 객체 필요");
        }

        validateMetadata(quizJson);

        JsonNode questions = quizJson.get("questions");
        if (questions == null || !questions.isArray() || questions.size() == 0) {
            throw invalid("quizJson.questions", "문항 1개 이상 필요");
        }

        Set<String> ids = new HashSet<>();
        long svgBytes = 0;
        for (int index = 0; index < questions.size(); index++) {
            validateQuestion(questions.get(index), ids, index);
            JsonNode blocks = questions.get(index).get("codeBlocks");
            if (blocks != null && blocks.isArray()) {
                for (JsonNode block : blocks) {
                    if (block.isObject() && block.get("language") != null && "svg".equals(block.get("language").stringValue())) {
                        svgBytes += block.get("code").stringValue().getBytes(StandardCharsets.UTF_8).length;
                    }
                }
            }
        }
        if (svgBytes > 1048576) throw invalid("quizJson.questions", "SVG 전체 크기 초과");
    }

    // 현재 Quiz에 속한 실제 ID 또는 ID 없는 문항의 위치 참조만 허용
    public void validateExplanationRequests(JsonNode quizJson, JsonNode explanationRequests) {
        JsonNode questions = quizJson == null ? null : quizJson.get("questions");
        if (questions == null || !questions.isArray() || explanationRequests == null || !explanationRequests.isArray()) {
            throw invalid("explanationRequests", "현재 Quiz의 설명 요청 배열 필요");
        }

        Set<String> available = new HashSet<>();
        for (int index = 0; index < questions.size(); index++) {
            JsonNode id = questions.get(index).get("id");
            available.add(id == null ? positionKey(index) : referenceKey(id));
        }

        Set<String> selected = new HashSet<>();
        for (int index = 0; index < explanationRequests.size(); index++) {
            JsonNode reference = explanationRequests.get(index);
            String key = reference.isObject() ? positionReferenceKey(reference) : referenceKey(reference);
            if (key == null || !available.contains(key) || !selected.add(key)) {
                throw invalid("explanationRequests[" + index + "]", "현재 Quiz의 중복되지 않은 문항 참조 필요");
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
            throw invalid("quizJson.title", "제목은 공백이 아닌 200자 이하 문자열 필요");
        }

        JsonNode description = quizJson.get("description");
        if (description != null && !description.isString()) {
            throw invalid("quizJson.description", "설명은 문자열 필요");
        }
    }

    // 문항 ID·유형·선지·코드 구조 검증
    private void validateQuestion(JsonNode question, Set<String> ids, int index) {
        String field = "quizJson.questions[" + index + "]";
        if (question == null || !question.isObject()) {
            throw invalid(field, "문항 객체 필요");
        }

        JsonNode id = question.get("id");
        if (id != null) {
            String normalizedId;
            if (id.isString() && !id.stringValue().isBlank()) {
                normalizedId = id.stringValue();
            } else if (id.isNumber()) {
                normalizedId = id.toString();
            } else {
                throw invalid(field + ".id", "ID는 공백 아닌 문자열 또는 숫자 필요");
            }
            if (!ids.add(normalizedId)) {
                throw invalid(field + ".id", "문항 ID 중복");
            }
        }

        JsonNode typeValue = question.get("type");
        JsonNode questionValue = question.get("question");
        if (typeValue == null || !typeValue.isString() || !QUESTION_TYPES.contains(typeValue.stringValue())) {
            throw invalid(field + ".type", "지원하는 문항 유형 필요");
        }
        if (questionValue == null || !questionValue.isString() || questionValue.stringValue().isEmpty()) {
            throw invalid(field + ".question", "문항 내용 필요");
        }

        String type = typeValue.stringValue();
        if ("single".equals(type) || "multiple".equals(type)) {
            validateChoices(question.get("choices"), field + ".choices");
        } else if (question.get("choices") != null) {
            throw invalid(field + ".choices", "객관식이 아닌 문항에는 선지 미포함 필요");
        }

        JsonNode codeBlocks = question.get("codeBlocks");
        if (codeBlocks != null) {
            validateCodeBlocks(codeBlocks, field + ".codeBlocks", type, question.get("choices"));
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

    private void validateChoices(JsonNode choices, String field) {
        if (choices == null || !choices.isArray() || choices.size() == 0) {
            throw invalid(field, "선지 1개 이상 필요");
        }
        for (int index = 0; index < choices.size(); index++) {
            JsonNode choice = choices.get(index);
            if (!choice.isString()) {
                throw invalid(field + "[" + index + "]", "선지는 문자열 필요");
            }
        }
    }

    // 문자열 하위 호환과 code 필수 객체 형식 검증
    private void validateCodeBlocks(JsonNode codeBlocks, String field, String type, JsonNode choices) {
        if (!codeBlocks.isArray()) {
            throw invalid(field, "코드 블록 배열 필요");
        }
        for (int index = 0; index < codeBlocks.size(); index++) {
            JsonNode block = codeBlocks.get(index);
            if (block.isString()) {
                continue;
            }
            JsonNode code = block.isObject() ? block.get("code") : null;
            if (code == null || !code.isString()) {
                throw invalid(field + "[" + index + "].code", "코드 블록 문자열 code 값 필요");
            }
            JsonNode language = block.get("language");
            if (language != null && !language.isString()) throw invalid(field + "[" + index + "].language", "언어 문자열 필요");
            boolean svg = language != null && "svg".equals(language.stringValue());
            JsonNode choiceIndex = block.get("choiceIndex");
            if (choiceIndex != null && (!svg || !("single".equals(type) || "multiple".equals(type))
                    || !choiceIndex.isNumber() || !choiceIndex.canConvertToInt()
                    || choiceIndex.decimalValue().stripTrailingZeros().scale() > 0
                    || choiceIndex.intValue() < 0 || choiceIndex.intValue() >= choices.size())) {
                throw invalid(field + "[" + index + "].choiceIndex", "유효한 SVG 선지 위치 필요");
            }
            if (svg && !QuizSvgValidator.valid(code.stringValue())) throw invalid(field + "[" + index + "].code", "안전한 SVG 필요");
        }
    }

    private ApiException invalid(String field, String message) {
        return new ApiException(ErrorCode.COMMON_VALIDATION_ERROR, List.of(new FieldErrorResponse(field, message)));
    }
}
