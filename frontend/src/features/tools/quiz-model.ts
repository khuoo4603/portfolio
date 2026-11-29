import { validateQuizSvg } from "./quiz-svg";
import { repairQuizJson } from "./quiz-json-repair";

export type QuizQuestionType = "single" | "multiple" | "short" | "essay";

export type QuizCodeBlock = string | {
  id?: string | number;
  label?: string;
  code: string;
  language?: string;
  choiceIndex?: number;
};

export type QuizQuestion = {
  id?: string | number;
  type: QuizQuestionType;
  question: string;
  choices?: string[];
  codeBlocks?: QuizCodeBlock[];
  rows?: number;
  placeholder?: string;
};

export type QuizExam = {
  title?: string;
  description?: string;
  questions: QuizQuestion[];
};

export type QuizRegistration = {
  title: string;
  quizJson: QuizExam;
};

export type QuizAnswers = Record<number, string | string[]>;
export type QuizQuestionReference = string | number | { position: number };

export type QuizAnswerPreview = {
  items: Array<{
    index: number;
    reference: QuizQuestionReference;
    answer: string;
    answered: boolean;
    explanationRequested: boolean;
  }>;
  total: number;
  answered: number;
  unanswered: number;
  progress: number;
  explanationRequestCount: number;
};

export type NormalizedCodeBlock = {
  label: string;
  code: string;
  key: string;
  language?: string;
  choiceIndex?: number;
};

export type QuestionPart = {
  type: "text" | "code";
  content: string;
  language?: string;
};

// 기존 QuizPage codeBlocks 문자열·객체 형식 정규화
export function normalizeCodeBlocks(question: QuizQuestion): NormalizedCodeBlock[] {
  const codeBlocks: NormalizedCodeBlock[] = [];

  if (Array.isArray(question.codeBlocks)) {
    question.codeBlocks.forEach((block, index) => {
      if (typeof block === "string") {
        codeBlocks.push({ label: "", code: block, key: `field_${index}` });
        return;
      }

      codeBlocks.push({
        label: block && block.label ? String(block.label) : "",
        code: block && block.code ? String(block.code) : "",
        key: block && block.id ? String(block.id) : `field_${index}`,
        ...(block?.language !== undefined ? { language: block.language } : {}),
        ...(block?.choiceIndex !== undefined ? { choiceIndex: block.choiceIndex } : {}),
      });
    });
  }

  return codeBlocks;
}

// 문제 문자열 내부 기존 Fenced Code 분리
export function parseFencedCode(text: unknown): QuestionPart[] {
  const source = String(text || "");
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  const parts: QuestionPart[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: "text", content: source.slice(lastIndex, match.index) });
    }

    parts.push({
      type: "code",
      language: match[1] || "",
      content: match[2] || "",
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < source.length) {
    parts.push({ type: "text", content: source.slice(lastIndex) });
  }

  return parts.length ? parts : [{ type: "text", content: source }];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const REPAIR_ERROR_DETAILS: Record<string, string> = {
  "생략 기호가 포함된 JSON": "문항 생략 표기가 있어 원본 데이터 보존을 확인할 수 없습니다.",
  "JSON 이외의 값 표기": "JSON 표준 값이 아닌 토큰을 포함합니다.",
  "따옴표가 없는 문자열 값": "따옴표가 없는 문자열 값입니다. 해당 값의 따옴표를 확인하세요.",
  "값이 누락된 JSON 필드": "필드 구분자 뒤에 값이 없습니다.",
  "끝난 구분자": "마지막 쉼표나 콜론 뒤에 값이 없습니다.",
  "이어 붙인 문자열": "이어 붙인 문자열은 의미를 추측하지 않고 처리하지 않습니다.",
  "JSON 객체 바깥의 내용": "단일 JSON 객체 바깥의 문자를 확인하세요.",
  "닫는 Markdown Fence가 없습니다.": "Markdown 코드블록의 닫는 Fence를 확인하세요.",
  "문자열 끝에 Escape가 남았습니다.": "문자열 끝의 역슬래시 뒤에 문자가 없습니다.",
  "Unicode Escape 형식이 올바르지 않습니다.": "Unicode Escape는 16진수 네 자리여야 합니다.",
  "주석이 닫히지 않아 자동 복구할 수 없습니다.": "닫히지 않은 블록 주석 뒤의 내용은 확인할 수 없습니다.",
  "문자열이 닫히지 않아 자동 복구할 수 없습니다.": "문자열이 닫히지 않았거나 입력이 잘렸을 수 있습니다.",
  "복구 결과가 허용 범위를 초과했습니다.": "복구 과정에서 구조가 과도하게 추가되어 처리를 중단했습니다.",
};

// JSON 문법 오류에서 확인 가능한 행·열 위치 추출
function syntaxErrorMessage(raw: string, error: unknown, offsetAdjustment = 0, detailOverride?: string) {
  const message = error instanceof Error ? error.message : "JSON 형식을 확인할 수 없습니다.";
  const position = message.match(/position\s+(\d+)/i);
  const detail = detailOverride ?? (/end of json|unexpected end|unterminated/i.test(message)
    ? "입력이 중간에 끝났거나 문자열·구조가 닫히지 않았습니다."
    : /escape|unicode/i.test(message)
      ? "문자열의 Escape 표기가 올바르지 않습니다."
      : /comma|colon|property/i.test(message)
        ? "Key·값 사이의 콜론이나 항목 사이의 쉼표를 확인하세요."
      : "문자열 경계 또는 JSON 구분 기호를 복구할 수 없습니다.");
  if (!position) return `JSON 문법 오류: ${detail} 브라우저가 원문 위치를 제공하지 않았습니다.`;

  const offset = Number(position[1]) + offsetAdjustment;
  const before = raw.slice(0, offset);
  const line = before.split("\n").length;
  const column = offset - before.lastIndexOf("\n");
  return `JSON 문법 오류 (${line}행, ${column}열): ${detail}`;
}

// 기존 QuizPage JSON 구조와 상세 위치 검증
function validateQuestion(value: unknown, index: number, ids: Set<string>): asserts value is QuizQuestion {
  const number = index + 1;
  const path = `questions[${index}]`;
  if (!isRecord(value)) {
    throw new Error(`${path}: ${number}번 문항 구조가 올바르지 않습니다.`);
  }

  if (value.id !== undefined) {
    const id = value.id;
    if (
      typeof id !== "string" && typeof id !== "number"
      || typeof id === "string" && !id.trim()
      || typeof id === "number" && !Number.isFinite(id)
    ) {
      throw new Error(`${path}.id: ${number}번 문항 ID는 비어 있지 않은 문자열 또는 숫자여야 합니다.`);
    }
    const normalizedId = String(id);
    if (ids.has(normalizedId)) {
      throw new Error(`${path}.id: ${number}번 문항 ID가 중복됩니다.`);
    }
    ids.add(normalizedId);
  }

  if (typeof value.type !== "string" || typeof value.question !== "string" || !value.question) {
    throw new Error(`${path}.type: ${number}번 문항에 type 또는 question이 없습니다.`);
  }
  if (!["single", "multiple", "short", "essay"].includes(value.type)) {
    throw new Error(`${path}.type: ${number}번 문항 type은 single, multiple, short, essay만 지원합니다.`);
  }

  if (value.type === "single" || value.type === "multiple") {
    if (!Array.isArray(value.choices) || value.choices.length === 0) {
      throw new Error(`${path}.choices: ${number}번 객관식 문항에 choices가 없습니다.`);
    }
    if (value.choices.some((choice) => typeof choice !== "string")) {
      throw new Error(`${path}.choices: ${number}번 객관식 선지는 문자열 배열만 지원합니다.`);
    }
  } else if ("choices" in value) {
    throw new Error(`${path}.choices: ${number}번 문항은 choices를 가질 수 없습니다.`);
  }

  if (value.codeBlocks !== undefined && value.codeBlocks !== null) {
    if (!Array.isArray(value.codeBlocks)) {
      throw new Error(`${path}.codeBlocks: ${number}번 문항의 codeBlocks 형식이 올바르지 않습니다.`);
    }
    const invalidCodeBlock = value.codeBlocks.some((block) =>
      typeof block !== "string" && (!isRecord(block) || typeof block.code !== "string"));
    if (invalidCodeBlock) {
      throw new Error(`${path}.codeBlocks: ${number}번 문항의 codeBlocks 형식이 올바르지 않습니다.`);
    }
    value.codeBlocks.forEach((block, blockIndex) => {
      if (!isRecord(block)) return;
      const blockPath = `${path}.codeBlocks[${blockIndex}]`;
      if (block.language !== undefined && typeof block.language !== "string") throw new Error(`${blockPath}.language: 언어 문자열이 필요합니다.`);
      if ("choiceIndex" in block && (block.language !== "svg" || !Array.isArray(value.choices)
        || typeof block.choiceIndex !== "number" || !Number.isInteger(block.choiceIndex)
        || block.choiceIndex < 0 || block.choiceIndex >= value.choices.length)) {
        throw new Error(`${blockPath}.choiceIndex: 유효한 SVG 선지 위치가 필요합니다.`);
      }
      if (block.language === "svg" && !validateQuizSvg(block.code as string)) throw new Error(`${blockPath}.code: 안전한 SVG가 필요합니다.`);
    });
  }

  if (value.rows !== undefined && (typeof value.rows !== "number" || !Number.isFinite(value.rows))) {
    throw new Error(`${path}.rows: ${number}번 문항 rows는 숫자여야 합니다.`);
  }
  if (value.placeholder !== undefined && typeof value.placeholder !== "string") {
    throw new Error(`${path}.placeholder: ${number}번 문항 placeholder는 문자열이어야 합니다.`);
  }
}

// JSON.parse 결과를 기존 Quiz 계약으로 좁히고 문항별 오류 위치 검증
function validateExam(value: unknown): asserts value is QuizExam {
  if (!isRecord(value)) {
    throw new Error("JSON 최상위 구조가 올바르지 않습니다.");
  }
  if (value.title !== undefined && typeof value.title !== "string") {
    throw new Error("title: Quiz 제목은 문자열이어야 합니다.");
  }
  if (value.description !== undefined && typeof value.description !== "string") {
    throw new Error("description: Quiz 설명은 문자열이어야 합니다.");
  }
  if (!Array.isArray(value.questions) || value.questions.length === 0) {
    throw new Error("questions 배열이 필요합니다.");
  }

  const ids = new Set<string>();
  value.questions.forEach((question, index) => validateQuestion(question, index, ids));
  let svgBytes = 0;
  for (const question of value.questions as QuizQuestion[]) {
    for (const block of question.codeBlocks ?? []) {
      if (typeof block !== "string" && block.language === "svg") svgBytes += new TextEncoder().encode(block.code).length;
    }
  }
  if (svgBytes > 1048576) throw new Error("questions: SVG 전체 크기가 너무 큽니다.");
}

// 브라우저 JSON 파일의 UTF-8 디코딩과 잘못된 바이트 오류 분리
export async function readQuizFile(file: File): Promise<string> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error("파일을 읽지 못했습니다. 파일을 다시 선택하세요.");
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("UTF-8 인코딩 파일만 등록할 수 있습니다.");
  }
}

// 직접 입력과 파일 등록이 공유하는 기존 Quiz JSON Parser
export function parseExamJson(rawValue: string): QuizExam {
  const raw = rawValue.replace(/^\uFEFF/, "");
  if (!raw.trim()) {
    throw new Error("JSON 내용을 먼저 입력하세요.");
  }

  let data: unknown;
  try {
    const parsed: unknown = JSON.parse(raw);
    data = parsed;
  } catch (error) {
    try {
      data = JSON.parse(repairQuizJson(raw)) as unknown;
    } catch (repairError) {
      const detail = repairError instanceof Error ? REPAIR_ERROR_DETAILS[repairError.message] : undefined;
      throw new Error(syntaxErrorMessage(rawValue, error, rawValue.startsWith("\uFEFF") ? 1 : 0, detail));
    }
  }
  validateExam(data);
  return data;
}

// 등록 가능한 제목을 검증하고 전송할 기존 파싱 객체 구성
export function parseQuizRegistrationJson(rawValue: string): QuizRegistration {
  const quizJson = parseExamJson(rawValue);
  const title = quizJson.title?.trim() ?? "";
  if (!title) {
    throw new Error("title: JSON에 저장할 Quiz 제목을 입력하세요.");
  }
  if (title.length > 200) {
    throw new Error("title: Quiz 제목은 200자 이하여야 합니다.");
  }
  return { title, quizJson };
}

// 기존 QuizPage 문항 유형 한글 Label
export function getTypeLabel(type: QuizQuestionType) {
  if (type === "single") return "객관식 단일답안";
  if (type === "multiple") return "객관식 중복답안";
  if (type === "short") return "단답형";
  return "서술형";
}

function answerValue(question: QuizQuestion, value: string | string[] | undefined) {
  if (question.type === "single" || question.type === "multiple") {
    return Array.isArray(value)
      ? [...value].sort((left, right) => Number(left) - Number(right)).join(", ")
      : "";
  }

  return typeof value === "string" && value.trim() ? value : "";
}

// 실제 ID와 ID가 없는 문항의 위치 식별자 구분
function questionReference(question: QuizQuestion, index: number): QuizQuestionReference {
  return question.id !== undefined ? question.id : { position: index };
}

// 기존 문항 ID와 ID 누락 시 배열 위치 참조 반환
export function getQuizQuestionReference(question: QuizQuestion, index: number): QuizQuestionReference {
  return questionReference(question, index);
}

// 문항 참조를 유형과 위치가 보존되는 비교 키로 정규화
function referenceKey(reference: QuizQuestionReference) {
  if (typeof reference === "string") return `string:${reference}`;
  if (typeof reference === "number") return `number:${String(reference)}`;
  return `position:${reference.position}`;
}

// 실제 문항 참조의 동일성 비교 키 반환
export function getQuizReferenceKey(reference: QuizQuestionReference) {
  return referenceKey(reference);
}

// 문항 ID 또는 위치 기반 비교 키 반환
export function getQuestionReferenceKey(question: QuizQuestion, index: number) {
  return referenceKey(questionReference(question, index));
}

// Flag 상태의 개별 문항 참조 토글
export function toggleExplanationRequest(
  requests: QuizQuestionReference[],
  reference: QuizQuestionReference,
): QuizQuestionReference[] {
  const target = referenceKey(reference);
  return requests.some((item) => referenceKey(item) === target)
    ? requests.filter((item) => referenceKey(item) !== target)
    : [...requests, reference];
}

// 저장된 설명 요청을 현재 Quiz의 유효 문항 참조로 복원
export function restoreExplanationRequests(exam: QuizExam, value: unknown): QuizQuestionReference[] {
  if (!Array.isArray(value)) return [];

  const available = new Map(exam.questions.map((question, index) => {
    const reference = questionReference(question, index);
    return [referenceKey(reference), reference] as const;
  }));
  const restored = new Map<string, QuizQuestionReference>();
  value.forEach((item) => {
    let candidate: QuizQuestionReference | null = null;
    if (typeof item === "string" && item.trim()) {
      candidate = item;
    } else if (typeof item === "number" && Number.isFinite(item)) {
      candidate = item;
    } else if (
      isRecord(item)
      && Object.keys(item).length === 1
      && typeof item.position === "number"
      && Number.isInteger(item.position)
      && item.position >= 0
      && item.position < exam.questions.length
      && exam.questions[item.position].id === undefined
    ) {
      candidate = { position: item.position };
    }

    if (candidate === null) return;
    const key = referenceKey(candidate);
    const reference = available.get(key);
    if (reference !== undefined) restored.set(key, reference);
  });
  return [...restored.values()];
}

// 네 문항 유형의 유효 답안과 진행률을 기존 상태에서 계산
export function getQuizAnswerPreview(
  exam: QuizExam,
  answers: QuizAnswers,
  explanationRequests: QuizQuestionReference[],
): QuizAnswerPreview {
  const requested = new Set(restoreExplanationRequests(exam, explanationRequests).map(referenceKey));
  const items = exam.questions.map((question, index) => {
    const value = answers[index];
    let answer = "미작성";
    let answered = false;

    if (question.type === "single" || question.type === "multiple") {
      const maxChoice = question.choices?.length ?? 0;
      const selected = Array.isArray(value)
        ? [...new Set(value.filter((choice) => /^\d+$/.test(choice) && Number(choice) >= 1 && Number(choice) <= maxChoice))]
            .sort((left, right) => Number(left) - Number(right))
        : [];
      const hasAnswer = question.type === "multiple" && selected.length > 0
        || question.type === "single" && selected.length === 1;
      if (hasAnswer) {
        answer = selected.join(", ");
        answered = true;
      }
    } else if (typeof value === "string" && value.trim()) {
      answer = value.trim();
      answered = true;
    }

    const reference = questionReference(question, index);
    return {
      index,
      reference,
      answer,
      answered,
      explanationRequested: requested.has(referenceKey(reference)),
    };
  });
  const total = items.length;
  const answered = items.filter((item) => item.answered).length;
  const explanationRequestCount = items.filter((item) => item.explanationRequested).length;

  return {
    items,
    total,
    answered,
    unanswered: total - answered,
    progress: total === 0 ? 0 : Math.round((answered / total) * 100),
    explanationRequestCount,
  };
}

// 기존 buildAnswerText 출력 형식과 Flag 채점 지시 보존
export function buildAnswerText(
  exam: QuizExam,
  answers: QuizAnswers,
  explanationRequests: QuizQuestionReference[] = [],
) {
  const lines: string[] = [];
  const requested = new Set(restoreExplanationRequests(exam, explanationRequests).map(referenceKey));
  lines.push(`시험명: ${exam.title || ""}`);
  lines.push(`문항수: ${exam.questions.length}`);
  lines.push("");

  exam.questions.forEach((question, index) => {
    const answer = answerValue(question, answers[index]);
    const explanationRequested = requested.has(referenceKey(questionReference(question, index)));
    const explanationMarker = explanationRequested ? " [자세한 설명 필요]" : "";
    lines.push(`${index + 1}) [${getTypeLabel(question.type)}] ${question.question || ""}`);

    normalizeCodeBlocks(question).filter((block) => block.choiceIndex === undefined).forEach((block) => {
      if (block.label || block.language === "svg") {
        lines.push(`${block.language === "svg" ? "본문 SVG" : "코드"}: ${block.label}`);
      }
      lines.push(block.code || "");
    });

    if (
      (question.type === "single" || question.type === "multiple")
      && Array.isArray(question.choices)
    ) {
      const choiceText = question.choices
        .map((choice, choiceIndex) => `${choiceIndex + 1}.${choice}`)
        .join(" / ");
      lines.push(`선지: ${choiceText}`);
      normalizeCodeBlocks(question).filter((block) => block.choiceIndex !== undefined).forEach((block) => {
        lines.push(`선지 ${block.choiceIndex! + 1} SVG: ${block.label}`);
        lines.push(block.code);
      });
      lines.push(`답: ${answer || "-"}${explanationMarker}`);
    }

    if (question.type === "short" || question.type === "essay") {
      lines.push(`답: ${answer || "-"}${explanationMarker}`);
    }

    lines.push("");
  });

  if (requested.size > 0) {
    lines.push("[자세한 설명 필요] 문항은 정답 여부와 무관하게 핵심 개념, 정답 근거, 풀이 과정 및 필요한 경우 선지별 판단 근거까지 자세히 설명해 주세요.");
  }

  lines.push("채점은 제공한 노트와 문제의 조건을 우선하고, 단답형은 의미가 같은 한국어·영어·동의어와 대소문자·띄어쓰기 차이를 인정해 주세요. 약어·명령어·코드 등 정확한 표기가 요구된 경우에는 그 조건을 적용해 주세요. 서술형은 개념과 근거를 평가하고, 복수 정답이나 출제 오류가 있으면 이를 밝혀 주세요. 제공되지 않은 노트 내용을 만들지 말고, SVG는 표시된 문항과 선지 번호 및 원본 XML을 기준으로 해석해 주세요.");

  return lines.join("\n");
}

// 저장 responseJson의 네 문항 유형별 유효 답안만 안전 복원
export function restoreQuizAnswers(exam: QuizExam, value: unknown): QuizAnswers {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const source = value as Record<string, unknown>;
  return exam.questions.reduce<QuizAnswers>((answers, question, index) => {
    const answer = source[String(index)];

    if (question.type === "single" || question.type === "multiple") {
      if (!Array.isArray(answer)) {
        return answers;
      }
      const maxChoice = question.choices?.length ?? 0;
      const selected = answer
        .filter((item): item is string => typeof item === "string")
        .filter((item) => /^\d+$/.test(item) && Number(item) >= 1 && Number(item) <= maxChoice);
      if (selected.length > 0) {
        answers[index] = question.type === "single" ? [selected[0]] : [...new Set(selected)];
      }
      return answers;
    }

    if (typeof answer === "string") {
      answers[index] = answer;
    }
    return answers;
  }, {});
}
