import { describe, expect, it } from "vitest";
import { ApiError, ApiNetworkError } from "@/lib/api/client";
import { formatQuizError } from "./quiz-errors";

describe("Quiz 오류 안내", () => {
  it("API code로 Quiz·인증 상태에 맞는 행동 안내를 고름", () => {
    expect(formatQuizError(new ApiError(404, {
      code: "QUIZ_NOT_FOUND", message: "Quiz를 찾을 수 없습니다.", traceId: "", fieldErrors: [],
    }))).toBe("저장된 Quiz를 찾을 수 없거나 현재 계정에서 접근할 수 없습니다.");
    expect(formatQuizError(new ApiError(401, {
      code: "AUTH_UNAUTHORIZED", message: "로그인 필요", traceId: "", fieldErrors: [],
    }))).toBe("로그인 세션이 만료되었습니다. 다시 로그인해 주세요.");
    expect(formatQuizError(new ApiError(400, {
      code: "COMMON_VALIDATION_ERROR", message: "요청값 확인", traceId: "", fieldErrors: [],
    }))).toBe("Quiz JSON 구조 또는 입력값을 확인해 주세요.");
  });

  it("서버 Field Error와 Trace ID를 유지", () => {
    expect(formatQuizError(new ApiError(400, {
      code: "COMMON_VALIDATION_ERROR",
      message: "요청값을 확인하세요.",
      traceId: "quiz-trace",
      fieldErrors: [{ field: "quizJson.questions[2].choices", message: "선지 배열이 필요합니다." }],
    }))).toContain("quizJson.questions[2].choices: 선지 배열이 필요합니다. (추적 ID: quiz-trace)");
  });

  it("네트워크·Quiz Parser 오류는 원인을 보존하며 알 수 없는 값은 안전한 안내", () => {
    expect(formatQuizError(new ApiNetworkError())).toContain("서버에 연결할 수 없습니다.");
    expect(formatQuizError(new Error("questions[2] 형식 오류"))).toBe("questions[2] 형식 오류");
    expect(formatQuizError({})).toBe("Quiz 요청을 처리하지 못했습니다. 다시 시도해 주세요.");
  });
});
