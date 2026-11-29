import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiNetworkError } from "@/lib/api/client";
import type { SavedQuiz } from "@/types/api";
import QuizScreen from "./quiz-screen";

const mocks = vi.hoisted(() => ({
  createQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
  getQuiz: vi.fn(),
  getQuizzes: vi.fn(),
  updateQuiz: vi.fn(),
  createQuizSubject: vi.fn(),
  deleteQuizSubject: vi.fn(),
  getQuizSubjects: vi.fn(),
  updateQuizSubject: vi.fn(),
  routerPush: vi.fn(),
  userId: 7,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.routerPush }),
}));

vi.mock("./tools-shell", () => ({
  useToolsSession: () => ({
    user: { id: mocks.userId, email: "user@example.test", name: "도구 사용자", role: "USER" },
    hasTool: (toolKey: string) => toolKey === "QUIZ",
  }),
}));
vi.mock("./tools-api", () => ({
  createQuiz: mocks.createQuiz,
  deleteQuiz: mocks.deleteQuiz,
  getQuiz: mocks.getQuiz,
  getQuizzes: mocks.getQuizzes,
  updateQuiz: mocks.updateQuiz,
  createQuizSubject: mocks.createQuizSubject,
  deleteQuizSubject: mocks.deleteQuizSubject,
  getQuizSubjects: mocks.getQuizSubjects,
  updateQuizSubject: mocks.updateQuizSubject,
}));

const examData = {
  title: "자바 기초",
  description: "네 유형 확인",
  questions: [
    { id: 1, type: "single", question: "기본 타입은?", choices: ["String", "int"] },
    { id: 2, type: "multiple", question: "기본 타입을 모두 고르시오.", choices: ["int", "String", "boolean"] },
    { id: 3, type: "short", question: "출력값은?", codeBlocks: [{ label: "Main.java", code: "System.out.println(5);" }] },
    { id: 4, type: "essay", question: "차이를 설명하시오." },
  ],
};
const examJson = JSON.stringify(examData);
const summary = { id: 11, title: "저장된 자바", subjectId: null, createdAt: "2026-08-27T00:00:00Z", updatedAt: "2026-08-28T00:00:00Z", description: "네 유형 확인", questionCount: 4 };
const olderSummary = { id: 12, title: "이전 문제", subjectId: null, createdAt: "2026-08-25T00:00:00Z", updatedAt: "2026-08-26T00:00:00Z", description: null, questionCount: 0 };
const subject = { id: 3, name: "자료구조", hidden: false, createdAt: "2026-10-09T15:00:00+09:00", updatedAt: "2026-10-09T15:00:00+09:00" };
const savedQuiz: SavedQuiz = {
  ...summary,
  quizJson: examData,
  responseJson: { 0: ["2"], 1: ["1", "3"], 2: "5", 3: "서술 복원" },
  explanationRequests: [],
};
let originalNavigationDescriptor: PropertyDescriptor | undefined;

async function registerJson(value = examJson) {
  fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function loadJson(value = examJson) {
  await registerJson(value);
  const parsed = JSON.parse(value) as typeof examData;
  mocks.getQuiz.mockResolvedValueOnce({
    ...savedQuiz,
    title: parsed.title ?? "자바 기초",
    quizJson: parsed,
    responseJson: {},
    explanationRequests: [],
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  fireEvent.click(await screen.findByRole("button", { name: "저장된 자바 열기" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "퀴즈 JSON Composer" })).not.toBeInTheDocument());
}

function fillAllAnswers() {
  fireEvent.click(screen.getByRole("radio", { name: "2. int" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "1. int" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "3. boolean" }));
  fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("서술형 답안"), { target: { value: "서술 답안" } });
}

function saveQuiz() {
  fireEvent.click(screen.getByRole("button", { name: "풀이 저장" }));
}

function selectOption(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

function dispatchRouteClick(href = "/tools/links") {
  const link = document.createElement("a");
  link.href = href;
  document.body.appendChild(link);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  act(() => link.dispatchEvent(event));
  link.remove();
  return event;
}

function createNavigationApi() {
  const navigation = new EventTarget() as EventTarget & { finished?: Promise<void>; interceptedError?: unknown; interceptCalled?: boolean };
  originalNavigationDescriptor = Object.getOwnPropertyDescriptor(window, "navigation");
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  return navigation;
}

function dispatchHistoryNavigation(navigation: EventTarget & { finished?: Promise<void>; interceptedError?: unknown; interceptCalled?: boolean }, url = new URL("/tools/links", window.location.href).href) {
  const event = Object.assign(new Event("navigate", { cancelable: true }), {
    canIntercept: true,
    navigationType: "traverse",
    destination: { url, key: "quiz-history-entry" },
    intercept: ({ handler }: { handler: () => Promise<void> }) => {
      navigation.interceptCalled = true;
      navigation.finished = handler().catch((error: unknown) => {
        navigation.interceptedError = error;
      });
    },
  });
  act(() => navigation.dispatchEvent(event));
  return navigation;
}

function setQuizViewport(viewport: "desktop" | "tablet" | "mobile") {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === "(min-width: 1024px)"
      ? viewport === "desktop"
      : query === "(max-width: 767px)" && viewport === "mobile",
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

describe("Quiz 저장 Workspace", () => {
  beforeEach(() => {
    mocks.userId = 7;
    mocks.createQuiz.mockReset().mockResolvedValue({ ...savedQuiz, title: "자바 기초" });
    mocks.updateQuiz.mockReset().mockResolvedValue({ ...savedQuiz, title: "수정 제목" });
    mocks.deleteQuiz.mockReset().mockResolvedValue(undefined);
    mocks.getQuiz.mockReset().mockResolvedValue(savedQuiz);
    mocks.getQuizzes.mockReset().mockResolvedValue({ items: [summary] });
    mocks.getQuizSubjects.mockReset().mockResolvedValue({ items: [] });
    mocks.createQuizSubject.mockReset().mockResolvedValue(subject);
    mocks.updateQuizSubject.mockReset().mockResolvedValue(subject);
    mocks.deleteQuizSubject.mockReset().mockResolvedValue(undefined);
    mocks.routerPush.mockReset();
  });

  afterEach(() => {
    cleanup();
    if (originalNavigationDescriptor) Object.defineProperty(window, "navigation", originalNavigationDescriptor);
    else delete (window as Window & { navigation?: EventTarget }).navigation;
    originalNavigationDescriptor = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("전체 Quiz 홈에서 서버 목록 메타데이터를 표시하고 선택한 상세로 전환한다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary, olderSummary] });
    render(<QuizScreen />);

    const quizList = await screen.findByRole("region", { name: "저장된 퀴즈 목록" });
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(within(quizList).getByRole("heading", { name: "저장된 퀴즈" })).toBeInTheDocument();
    expect(within(quizList).getByText("4문항")).toBeInTheDocument();
    expect(within(quizList).getByRole("button", { name: "이전 문제 열기" })).toHaveTextContent("0문항");

    fireEvent.click(within(quizList).getByRole("button", { name: "저장된 자바 열기" }));
    await waitFor(() => expect(mocks.getQuiz).toHaveBeenCalledWith(summary.id));
    expect(await screen.findByRole("heading", { name: "저장된 자바" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "2. int" })).toBeInTheDocument();
  });

  it("선지 SVG 제어와 답안 선택을 독립적으로 처리한다", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#e2e8f0"/></svg>';
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() }));
    const quiz = { ...examData, questions: [{ ...examData.questions[0], codeBlocks: [{ language: "svg", choiceIndex: 0, code: svg }] }] };
    mocks.getQuiz.mockResolvedValueOnce({ ...savedQuiz, quizJson: quiz, responseJson: {} });
    render(<QuizScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "저장된 자바 열기" }));
    const first = await screen.findByRole("radio", { name: "1. String" });
    const second = screen.getByRole("radio", { name: "2. int" });
    fireEvent.click(second);
    fireEvent.click(screen.getByRole("button", { name: "SVG 원본 코드 보기" }));
    expect(second).toBeChecked();
    expect(first).not.toBeChecked();
    expect(screen.getByText(svg)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SVG 이미지 보기" }));
    expect(second).toBeChecked();
    fireEvent.click(first);
    expect(first).toBeChecked();
  });

  it("직접 입력은 파싱된 객체만 기존 API로 등록하고 현재 홈을 유지한다", async () => {
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith({
      title: "자바 기초",
      quizJson: examData,
      responseJson: {},
      subjectId: null,
    }));
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "2. int" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue(""));
    expect(screen.getAllByText("퀴즈 등록 완료")).not.toHaveLength(0);
  });

  it("직접 입력 문법 오류는 자동 복구 후 같은 요청으로 등록", async () => {
    const broken = examJson.replace('"question":"기본 타입은?"', '"question":"기본 타입은 "String"?"');
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: broken } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith({
      title: "자바 기초",
      quizJson: { ...examData, questions: [{ ...examData.questions[0], question: '기본 타입은 "String"?' }, ...examData.questions.slice(1)] },
      responseJson: {},
      subjectId: null,
    }));
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue("");
    expect(screen.getAllByText("퀴즈 등록 완료")).not.toHaveLength(0);
  });

  it("직접 입력 등록은 요청 중 작성한 새 Draft를 성공 응답 뒤에도 보존한다", async () => {
    let resolveCreate: ((quiz: SavedQuiz) => void) | undefined;
    mocks.createQuiz.mockImplementation(() => new Promise<SavedQuiz>((resolve) => { resolveCreate = resolve; }));
    render(<QuizScreen />);
    const input = screen.getByLabelText("퀴즈 JSON 입력");
    fireEvent.change(input, { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));
    fireEvent.change(input, { target: { value: '{"title":"다음 퀴즈","questions":[]}' } });

    await act(async () => resolveCreate?.(savedQuiz));
    expect(input).toHaveValue('{"title":"다음 퀴즈","questions":[]}');
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
  });

  it("등록 응답에서 Quiz ID가 없으면 성공 처리하지 않고 저장 여부를 확인한다", async () => {
    mocks.createQuiz.mockResolvedValueOnce({} as SavedQuiz);
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((element) => element.textContent).join(" ")).toContain("Quiz ID를 확인하지 못했습니다.");
    expect(alerts.map((element) => element.textContent).join(" ")).toContain("서버 저장 여부를 확인할 수 없습니다.");
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue(examJson);
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.getQuizzes).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("퀴즈 등록 완료")).not.toBeInTheDocument();
  });

  it("직접 입력 오류는 저장 요청 없이 위치 안내와 Draft를 보존한다", async () => {
    render(<QuizScreen />);
    const input = screen.getByLabelText("퀴즈 JSON 입력");
    const invalidJson = JSON.stringify({
      title: "자바 기초", questions: [{ type: "single", question: "선택", choices: ["A", 2] }],
    });
    fireEvent.change(input, { target: { value: invalidJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    expect(within(await screen.findByRole("dialog", { name: "JSON 등록 실패" })).getByText(/questions\[0\]\.choices/)).toBeInTheDocument();
    expect(input).toHaveValue(invalidJson);
    expect(mocks.createQuiz).not.toHaveBeenCalled();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("복구 불가능한 직접 입력은 원문을 유지하고 등록 요청을 보내지 않음", async () => {
    const invalid = '{"title":"잘림","questions":[{"type":"short","question":"중간';
    render(<QuizScreen />);
    const input = screen.getByLabelText("퀴즈 JSON 입력");
    fireEvent.change(input, { target: { value: invalid } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    expect(within(await screen.findByRole("dialog", { name: "JSON 등록 실패" })).getByText(/JSON 문법 오류/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(input).toHaveValue(invalid);
    expect(mocks.createQuiz).not.toHaveBeenCalled();
  });

  it("파일 혼합 배치는 유효한 JSON 파일만 순차 등록하고 성공 파일을 재전송하지 않는다", async () => {
    const invalidFile = new File(['{"title":"오류","questions":[]}'], "broken.json", { type: "application/json" });
    const validFile = new File([examJson], "java.json", { type: "application/json" });
    const retryJson = JSON.stringify({ ...examData, title: "재시도 Quiz" });
    const retryFile = new File([retryJson], "retry.json", { type: "application/json" });
    const invalidUtf8 = new File([new Uint8Array([0xff, 0xfe, 0xfd])], "encoding.json", { type: "application/json" });
    mocks.createQuiz
      .mockResolvedValueOnce(savedQuiz)
      .mockRejectedValueOnce(new ApiError(400, {
        code: "COMMON_VALIDATION_ERROR", message: "요청값을 확인하세요.", traceId: "invalid-trace", fieldErrors: [],
      }))
      .mockResolvedValueOnce(savedQuiz);
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("JSON 파일 탐색기"), { target: { files: [validFile, invalidFile, retryFile, invalidUtf8] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    await waitFor(() => expect(within(fileList).getByText("퀴즈 등록 완료")).toBeInTheDocument());
    const errorDialog = await screen.findByRole("dialog", { name: "일부 파일 등록 실패" });
    expect(within(errorDialog).getByText(/questions 배열이 필요합니다/)).toBeInTheDocument();
    expect(within(errorDialog).getByText(/invalid-trace/)).toBeInTheDocument();
    expect(within(errorDialog).getByText(/UTF-8 인코딩/)).toBeInTheDocument();
    fireEvent.click(within(errorDialog).getByRole("button", { name: "확인" }));
    expect(mocks.createQuiz).toHaveBeenCalledTimes(2);
    expect(mocks.createQuiz).toHaveBeenCalledWith({
      title: "자바 기초", quizJson: examData, responseJson: {}, subjectId: null,
    });
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    fireEvent.click(within(fileList).getByRole("button", { name: "다시 시도 retry.json" }));
    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledTimes(3));
    expect(mocks.createQuiz.mock.calls[1][0]).toEqual({
      title: "재시도 Quiz", quizJson: JSON.parse(retryJson), responseJson: {}, subjectId: null,
    });
    expect(mocks.createQuiz.mock.calls[0][0]).not.toHaveProperty("file");
    expect(mocks.createQuiz.mock.calls[0][0]).not.toHaveProperty("fileName");
  });

  it("Drop으로 받은 UTF-8 BOM 파일을 기본 열기 없이 등록한다", async () => {
    const bomFile = new File([new Uint8Array([0xef, 0xbb, 0xbf]), examJson], "bom.json", { type: "application/json" });
    render(<QuizScreen />);
    const dropZone = screen.getByRole("region", { name: "퀴즈 JSON Composer" });

    expect(fireEvent.dragOver(dropZone, { dataTransfer: { types: ["Files"], files: [bomFile] } })).toBe(false);
    fireEvent.drop(dropZone, { dataTransfer: { types: ["Files"], files: [bomFile] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    await waitFor(() => expect(within(fileList).getByText("퀴즈 등록 완료")).toBeInTheDocument());
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.createQuiz.mock.calls[0][0].quizJson).toEqual(examData);
  });

  it("복구 불가 파일만 실패시키고 같은 배치의 정상·복구 파일은 등록", async () => {
    const repaired = examJson.replace('"question":"기본 타입은?"', '"question":"기본 타입은 "String"?"');
    const files = [
      new File([examJson], "valid.json", { type: "application/json" }),
      new File([repaired], "repaired.json", { type: "application/json" }),
      new File(['{"title":"잘림","questions":[{"type":"short","question":"끝'], "truncated.json", { type: "application/json" }),
    ];
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("JSON 파일 탐색기"), { target: { files } });
    const list = await screen.findByRole("list", { name: "파일 등록 상태" });

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledTimes(2));
    const errorDialog = await screen.findByRole("dialog", { name: "일부 파일 등록 실패" });
    expect(within(errorDialog).getByText(/JSON 문법 오류/)).toBeInTheDocument();
    fireEvent.click(within(errorDialog).getByRole("button", { name: "확인" }));
    expect(within(list).getByText("truncated.json")).toBeInTheDocument();
    expect(screen.getAllByRole("alert").map((item) => item.textContent).join(" ")).toContain("일부 파일 등록 실패");
    expect(mocks.createQuiz.mock.calls.map(([payload]) => payload.quizJson)).toEqual([
      examData,
      { ...examData, questions: [{ ...examData.questions[0], question: '기본 타입은 "String"?' }, ...examData.questions.slice(1)] },
    ]);
  });

  it("같은 파일을 다시 선택하면 별도 Quiz로 명시 등록한다", async () => {
    const file = new File([examJson], "java.json", { type: "application/json" });
    render(<QuizScreen />);
    const input = screen.getByLabelText("JSON 파일 탐색기") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    await waitFor(() => expect(within(fileList).getAllByText("퀴즈 등록 완료")).toHaveLength(1));
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledTimes(2));
    expect(within(fileList).getAllByText("퀴즈 등록 완료")).toHaveLength(2);
    expect(within(fileList).getAllByText("java.json")).toHaveLength(2);
  });

  it("응답이 불명확한 파일은 자동 재시도하지 않고 목록 확인 뒤 명시 재시도한다", async () => {
    mocks.createQuiz.mockRejectedValueOnce(new ApiNetworkError());
    const file = new File([examJson], "java.json", { type: "application/json" });
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("JSON 파일 탐색기"), { target: { files: [file] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    expect(await within(fileList).findByText("등록 여부 확인 필요")).toBeInTheDocument();
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.getQuizzes).toHaveBeenCalledTimes(2);
    expect(within(fileList).getByText(/중복될 수/)).toBeInTheDocument();
    fireEvent.click(within(fileList).getByRole("button", { name: "다시 등록 java.json" }));

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledTimes(2));
    expect(await within(fileList).findByText("퀴즈 등록 완료")).toBeInTheDocument();
  });

  it("전체 퀴즈는 서버 목록을 다시 조회하고 새 퀴즈 이동만으로 저장하지 않는다", async () => {
    render(<QuizScreen />);
    await screen.findByRole("region", { name: "저장된 퀴즈 목록" });

    fireEvent.click(screen.getByRole("button", { name: /^전체 퀴즈/ }));
    await waitFor(() => expect(mocks.getQuizzes).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "새 퀴즈" }));

    expect(mocks.createQuiz).not.toHaveBeenCalled();
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue("");
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
  });

  it("전체 홈으로 이동해도 현재 풀이를 보존하고 계속 풀기로 이어간다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    fireEvent.click(await screen.findByRole("radio", { name: "2. int" }));
    fireEvent.click(screen.getByRole("radio", { name: "1. String" }));
    fireEvent.click(within(history).getByRole("button", { name: /^전체 퀴즈/ }));

    const guard = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(guard).getByRole("button", { name: "취소" }));
    expect(screen.getByRole("radio", { name: "1. String" })).toBeChecked();
    saveQuiz();
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, expect.any(Object)));
    fireEvent.click(within(history).getByRole("button", { name: /^전체 퀴즈/ }));

    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장된 자바 열기" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장된 자바 열기" }));
    expect(await screen.findByRole("radio", { name: "2. int" })).toBeChecked();
  });

  it("이미 선택한 저장 Quiz를 다시 눌러도 상세 재조회나 답안 초기화가 없다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    await screen.findByRole("radio", { name: "2. int" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));

    expect(mocks.getQuiz).toHaveBeenCalledOnce();
    expect(screen.getByRole("radio", { name: "2. int" })).toBeChecked();
  });

  it("계정이 바뀌면 이전 Quiz 풀이와 목록을 지우고 새 계정 목록만 표시한다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] }).mockResolvedValue({ items: [olderSummary] });
    const { rerender } = render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    await screen.findByRole("radio", { name: "2. int" });
    mocks.userId = 8;
    rerender(<QuizScreen />);

    expect(await screen.findByRole("button", { name: "이전 문제 열기" })).toBeInTheDocument();
    expect(screen.queryByLabelText("저장 제목")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "2. int" })).not.toBeInTheDocument();
    expect(within(history).queryByText("저장된 자바")).not.toBeInTheDocument();
  });

  it("빠르게 선택한 마지막 Quiz가 먼저 선택된 늦은 상세 응답을 이긴다", async () => {
    const pending: Array<(quiz: SavedQuiz) => void> = [];
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary, olderSummary] });
    mocks.getQuiz.mockImplementation(() => new Promise<SavedQuiz>((resolve) => pending.push(resolve)));
    render(<QuizScreen />);

    const quizList = await screen.findByRole("region", { name: "저장된 퀴즈 목록" });
    fireEvent.click(within(quizList).getByRole("button", { name: "저장된 자바 열기" }));
    fireEvent.click(within(quizList).getByRole("button", { name: "이전 문제 열기" }));
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => pending[1]({ ...savedQuiz, id: olderSummary.id, title: olderSummary.title }));
    await waitFor(() => expect(screen.getByRole("heading", { name: olderSummary.title })).toBeInTheDocument());
    await act(async () => pending[0](savedQuiz));

    expect(screen.getByRole("heading", { name: olderSummary.title })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "2. int" })).toBeChecked();
  });

  it("저장 목록 오류는 다시 시도로 복구하고 실제 응답을 표시한다", async () => {
    mocks.getQuizzes.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "목록 조회 실패", traceId: "list-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);

    expect(await screen.findByText("저장된 Quiz 목록을 불러오지 못했습니다.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("button", { name: "저장된 자바 열기" })).toBeInTheDocument();
  });

  it("과목과 과목 없는 Quiz를 분리하고 과목을 펼쳐 소속 Quiz를 표시한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    mocks.getQuizzes.mockResolvedValueOnce({ items: [
      { ...summary, subjectId: subject.id },
      { ...olderSummary, subjectId: null },
    ] });
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(within(history).getByRole("heading", { name: "과목" })).toBeInTheDocument();
    expect(within(history).getByRole("button", { name: "과목 추가" })).toBeInTheDocument();
    expect(within(history).queryByRole("heading", { name: "저장된 문제" })).not.toBeInTheDocument();
    expect(within(history).getByRole("heading", { name: "저장된 퀴즈" })).toBeInTheDocument();
    expect(within(history).getByRole("button", { name: "자료구조 하위 퀴즈 펼치기" })).toBeInTheDocument();
    expect(within(history).getByText("이전 문제")).toBeInTheDocument();
    expect(within(history).queryByText("과목 없음")).not.toBeInTheDocument();

    fireEvent.click(within(history).getByRole("button", { name: "자료구조 하위 퀴즈 펼치기" }));
    expect(within(history).getByText("저장된 자바")).toBeInTheDocument();
    expect(within(history).getByRole("button", { name: "저장된 자바 관리 메뉴" })).toBeInTheDocument();
  });

  it("과목 생성 Dialog에서 공백 입력을 막고 유효한 이름만 API로 전달한다", async () => {
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "과목 추가" }));
    const dialog = screen.getByRole("dialog", { name: "과목 추가" });

    fireEvent.change(within(dialog).getByLabelText("과목 이름"), { target: { value: "   " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "추가" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("1~100자");
    expect(mocks.createQuizSubject).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("과목 이름"), { target: { value: "  알고리즘  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "추가" }));
    await waitFor(() => expect(mocks.createQuizSubject).toHaveBeenCalledWith("알고리즘"));
  });

  it("과목과 Quiz 삭제 시 별도의 등록 Draft를 보존한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 홈으로 이동" }));
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: "draft" } });
    fireEvent.click(screen.getByRole("button", { name: "과목 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 삭제" }));
    const dialog = await screen.findByRole("dialog", { name: "과목 삭제" });
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue("draft");
    await waitFor(() => expect(within(dialog).getByRole("checkbox")).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("checkbox"));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "과목 삭제" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "과목 삭제" }));
    await waitFor(() => expect(mocks.deleteQuizSubject).toHaveBeenCalledWith(subject.id, true));
    expect(await screen.findByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue("draft");
  });

  it("Quiz를 보존하며 과목을 삭제하면 미저장 풀이와 Flag를 유지한다", async () => {
    const subjectQuiz = { ...summary, subjectId: subject.id };
    mocks.getQuizSubjects.mockResolvedValue({ items: [subject] });
    mocks.getQuizzes.mockResolvedValue({ items: [subjectQuiz] });
    mocks.getQuiz.mockResolvedValue({ ...savedQuiz, subjectId: subject.id });
    mocks.deleteQuizSubject.mockImplementation(async () => {
      mocks.getQuizSubjects.mockResolvedValue({ items: [] });
      mocks.getQuizzes.mockResolvedValue({ items: [{ ...subjectQuiz, subjectId: null }] });
    });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 하위 퀴즈 펼치기" }));
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByLabelText("단답형 답안")).toHaveValue("5"));
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "변경한 답안" } });
    fireEvent.click(screen.getAllByRole("button", { name: "자세한 설명 요청" })[0]);
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 삭제" }));
    const dialog = screen.getByRole("dialog", { name: "과목 삭제" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "과목 삭제" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "과목 삭제" }));
    await waitFor(() => expect(mocks.deleteQuizSubject).toHaveBeenCalledWith(subject.id, false));
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("변경한 답안");
    expect(screen.getByRole("button", { name: "설명 요청 해제" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("변경사항");
  });

  it("Quiz 연쇄 삭제 실패 시 폐기 확인한 미저장 풀이를 유지한다", async () => {
    const subjectQuiz = { ...summary, subjectId: subject.id };
    mocks.getQuizSubjects.mockResolvedValue({ items: [subject] });
    mocks.getQuizzes.mockResolvedValue({ items: [subjectQuiz] });
    mocks.getQuiz.mockResolvedValue({ ...savedQuiz, subjectId: subject.id });
    mocks.deleteQuizSubject.mockRejectedValueOnce(new Error("failed"));
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 하위 퀴즈 펼치기" }));
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByLabelText("단답형 답안")).toHaveValue("5"));
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "미저장" } });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 삭제" }));
    const dialog = screen.getByRole("dialog", { name: "과목 삭제" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "과목 삭제" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "과목 삭제" }));
    const guard = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(guard).getByRole("button", { name: "저장하지 않고 이동" }));
    await waitFor(() => expect(mocks.deleteQuizSubject).toHaveBeenCalledWith(subject.id, true));
    expect(await screen.findByRole("dialog", { name: "과목 삭제" })).toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("미저장");
  });

  it("저장된 Quiz를 보존하며 과목을 삭제해도 불필요한 변경 상태가 생기지 않는다", async () => {
    const subjectQuiz = { ...summary, subjectId: subject.id };
    mocks.getQuizSubjects.mockResolvedValue({ items: [subject] });
    mocks.getQuizzes.mockResolvedValue({ items: [subjectQuiz] });
    mocks.getQuiz.mockResolvedValue({ ...savedQuiz, subjectId: subject.id });
    mocks.deleteQuizSubject.mockImplementation(async () => {
      mocks.getQuizSubjects.mockResolvedValue({ items: [] });
      mocks.getQuizzes.mockResolvedValue({ items: [{ ...subjectQuiz, subjectId: null }] });
    });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 하위 퀴즈 펼치기" }));
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장됨"));
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 삭제" }));
    const dialog = screen.getByRole("dialog", { name: "과목 삭제" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "과목 삭제" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "과목 삭제" }));
    await waitFor(() => expect(mocks.deleteQuizSubject).toHaveBeenCalledWith(subject.id, false));
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장됨");
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("5");
  });

  it("숨김 과목은 전체 목록의 Quiz를 유지하고 복원할 수 있다", async () => {
    const hidden = { ...subject, hidden: true };
    mocks.getQuizSubjects.mockResolvedValue({ items: [hidden] });
    mocks.getQuizzes.mockResolvedValue({ items: [{ ...summary, subjectId: subject.id }] });
    mocks.updateQuizSubject.mockResolvedValue(subject);
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(await screen.findByText("저장된 자바")).toBeInTheDocument();
    const hiddenButton = within(history).getByRole("button", { name: /숨긴 과목/ });
    expect(hiddenButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(hiddenButton);
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 복원" }));
    await waitFor(() => expect(mocks.updateQuizSubject).toHaveBeenCalledWith(subject.id, { hidden: false }));
  });

  it("Quiz 이동은 subjectId만 포함한 PATCH로 처리한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 변경" }));
    const dialog = screen.getByRole("dialog", { name: "과목 이동" });
    expect(within(dialog).getByRole("combobox", { name: "이동할 과목" })).toHaveTextContent("과목 없음");
    selectOption("이동할 과목", "자료구조");
    fireEvent.click(within(dialog).getByRole("button", { name: "이동" }));
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, { subjectId: subject.id }));
  });

  it("등록 전 Composer 입력을 보존하고 풀이 본문은 등록 입력 영역 없이 표시한다", async () => {
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: examJson } });
    expect(screen.getByLabelText("퀴즈 JSON 입력")).toHaveValue(examJson);
    await loadJson();
    expect(screen.queryByLabelText("퀴즈 JSON 입력")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "풀이 저장" })).toBeDisabled();
  });

  it("기존 네 유형·Code Block·Copy·Reset 동작을 유지하면서 답안 요약을 실시간 갱신", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    render(<QuizScreen />);
    fireEvent.click(screen.getByRole("button", { name: "GPT 문제 생성 지시문 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copiedPrompt = String(writeText.mock.calls[0][0]);
    expect(JSON.parse(copiedPrompt.split("Example JSON (format only):\n")[1]).questions).toHaveLength(4);
    await loadJson();

    expect(screen.getByText("Main.java")).toBeInTheDocument();
    expect(screen.getByText("System.out.println(5);")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "풀이 진행률" })).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByText("미작성 4 · 설명 요청 0")).toBeInTheDocument();
    fillAllAnswers();
    expect(screen.getByRole("progressbar", { name: "풀이 진행률" })).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByRole("button", { name: "문항 1로 이동" })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "문항 2로 이동" })).toHaveTextContent("1, 3");
    expect(screen.getByRole("button", { name: "문항 3로 이동" })).toHaveTextContent("5");
    expect(screen.getByRole("button", { name: "문항 4로 이동" })).toHaveTextContent("서술 답안");

    fireEvent.click(screen.getByRole("button", { name: "문항 포함 답안 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("답: 2")));
    expect(writeText.mock.calls.at(-1)?.[0]).toContain("코드: Main.java\nSystem.out.println(5);");
    expect(writeText.mock.calls.at(-1)?.[0]).toContain("답: 서술 답안");
    fireEvent.click(screen.getByRole("button", { name: "풀이 초기화" }));
    const resetDialog = screen.getByRole("dialog", { name: "풀이 초기화" });
    fireEvent.click(within(resetDialog).getByRole("button", { name: "취소" }));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "풀이 초기화" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "풀이 초기화" })).getByRole("button", { name: "풀이 초기화" }));
    expect(screen.queryByLabelText("퀴즈 JSON 입력")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("");
  });

  it("등록한 Quiz의 풀이 변경은 기존 ID의 response PATCH로 저장", async () => {
    render(<QuizScreen />);
    await loadJson();
    fillAllAnswers();
    saveQuiz();

    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: { 0: ["2"], 1: ["1", "3"], 2: "5", 3: "서술 답안" },
      explanationRequests: [],
    })));
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.updateQuiz.mock.calls[0][1]).not.toHaveProperty("quizJson");
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장됨");
  });

  it("기존 답안 Snapshot은 값 변경 후 원복하면 Clean으로 돌아옴", async () => {
    render(<QuizScreen />);
    const sidebar = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(sidebar).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByLabelText("단답형 답안")).toHaveValue("5"));

    const answer = screen.getByLabelText("단답형 답안");
    fireEvent.change(answer, { target: { value: "임시 답" } });
    fireEvent.change(answer, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: /^전체 퀴즈/ }));
    expect(screen.queryByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장된 자바 열기" }));
    await screen.findByRole("radio", { name: "2. int" });
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("5");
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "수정 답" } });
    fireEvent.click(screen.getByRole("button", { name: /^전체 퀴즈/ }));
    expect(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" })).toHaveTextContent("답안·설명 요청");
  });

  it("저장 중 편집된 답안은 제출 Snapshot에 섞지 않고 Dirty 상태로 보존", async () => {
    let resolveUpdate: ((quiz: SavedQuiz) => void) | undefined;
    mocks.updateQuiz.mockImplementation(() => new Promise<SavedQuiz>((resolve) => { resolveUpdate = resolve; }));
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await screen.findByText("불러오기 완료");
    const answer = screen.getByLabelText("단답형 답안");
    fireEvent.change(answer, { target: { value: "제출한 답" } });
    saveQuiz();

    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledOnce());
    fireEvent.change(answer, { target: { value: "요청 중 추가 입력" } });
    await act(async () => resolveUpdate?.({ ...savedQuiz, responseJson: { 2: "제출한 답" } }));

    expect(answer).toHaveValue("요청 중 추가 입력");
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("변경사항");
    expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: expect.objectContaining({ 2: "제출한 답" }),
    }));
  });

  it("Dirty 상태의 내부 경로 이동을 보류하고 취소 또는 폐기를 명시적으로 선택", async () => {
    render(<QuizScreen />);
    await loadJson();
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "미저장 답" } });

    const firstAttempt = dispatchRouteClick();
    expect(firstAttempt.defaultPrevented).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(dialog).getByText("저장되지 않은 항목: 답안·설명 요청.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(mocks.routerPush).not.toHaveBeenCalled();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("미저장 답");

    const secondAttempt = dispatchRouteClick();
    expect(secondAttempt.defaultPrevented).toBe(true);
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" }))
      .getByRole("button", { name: "저장하지 않고 이동" }));
    expect(mocks.routerPush).toHaveBeenCalledWith("/tools/links");
    expect(mocks.updateQuiz).not.toHaveBeenCalled();
  });

  it("답안만 Dirty인 경우 서버 저장에 성공한 뒤 보류된 내부 경로로 이동", async () => {
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await screen.findByText("불러오기 완료");
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "저장 후 이동 답" } });

    expect(dispatchRouteClick().defaultPrevented).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(dialog).getByRole("button", { name: "저장 후 이동" }));

    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: expect.objectContaining({ 2: "저장 후 이동 답" }),
    })));
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith("/tools/links"));
    expect(mocks.updateQuiz.mock.calls[0][1]).not.toHaveProperty("quizJson");
  });

  it("저장 후 이동 저장 실패는 현재 입력과 보류 화면을 유지", async () => {
    mocks.updateQuiz.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "답안 저장 실패", traceId: "guard-save-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByText("저장된 자바").closest("button")!);
    await screen.findByText("불러오기 완료");
    const answer = screen.getByLabelText("단답형 답안");
    fireEvent.change(answer, { target: { value: "실패 시 유지 답" } });
    dispatchRouteClick();
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" }))
      .getByRole("button", { name: "저장 후 이동" }));

    await waitFor(() => expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장 실패"));
    expect(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" })).toBeInTheDocument();
    expect(answer).toHaveValue("실패 시 유지 답");
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장 실패");
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });

  it("등록 전 JSON Draft는 답안 저장으로 이동하지 않고 입력 폐기만 별도로 안내", () => {
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: examJson } });

    expect(dispatchRouteClick().defaultPrevented).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(dialog).getByText(/등록 전 JSON 입력.*이동하면 해당 내용이 폐기/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "저장 후 이동" })).not.toBeInTheDocument();
    expect(mocks.createQuiz).not.toHaveBeenCalled();
  });

  it("뒤로가기·앞으로가기 이탈을 탐색 API에서 보류하고 취소 선택 시 현재 화면을 유지", async () => {
    const navigationApi = createNavigationApi();
    render(<QuizScreen />);
    await loadJson();
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "미저장 답" } });

    const navigation = dispatchHistoryNavigation(navigationApi);
    expect(navigation.interceptCalled).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));

    await navigation.finished;
    expect(navigation.interceptedError).toMatchObject({ name: "AbortError" });
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("미저장 답");
  });

  it("새로고침·탭 종료는 변경 중에만 브라우저 기본 경고를 요청", () => {
    render(<QuizScreen />);
    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);

    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: examJson } });
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
  });

  it("설명 Flag는 답안과 독립 갱신되고 풀이 저장 요청에 포함", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    render(<QuizScreen />);
    await loadJson();
    const firstQuestion = screen.getByRole("region", { name: "기본 타입은?" });
    const firstFlag = within(firstQuestion).getByRole("button", { name: "자세한 설명 요청" });
    fireEvent.click(firstFlag);

    expect(screen.getByRole("button", { name: "설명 요청 해제" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("미작성 4 · 설명 요청 1")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "풀이 진행률" })).toHaveAttribute("aria-valuenow", "0");

    fireEvent.click(screen.getByRole("button", { name: "문항 포함 답안 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("답: - [자세한 설명 필요]")));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("정답 여부와 무관하게"));

    saveQuiz();
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({ explanationRequests: [1] })));

    fireEvent.click(screen.getByRole("button", { name: "풀이 초기화" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "풀이 초기화" })).getByRole("button", { name: "풀이 초기화" }));
    expect(screen.queryByRole("button", { name: "설명 요청 해제" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    saveQuiz();
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: {},
      explanationRequests: [],
    })));
  });

  it("저장된 설명 Flag를 복원하고 Mobile Drawer에서 같은 실시간 답안을 보여줌", async () => {
    mocks.getQuiz.mockResolvedValueOnce({ ...savedQuiz, explanationRequests: [1, 2] });
    setQuizViewport("mobile");
    render(<QuizScreen />);
    fireEvent.click(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" }));
    const sidebar = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(sidebar).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByLabelText("단답형 답안")).toHaveValue("5"));

    expect(within(screen.getByRole("region", { name: "기본 타입은?" })).getByRole("button", { name: "설명 요청 해제" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "답안 4/4" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "답안 4/4" }));

    const drawer = await screen.findByRole("dialog", { name: "답안 미리보기" });
    expect(within(drawer).getByText("미작성 0 · 설명 요청 2")).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: "문항 3로 이동" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "답안 미리보기" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("region", { name: "출력값은?" })).toHaveFocus());
  });

  it("제목 없는 Quiz JSON은 실제 입력 오류를 표시하고 등록 요청을 보내지 않는다", () => {
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("퀴즈 JSON 입력"), { target: { value: JSON.stringify({ questions: [{ type: "short", question: "답은?" }] }) } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));
    expect(within(screen.getByRole("dialog", { name: "JSON 등록 실패" })).getByText(/title/)).toBeInTheDocument();
    expect(mocks.createQuiz).not.toHaveBeenCalled();
  });

  it("최근 수정순 목록에서 상세과 네 유형 답안을 안전하게 복원", async () => {
    mocks.getQuizzes.mockResolvedValue({ items: [summary, olderSummary] });
    render(<QuizScreen />);
    const dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(mocks.getQuizzes).toHaveBeenCalledOnce();
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("저장된 자바"),
      expect.stringContaining("이전 문제"),
    ]);
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);

    await waitFor(() => expect(mocks.getQuiz).toHaveBeenCalledWith(11));
    expect(screen.getByRole("radio", { name: "2. int" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "1. int" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "3. boolean" })).toBeChecked();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("5");
    expect(screen.getByLabelText("서술형 답안")).toHaveValue("서술 복원");
    expect(screen.getByRole("heading", { name: "저장된 자바" })).toBeInTheDocument();
    expect(screen.getByText("불러오기 완료")).toBeInTheDocument();
  });

  it("잘못된 저장 JSON과 Dirty 교체 취소가 현재 화면을 덮어쓰지 않음", async () => {
    mocks.getQuizzes.mockResolvedValue({ items: [summary, olderSummary] });
    render(<QuizScreen />);
    await loadJson();
    let dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "수정 답" } });
    const previousDetailCalls = mocks.getQuiz.mock.calls.length;
    fireEvent.click(within(dialog).getByText("이전 문제").closest("button")!);
    let confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    expect(mocks.getQuiz).toHaveBeenCalledTimes(previousDetailCalls);
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    mocks.getQuiz.mockResolvedValueOnce({ ...savedQuiz, id: olderSummary.id, title: olderSummary.title, quizJson: { questions: [] } });
    dialog = screen.getByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("이전 문제").closest("button")!);
    confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(confirm).getByRole("button", { name: "저장하지 않고 이동" }));
    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("questions 배열이 필요합니다."));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    mocks.getQuiz.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "상세 조회 실패", traceId: "detail-trace", fieldErrors: [],
    }));
    fireEvent.click(within(dialog).getByText("이전 문제").closest("button")!);
    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    await waitFor(() => expect(screen.getAllByRole("alert").at(-1)).toHaveTextContent("상세 조회 실패 (추적 ID: detail-trace)"));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
  });

  it("JSON 수정 초안의 화면 이동은 통합 이탈 확인 Dialog를 사용", async () => {
    const navigationApi = createNavigationApi();
    render(<QuizScreen />);
    await loadJson();
    fireEvent.click(screen.getByRole("button", { name: "Quiz 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Quiz JSON 수정" }));
    const editor = within(screen.getByRole("dialog", { name: "Quiz JSON 수정" })).getByRole("textbox", { name: "Quiz JSON 편집" });
    fireEvent.change(editor, { target: { value: JSON.stringify({ ...examData, title: "교체 문제" }) } });
    const navigation = dispatchHistoryNavigation(navigationApi);

    const confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(confirm).getByText(/Quiz JSON 수정 초안/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    await navigation.finished;
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    const nextNavigation = dispatchHistoryNavigation(navigationApi);
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" })).getByRole("button", { name: "저장하지 않고 이동" }));
    await nextNavigation.finished;
    expect(nextNavigation.interceptCalled).toBe(true);
  });

  it("열린 저장본 삭제 후 문제·답안은 유지하고 미저장 상태로 전환", async () => {
    render(<QuizScreen />);
    let dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByText("불러오기 완료")).toBeInTheDocument());

    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByRole("button", { name: "저장된 자바 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "삭제" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장된 문제 삭제" })).getByRole("button", { name: "삭제" }));
    await waitFor(() => expect(mocks.deleteQuiz).toHaveBeenCalledWith(11));
    expect(screen.getByRole("heading", { name: "저장된 자바" })).toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("5");
    expect(screen.getByText("삭제 완료")).toBeInTheDocument();
  });

  it("열리지 않은 저장본 삭제 취소·성공이 현재 저장 ID와 답안을 변경하지 않음", async () => {
    mocks.getQuizzes.mockResolvedValue({ items: [summary, olderSummary] });
    render(<QuizScreen />);
    let dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByText("불러오기 완료")).toBeInTheDocument());

    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 문제 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "삭제" }));
    let confirm = screen.getByRole("dialog", { name: "저장된 문제 삭제" });
    expect(within(confirm).getByText("이전 문제")).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    expect(mocks.deleteQuiz).not.toHaveBeenCalled();

    dialog = screen.getByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 문제 관리 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "삭제" }));
    confirm = screen.getByRole("dialog", { name: "저장된 문제 삭제" });
    fireEvent.click(within(confirm).getByRole("button", { name: "삭제" }));
    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    await waitFor(() => expect(mocks.deleteQuiz).toHaveBeenCalledWith(12));
    expect(within(dialog).queryByText("이전 문제")).not.toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("5");
  });

  it("기존 저장본 PATCH 실패 시 ID·답안·Dirty 상태를 유지", async () => {
    mocks.updateQuiz.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "수정 저장 실패", traceId: "update-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);
    const dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByText("불러오기 완료")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "수정 답" } });
    saveQuiz();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("저장 실패"));
    expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: expect.objectContaining({ 2: "수정 답" }),
    }));
    expect(mocks.createQuiz).not.toHaveBeenCalled();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("수정 답");
  });

  it("저장 실패 시 Workspace를 유지하고 Backend Error와 실패 상태를 표시", async () => {
    mocks.updateQuiz.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "저장 서비스를 사용할 수 없습니다.", traceId: "quiz-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "저장된 자바 열기" }));
    await screen.findByRole("radio", { name: "2. int" });
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "저장 실패 뒤 답" } });
    saveQuiz();
    await waitFor(() => expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장 실패"));
    expect(screen.getByRole("alert")).toHaveTextContent("저장 서비스를 사용할 수 없습니다. (추적 ID: quiz-trace)");
    expect(screen.getByRole("heading", { name: "저장된 자바" })).toBeInTheDocument();
  });

  it("현재 과목 홈의 직접 입력 등록은 진입 시점 과목 ID를 API에 전달한다", async () => {
    mocks.getQuizSubjects.mockResolvedValue({ items: [subject] });
    mocks.getQuizzes.mockResolvedValueOnce({ items: [] });
    render(<QuizScreen />);
    const sidebar = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(sidebar).getByRole("button", { name: "자료구조 과목 홈으로 이동" }));
    const input = screen.getByRole("textbox", { name: "퀴즈 JSON 입력" });
    fireEvent.change(input, { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith(expect.objectContaining({
      title: "자바 기초",
      subjectId: subject.id,
      quizJson: examData,
    })));
    expect(screen.getByRole("heading", { name: "자료구조" })).toBeInTheDocument();
  });

  it("중앙 목록의 관리 메뉴에서 제목 변경과 과목 이동을 분리해 실행한다", async () => {
    mocks.getQuizSubjects.mockResolvedValue({ items: [subject] });
    render(<QuizScreen />);
    const row = (await screen.findByRole("button", { name: "저장된 자바 열기" })).closest("li");
    if (!row) throw new Error("Quiz 목록 행을 찾을 수 없습니다.");

    fireEvent.click(within(row).getByRole("button", { name: "저장된 자바 관리 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "이름 변경" }));
    const renameDialog = screen.getByRole("dialog", { name: "Quiz 이름 변경" });
    fireEvent.change(within(renameDialog).getByRole("textbox", { name: "Quiz 이름" }), { target: { value: "새 이름" } });
    mocks.updateQuiz.mockResolvedValueOnce({ ...savedQuiz, title: "새 이름" });
    mocks.getQuizzes.mockResolvedValueOnce({ items: [{ ...summary, title: "새 이름" }] });
    fireEvent.click(within(renameDialog).getByRole("button", { name: "변경" }));
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, { title: "새 이름" }));

    fireEvent.click(screen.getAllByRole("button", { name: "새 이름 관리 메뉴" }).at(-1)!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "과목 변경" }));
    selectOption("이동할 과목", "자료구조");
    fireEvent.click(screen.getByRole("button", { name: "이동" }));
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, { subjectId: subject.id }));
  });

  it("JSON 편집은 명시적 Solver 메뉴에서 열고 저장 시 기존 Quiz JSON만 PATCH한다", async () => {
    render(<QuizScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "저장된 자바 열기" }));
    await screen.findByRole("radio", { name: "2. int" });
    await screen.findByRole("heading", { name: "저장된 자바" });
    fireEvent.click(screen.getByRole("button", { name: "Quiz 관리 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Quiz JSON 수정" }));

    const editDialog = screen.getByRole("dialog", { name: "Quiz JSON 수정" });
    const editInput = within(editDialog).getByRole("textbox", { name: "Quiz JSON 편집" });
    fireEvent.change(editInput, { target: { value: JSON.stringify({ ...examData, title: "수정 JSON" }) } });
    fireEvent.click(within(editDialog).getByRole("button", { name: "JSON 수정 저장" }));

    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, {
      quizJson: { ...examData, title: "수정 JSON" },
    }));
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장됨");
  });

  it("기존 JSON 수정은 같은 의미의 복구 입력을 저장하지 않아 답안과 Flag를 보존", async () => {
    const original = {
      ...examData,
      questions: [{ ...examData.questions[0], question: "기본 타입은 1~10?" }, ...examData.questions.slice(1)],
    };
    render(<QuizScreen />);
    await loadJson(JSON.stringify(original));
    await screen.findByRole("radio", { name: "2. int" });
    const question = screen.getByRole("region", { name: "기본 타입은 1~10?" });
    fireEvent.click(within(question).getByRole("radio", { name: "2. int" }));
    fireEvent.click(within(question).getByRole("button", { name: "자세한 설명 요청" }));
    fireEvent.click(screen.getByRole("button", { name: "Quiz 관리 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Quiz JSON 수정" }));
    const editor = within(screen.getByRole("dialog", { name: "Quiz JSON 수정" })).getByRole("textbox", { name: "Quiz JSON 편집" });
    fireEvent.change(editor, { target: { value: JSON.stringify(original).replace("1~10", String.raw`1\~10`) } });
    fireEvent.click(screen.getByRole("button", { name: "JSON 수정 저장" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Quiz JSON 수정" })).not.toBeInTheDocument());
    expect(mocks.updateQuiz).not.toHaveBeenCalledWith(summary.id, expect.objectContaining({ quizJson: expect.anything() }));
    expect(within(question).getByRole("radio", { name: "2. int" })).toBeChecked();
    expect(within(question).getByRole("button", { name: "설명 요청 해제" })).toHaveAttribute("aria-pressed", "true");
  });

  it("기존 Quiz JSON 문법을 복구한 후 검증된 객체만 수정 API로 전송", async () => {
    render(<QuizScreen />);
    await loadJson();
    fireEvent.click(screen.getByRole("button", { name: "Quiz 관리 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Quiz JSON 수정" }));
    const editor = within(screen.getByRole("dialog", { name: "Quiz JSON 수정" })).getByRole("textbox", { name: "Quiz JSON 편집" });
    fireEvent.change(editor, { target: { value: examJson.replace('"question":"기본 타입은?"', '"question":"기본 타입은 "String"?"') } });
    fireEvent.click(screen.getByRole("button", { name: "JSON 수정 저장" }));

    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, {
      quizJson: { ...examData, questions: [{ ...examData.questions[0], question: '기본 타입은 "String"?' }, ...examData.questions.slice(1)] },
    }));
  });

  it("복구 불가능한 기존 JSON 수정은 초안과 저장된 풀이를 유지", async () => {
    render(<QuizScreen />);
    await loadJson();
    const question = screen.getByRole("region", { name: "기본 타입은?" });
    fireEvent.click(within(question).getByRole("radio", { name: "2. int" }));
    fireEvent.click(screen.getByRole("button", { name: "Quiz 관리 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Quiz JSON 수정" }));
    const dialog = screen.getByRole("dialog", { name: "Quiz JSON 수정" });
    const editor = within(dialog).getByRole("textbox", { name: "Quiz JSON 편집" });
    const invalid = '{"title":"자바 기초","questions":[{"type":"short","question":"중간';
    fireEvent.change(editor, { target: { value: invalid } });
    fireEvent.click(within(dialog).getByRole("button", { name: "JSON 수정 저장" }));

    const errorDialog = await screen.findByRole("dialog", { name: "JSON 수정 실패" });
    expect(within(errorDialog).getByText(/JSON 문법 오류/)).toBeInTheDocument();
    fireEvent.click(within(errorDialog).getByRole("button", { name: "확인" }));
    expect(editor).toHaveValue(invalid);
    expect(mocks.updateQuiz).not.toHaveBeenCalledWith(summary.id, expect.objectContaining({ quizJson: expect.anything() }));
    expect(within(question).getByRole("radio", { name: "2. int" })).toBeChecked();
  });
});
