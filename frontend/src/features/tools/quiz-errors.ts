import { ApiError, ApiNetworkError } from "@/lib/api/client";

const QUIZ_ERROR_MESSAGES: Record<string, string> = {
  AUTH_UNAUTHORIZED: "로그인 세션이 만료되었습니다. 다시 로그인해 주세요.",
  AUTH_FORBIDDEN: "이 요청을 수행할 권한이 없습니다.",
  TOOL_NOT_FOUND: "Quiz 기능을 사용할 수 없거나 비활성화되었습니다.",
  QUIZ_NOT_FOUND: "저장된 Quiz를 찾을 수 없거나 현재 계정에서 접근할 수 없습니다.",
  QUIZ_SUBJECT_NOT_FOUND: "선택한 과목을 찾을 수 없습니다. 과목 목록을 새로 고쳐 주세요.",
  COMMON_VALIDATION_ERROR: "Quiz JSON 구조 또는 입력값을 확인해 주세요.",
};

// Backend code와 필드 경로를 이용한 Quiz 화면 오류 안내
export function formatQuizError(error: unknown) {
  if (error instanceof ApiError) {
    const detail = error.response.fieldErrors.length > 0
      ? error.response.fieldErrors.map((item) => `${item.field}: ${item.message}`).join(" ")
      : QUIZ_ERROR_MESSAGES[error.response.code] ?? error.response.message;
    return error.response.traceId ? `${detail} (추적 ID: ${error.response.traceId})` : detail;
  }
  if (error instanceof ApiNetworkError) {
    return `${error.message} 네트워크 상태를 확인하고 다시 시도해 주세요.`;
  }
  if (error instanceof Error && error.message) return error.message;
  return "Quiz 요청을 처리하지 못했습니다. 다시 시도해 주세요.";
}
