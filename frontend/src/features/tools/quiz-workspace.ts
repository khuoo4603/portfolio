import { getQuizReferenceKey, type QuizAnswers, type QuizQuestionReference } from "./quiz-model";

export type QuizWorkspaceSnapshot = {
  title: string;
  subjectId: number | null;
  quizJson: string;
  answers: string;
  explanationRequests: string;
};

type QuizWorkspaceValues = {
  title: string;
  subjectId: number | null;
  quizJson: unknown;
  answers: QuizAnswers;
  explanationRequests: QuizQuestionReference[];
};

// 저장 비교에 필요한 Quiz 편집 상태를 독립 Snapshot으로 복사
export function createQuizWorkspaceSnapshot(values: QuizWorkspaceValues): QuizWorkspaceSnapshot {
  const answers = Object.entries(values.answers)
    .map(([index, value]) => [
      index,
      Array.isArray(value)
        ? [...new Set(value)].sort((left, right) => Number(left) - Number(right))
        : value.trim(),
    ] as const)
    .filter(([, value]) => Array.isArray(value) ? value.length > 0 : Boolean(value))
    .sort(([left], [right]) => Number(left) - Number(right));

  return {
    title: values.title.trim(),
    subjectId: values.subjectId,
    quizJson: stableJson(values.quizJson),
    answers: JSON.stringify(answers),
    explanationRequests: JSON.stringify([...new Set(values.explanationRequests.map(getQuizReferenceKey))].sort()),
  };
}

// 비교 시점의 답안·원본·Flag 값 대조
export function hasQuizWorkspaceChanges(current: QuizWorkspaceSnapshot, saved: QuizWorkspaceSnapshot) {
  return current.title !== saved.title
    || current.subjectId !== saved.subjectId
    || current.quizJson !== saved.quizJson
    || current.answers !== saved.answers
    || current.explanationRequests !== saved.explanationRequests;
}

// 등록 입력 또는 현재 Solver 원본과 다른 JSON Draft 확인
export function hasQuizJsonDraft(rawValue: string, quizJson: unknown | null, composer: boolean) {
  if (composer || quizJson === null) return Boolean(rawValue.trim());
  if (!rawValue.trim()) return true;

  try {
    return stableJson(JSON.parse(rawValue)) !== stableJson(quizJson);
  } catch {
    return true;
  }
}

// 객체 Key 순서를 제외한 Quiz JSON 의미 변경 확인
export function hasQuizJsonChanges(current: unknown, saved: unknown) {
  return stableJson(current) !== stableJson(saved);
}

// 객체 Key 순서 차이를 제외한 JSON 의미 비교 문자열 생성
function stableJson(value: unknown): string {
  return JSON.stringify(sortObjectKeys(value)) ?? "null";
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, sortObjectKeys(child)]));
  }
  return value;
}
