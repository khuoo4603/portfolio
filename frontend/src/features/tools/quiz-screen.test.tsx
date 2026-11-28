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
const subject = { id: 3, name: "자료구조", createdAt: "2026-10-09T15:00:00+09:00", updatedAt: "2026-10-09T15:00:00+09:00" };
const savedQuiz: SavedQuiz = {
  ...summary,
  quizJson: examData,
  responseJson: { 0: ["2"], 1: ["1", "3"], 2: "5", 3: "서술 복원" },
  explanationRequests: [],
};
let originalNavigationDescriptor: PropertyDescriptor | undefined;

function loadJson(value = examJson) {
  fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "문제 불러오기" }));
}

function fillAllAnswers() {
  fireEvent.click(screen.getByRole("radio", { name: "2. int" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "1. int" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "3. boolean" }));
  fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("서술형 답안"), { target: { value: "서술 답안" } });
}

function saveQuiz() {
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  const dialog = screen.getByRole("dialog", { name: "퀴즈 저장" });
  fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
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
    expect(within(quizList).getByText("네 유형 확인")).toBeInTheDocument();
    expect(within(quizList).getByText("4문항")).toBeInTheDocument();
    expect(within(quizList).getByRole("button", { name: "이전 문제 열기" })).toHaveTextContent("0문항");

    fireEvent.click(within(quizList).getByRole("button", { name: "저장된 자바 열기" }));
    await waitFor(() => expect(mocks.getQuiz).toHaveBeenCalledWith(summary.id));
    expect(await screen.findByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "2. int" })).toBeInTheDocument();
  });

  it("직접 입력은 파싱된 객체만 기존 API로 등록하고 현재 홈을 유지한다", async () => {
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith({
      title: "자바 기초",
      quizJson: examData,
      responseJson: {},
      subjectId: null,
    }));
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "2. int" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("문제 JSON")).toHaveValue(""));
    expect(screen.getByText("퀴즈 등록 완료")).toBeInTheDocument();
  });

  it("직접 입력 등록은 요청 중 작성한 새 Draft를 성공 응답 뒤에도 보존한다", async () => {
    let resolveCreate: ((quiz: SavedQuiz) => void) | undefined;
    mocks.createQuiz.mockImplementation(() => new Promise<SavedQuiz>((resolve) => { resolveCreate = resolve; }));
    render(<QuizScreen />);
    const input = screen.getByLabelText("문제 JSON");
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
    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: examJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Quiz ID를 확인하지 못했습니다.");
    expect(screen.getByRole("alert")).toHaveTextContent("서버 저장 여부를 확인할 수 없습니다.");
    expect(screen.getByLabelText("문제 JSON")).toHaveValue(examJson);
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.getQuizzes).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("퀴즈 등록 완료")).not.toBeInTheDocument();
  });

  it("직접 입력 오류는 저장 요청 없이 위치 안내와 Draft를 보존한다", async () => {
    render(<QuizScreen />);
    const input = screen.getByLabelText("문제 JSON");
    const invalidJson = JSON.stringify({
      title: "자바 기초", questions: [{ type: "single", question: "선택", choices: ["A", 2] }],
    });
    fireEvent.change(input, { target: { value: invalidJson } });
    fireEvent.click(screen.getByRole("button", { name: "퀴즈 등록" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("questions[0].choices");
    expect(input).toHaveValue(invalidJson);
    expect(mocks.createQuiz).not.toHaveBeenCalled();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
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
    fireEvent.change(screen.getByLabelText("JSON 파일 첨부"), { target: { files: [validFile, invalidFile, retryFile, invalidUtf8] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    await waitFor(() => expect(within(fileList).getByText("퀴즈 등록 완료")).toBeInTheDocument());
    expect(within(fileList).getByText("broken.json — questions 배열이 필요합니다.")).toBeInTheDocument();
    expect(within(fileList).getByText("retry.json — Quiz JSON 구조 또는 입력값을 확인해 주세요. (추적 ID: invalid-trace)")).toBeInTheDocument();
    expect(within(fileList).getByText("encoding.json — UTF-8 인코딩 파일만 등록할 수 있습니다.")).toBeInTheDocument();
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
    const dropZone = screen.getByRole("region", { name: "JSON 파일 등록" });

    expect(fireEvent.dragOver(dropZone, { dataTransfer: { files: [bomFile] } })).toBe(false);
    fireEvent.drop(dropZone, { dataTransfer: { files: [bomFile] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    await waitFor(() => expect(within(fileList).getByText("퀴즈 등록 완료")).toBeInTheDocument());
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.createQuiz.mock.calls[0][0].quizJson).toEqual(examData);
  });

  it("같은 파일을 다시 선택하면 별도 Quiz로 명시 등록한다", async () => {
    const file = new File([examJson], "java.json", { type: "application/json" });
    render(<QuizScreen />);
    const input = screen.getByLabelText("JSON 파일 첨부") as HTMLInputElement;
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
    fireEvent.change(screen.getByLabelText("JSON 파일 첨부"), { target: { files: [file] } });

    const fileList = await screen.findByRole("list", { name: "파일 등록 상태" });
    expect(await within(fileList).findByText("등록 여부 확인 필요")).toBeInTheDocument();
    expect(mocks.createQuiz).toHaveBeenCalledOnce();
    expect(mocks.getQuizzes).toHaveBeenCalledTimes(2);
    expect(within(fileList).getByText(/중복 생성 가능/)).toBeInTheDocument();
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
    expect(screen.getByLabelText("문제 JSON")).toHaveValue("");
    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
  });

  it("전체 홈으로 이동해도 현재 풀이를 보존하고 계속 풀기로 이어간다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    fireEvent.click(await screen.findByRole("radio", { name: "2. int" }));
    fireEvent.click(within(history).getByRole("button", { name: /^전체 퀴즈/ }));

    expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "계속 풀기" })).toBeInTheDocument();
    expect(screen.queryByLabelText("저장 제목")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "계속 풀기" }));

    expect(screen.getByLabelText("저장 제목")).toHaveValue("저장된 자바");
    expect(screen.getByRole("radio", { name: "2. int" })).toBeChecked();
  });

  it("과목 없는 Sidebar 목록은 최근 다섯 개부터 보이고 더 보기로 확장한다", async () => {
    const quizzes = Array.from({ length: 7 }, (_, index) => ({
      ...summary,
      id: 20 + index,
      title: `Quiz ${index + 1}`,
    }));
    mocks.getQuizzes.mockResolvedValueOnce({ items: quizzes });
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    const list = within(history).getByRole("list", { name: "저장된 퀴즈" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(within(history).getByRole("button", { name: "더 보기" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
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

  it("목록 새로고침은 남아 있는 Quiz의 풀이 상태를 보존한다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    await screen.findByRole("radio", { name: "2. int" });
    fireEvent.click(screen.getByRole("radio", { name: "2. int" }));
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    fireEvent.click(screen.getByRole("button", { name: "Quiz 목록 새로고침" }));

    await waitFor(() => expect(screen.getByLabelText("저장 제목")).toHaveValue("저장된 자바"));
    expect(screen.getByRole("radio", { name: "2. int" })).toBeChecked();
    expect(within(history).getByRole("button", { name: "저장된 자바" })).toHaveAttribute("aria-current", "page");
  });

  it("새로고침에서 삭제된 선택 Quiz를 정리하고 전체 홈으로 돌아간다", async () => {
    mocks.getQuizzes.mockResolvedValueOnce({ items: [summary] });
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바" }));
    await screen.findByRole("radio", { name: "2. int" });
    mocks.getQuizzes.mockResolvedValueOnce({ items: [] });
    fireEvent.click(screen.getByRole("button", { name: "Quiz 목록 새로고침" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "전체 퀴즈" })).toBeInTheDocument());
    expect(screen.queryByRole("radio", { name: "2. int" })).not.toBeInTheDocument();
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
    await waitFor(() => expect(screen.getByLabelText("저장 제목")).toHaveValue(olderSummary.title));
    await act(async () => pending[0](savedQuiz));

    expect(screen.getByLabelText("저장 제목")).toHaveValue(olderSummary.title);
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
    expect(within(history).getByRole("button", { name: "자료구조 과목 펼치기" })).toBeInTheDocument();
    expect(within(history).getByText("이전 문제")).toBeInTheDocument();
    expect(within(history).queryByText("과목 없음")).not.toBeInTheDocument();

    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 펼치기" }));
    expect(within(history).getByText("저장된 자바")).toBeInTheDocument();
    expect(within(history).getByRole("button", { name: "저장된 자바 과목 이동 메뉴" })).toBeInTheDocument();
  });

  it("Quiz 행에 제목 Viewport와 통합 Action 영역을 제공한다", async () => {
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    const title = within(history).getByText("저장된 자바");
    const actions = within(history).getByRole("group", { name: "저장된 자바 작업" });

    expect(title).toHaveAttribute("title", "저장된 자바");
    expect(title.parentElement?.className).toContain("savedQuizTitleViewport");
    expect(within(actions).getByRole("button", { name: "저장된 자바 과목 이동 메뉴" })).toBeInTheDocument();
    expect(within(actions).getByRole("button", { name: "저장된 자바 삭제" })).toBeInTheDocument();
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

  it("과목 메뉴에서 삭제 확인을 거쳐 삭제 API를 호출한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "자료구조 과목 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 삭제" }));
    const dialog = screen.getByRole("dialog", { name: "과목 삭제" });
    expect(within(dialog).getByText("과목에 포함된 퀴즈는 삭제되지 않으며, 저장된 퀴즈 목록으로 이동합니다.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "과목 삭제" }));
    await waitFor(() => expect(mocks.deleteQuizSubject).toHaveBeenCalledWith(subject.id));
  });

  it("Quiz 이동은 subjectId만 포함한 PATCH로 처리한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    render(<QuizScreen />);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 자바 과목 이동 메뉴" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "과목 이동" }));
    const dialog = screen.getByRole("dialog", { name: "과목 이동" });
    expect(within(dialog).getByRole("combobox", { name: "이동할 과목" })).toHaveTextContent("과목 없음");
    selectOption("이동할 과목", "자료구조");
    fireEvent.click(within(dialog).getByRole("button", { name: "이동" }));
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(summary.id, { subjectId: subject.id }));
  });

  it("신규 Quiz 저장 Dialog에서 선택한 과목 ID를 함께 저장한다", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    render(<QuizScreen />);
    await screen.findByRole("button", { name: "자료구조 과목 펼치기" });
    loadJson();
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    const dialog = screen.getByRole("dialog", { name: "퀴즈 저장" });
    selectOption("저장 과목", "자료구조");
    fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith(expect.objectContaining({ subjectId: subject.id })));
  });

  it("Desktop Sidebar를 Header 우측 Toggle로 접고 다시 열어도 저장 목록을 유지한다", async () => {
    setQuizViewport("desktop");
    render(<QuizScreen />);

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    const closeToggle = screen.getByRole("button", { name: "저장된 문제 사이드바 닫기" });
    expect(mocks.getQuizzes).toHaveBeenCalledOnce();
    expect(closeToggle).toHaveAttribute("aria-controls", "quiz-history");
    expect(closeToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(history).queryByRole("heading", { name: "저장된 문제" })).not.toBeInTheDocument();
    expect(within(history).queryByText("최근 수정한 순서")).not.toBeInTheDocument();
    expect(within(history).getByRole("button", { name: "저장된 자바" })).toBeInTheDocument();

    fireEvent.click(closeToggle);
    expect(history).toHaveAttribute("aria-hidden", "true");
    expect(history).toHaveAttribute("inert");
    expect(history.className).toContain("quizHistoryCollapsed");
    expect(document.querySelector('[class*="quizLayout"]')?.className).toContain("quizLayoutCollapsed");
    expect(screen.queryByRole("complementary", { name: "저장된 문제" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" }));
    expect(screen.getByRole("complementary", { name: "저장된 문제" })).toHaveTextContent("저장된 자바");
    expect(mocks.getQuizzes).toHaveBeenCalledOnce();
  });

  it("Tablet은 Header Toggle 없이 좌하단 Compact Toggle로 Drawer를 열고 닫는다", async () => {
    setQuizViewport("tablet");
    render(<QuizScreen />);

    const toggle = screen.getByRole("button", { name: "저장된 문제 사이드바 열기" });
    expect(toggle.className).toContain("compactHistoryToggle");
    expect(toggle).toHaveAttribute("aria-controls", "quiz-history");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector('[class*="historyHeaderToggle"]')).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "저장된 문제" })).not.toBeInTheDocument();
    expect(document.getElementById("quiz-history")).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(toggle);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(screen.queryByRole("button", { name: "저장된 문제 사이드바 열기" })).not.toBeInTheDocument();
    expect(document.querySelector('[class*="quizHistoryBackdropOpen"]')).toBeInTheDocument();
    fireEvent.click(within(history).getByRole("button", { name: "저장된 문제 닫기" }));
    expect(screen.queryByRole("complementary", { name: "저장된 문제" })).not.toBeInTheDocument();
    expect(document.getElementById("quiz-history")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" })).toBeInTheDocument();
  });

  it("Mobile은 Header Toggle 대신 좌측 하단 버튼으로 Drawer를 연다", async () => {
    setQuizViewport("mobile");
    render(<QuizScreen />);

    const toggle = screen.getByRole("button", { name: "저장된 문제 사이드바 열기" });
    expect(toggle.className).toContain("compactHistoryToggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(screen.queryByRole("button", { name: "저장된 문제 사이드바 열기" })).not.toBeInTheDocument();
    fireEvent.click(within(history).getByRole("button", { name: "저장된 문제 닫기" }));
    expect(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" })).toBeInTheDocument();
  });

  it("Mobile Drawer를 닫으면 고정 열기 버튼으로 포커스를 복원한다", async () => {
    setQuizViewport("mobile");
    render(<QuizScreen />);

    const toggle = screen.getByRole("button", { name: "저장된 문제 사이드바 열기" });
    toggle.focus();
    fireEvent.click(toggle);
    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(history).getByRole("button", { name: "저장된 문제 닫기" }));
    expect(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" })).toHaveFocus();
  });

  it("Mobile Drawer 키보드 포커스를 Drawer 안에 유지한다", async () => {
    setQuizViewport("mobile");
    render(<QuizScreen />);
    fireEvent.click(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" }));

    const history = await screen.findByRole("complementary", { name: "저장된 문제" });
    const focusable = [...history.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled)")];
    const first = focusable[0];
    const last = focusable.at(-1);
    expect(first).toBeDefined();
    expect(last).toBeDefined();

    last?.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
  });

  it("문제를 불러온 뒤에도 JSON 입력을 유지하고 JSON 토글을 노출하지 않는다", () => {
    render(<QuizScreen />);
    loadJson();

    expect(screen.getByLabelText("문제 JSON")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /문제 JSON (열기|접기)/ })).not.toBeInTheDocument();
  });

  it("질문 헤더에 번호·질문·유형을 한 번만 표시하고 fenced code를 본문에 유지한다", () => {
    render(<QuizScreen />);
    loadJson(JSON.stringify({
      title: "C 언어",
      questions: [{
        id: 1,
        type: "single",
        question: "다음 코드를 실행한 결과는?\n```c\nprintf(\"%d\", 1);\n```\n결과를 고르세요.",
        choices: ["1", "2"],
      }],
    }));

    const question = screen.getByRole("region", { name: "다음 코드를 실행한 결과는?" });
    expect(within(question).getByText("01.")).toBeInTheDocument();
    expect(within(question).getByText("객관식 단일답안")).toBeInTheDocument();
    expect(within(question).getAllByText("다음 코드를 실행한 결과는?")).toHaveLength(1);
    expect(within(question).getByText('printf("%d", 1);')).toBeInTheDocument();
    expect(within(question).getByText("결과를 고르세요.")).toBeInTheDocument();
  });

  it("Quiz 성공 알림은 2초 후 퇴장한다", () => {
    vi.useFakeTimers();
    render(<QuizScreen />);
    loadJson();

    const notification = screen.getAllByRole("status").find((element) => element.textContent?.includes("문제 불러오기 완료"));
    if (!notification) throw new Error("Quiz 알림 상태 영역을 찾을 수 없습니다.");
    expect(notification).toHaveTextContent("문제 불러오기 완료");
    act(() => vi.advanceTimersByTime(1_999));
    expect(notification).toHaveTextContent("문제를 정상적으로 불러왔습니다.");
    act(() => vi.advanceTimersByTime(1));
    act(() => vi.advanceTimersByTime(181));
    expect(screen.queryByText("문제 불러오기 완료")).not.toBeInTheDocument();
  });

  it("알림 닫기 버튼은 대기 Timer 없이 해당 알림을 제거한다", () => {
    vi.useFakeTimers();
    render(<QuizScreen />);
    loadJson();

    fireEvent.click(screen.getByRole("button", { name: "문제 불러오기 완료 알림 닫기" }));
    act(() => vi.advanceTimersByTime(181));
    expect(screen.queryByText("문제 불러오기 완료")).not.toBeInTheDocument();
  });

  it("Quiz 일반 오류 알림은 5초 동안 유지한다", () => {
    vi.useFakeTimers();
    render(<QuizScreen />);
    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: "{" } });
    fireEvent.click(screen.getByRole("button", { name: "문제 불러오기" }));

    expect(screen.getByRole("alert")).toHaveTextContent("문제 불러오기 실패");
    act(() => vi.advanceTimersByTime(4_999));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(181));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("저장 제목을 JSON 입력 아래에 직접 표시하고 별도 저장 정보 영역을 만들지 않는다", () => {
    render(<QuizScreen />);
    loadJson();

    const inputSection = screen.getByRole("region", { name: "JSON Input" });
    const actionBar = screen.getByRole("group", { name: "Quiz 작업" });
    expect(screen.queryByLabelText("Quiz 저장 Toolbar")).not.toBeInTheDocument();
    expect(within(inputSection).getByLabelText("저장 제목")).toBeInTheDocument();
    expect(within(inputSection).queryByRole("region", { name: "저장 정보" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "저장 정보" })).not.toBeInTheDocument();
    expect(within(actionBar).getByRole("button", { name: "저장" })).toBeInTheDocument();
    expect(within(actionBar).queryByRole("button", { name: /문제 JSON (열기|접기)/ })).not.toBeInTheDocument();
    expect(within(actionBar).queryByRole("button", { name: "저장된 문제" })).not.toBeInTheDocument();
  });

  it("알림은 상태 아이콘·내용·닫기 버튼을 함께 제공한다", () => {
    render(<QuizScreen />);
    loadJson();

    const notification = screen.getAllByRole("status").find((element) => element.textContent?.includes("문제 불러오기 완료"));
    if (!notification) throw new Error("Quiz 알림 상태 영역을 찾을 수 없습니다.");
    expect(notification).toHaveTextContent("문제 불러오기 완료");
    expect(notification).toHaveTextContent("문제를 정상적으로 불러왔습니다.");
    expect(notification.querySelector('div[aria-hidden="true"]')).not.toBeNull();
    expect(within(notification).getByRole("button", { name: "문제 불러오기 완료 알림 닫기" })).toBeInTheDocument();
  });

  it("기존 네 유형·Code Block·Copy·Reset 동작을 유지하면서 답안 요약을 실시간 갱신", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    render(<QuizScreen />);
    loadJson();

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
    expect(writeText.mock.calls[0][0]).toContain("코드: Main.java\nSystem.out.println(5);");
    expect(writeText.mock.calls[0][0]).toContain("답: 서술 답안");
    fireEvent.click(screen.getByRole("button", { name: "GPT 문제 생성 지시문 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("출력은 반드시 JSON만 하고")));

    fireEvent.click(screen.getByRole("button", { name: "풀이 초기화" }));
    const resetDialog = screen.getByRole("dialog", { name: "풀이 초기화" });
    fireEvent.click(within(resetDialog).getByRole("button", { name: "취소" }));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "풀이 초기화" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "풀이 초기화" })).getByRole("button", { name: "풀이 초기화" }));
    expect(screen.getByLabelText("문제 JSON")).toHaveValue(examJson);
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("");
  });

  it("새 JSON을 미저장 상태로 열고 POST 이후 답안 변경·PATCH 상태를 갱신", async () => {
    render(<QuizScreen />);
    loadJson();
    expect(screen.getByLabelText("저장 제목")).toHaveValue("자바 기초");
    fillAllAnswers();
    saveQuiz();

    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith({
      title: "자바 기초",
      quizJson: examData,
      responseJson: { 0: ["2"], 1: ["1", "3"], 2: "5", 3: "서술 답안" },
      explanationRequests: [],
      subjectId: null,
    }));
    expect(screen.getByText("저장 완료")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("저장 제목"), { target: { value: "수정 제목" } });
    saveQuiz();
    await waitFor(() => expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({ title: "수정 제목" })));
    expect(mocks.updateQuiz.mock.calls[0][1]).not.toHaveProperty("quizJson");
    expect(screen.getAllByText("저장 완료")).not.toHaveLength(0);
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
    expect(screen.getByText("현재 선택한 Quiz 풀이를 이어갈 수 있습니다.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "저장된 자바 열기" }));
    fireEvent.change(await screen.findByLabelText("단답형 답안"), { target: { value: "수정 답" } });
    fireEvent.click(screen.getByRole("button", { name: /^전체 퀴즈/ }));
    expect(screen.getByText("저장하지 않은 풀이 변경사항이 있습니다.")).toBeInTheDocument();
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
    expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장 안 됨");
    expect(mocks.updateQuiz).toHaveBeenCalledWith(11, expect.objectContaining({
      responseJson: expect.objectContaining({ 2: "제출한 답" }),
    }));
  });

  it("Dirty 상태의 내부 경로 이동을 보류하고 취소 또는 폐기를 명시적으로 선택", () => {
    render(<QuizScreen />);
    loadJson();
    fireEvent.change(screen.getByLabelText("단답형 답안"), { target: { value: "미저장 답" } });

    const firstAttempt = dispatchRouteClick();
    expect(firstAttempt.defaultPrevented).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(dialog).getByText("저장되지 않은 항목: 새 Quiz 및 답안·설명 요청.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(mocks.routerPush).not.toHaveBeenCalled();
    expect(screen.getByLabelText("단답형 답안")).toHaveValue("미저장 답");

    const secondAttempt = dispatchRouteClick();
    expect(secondAttempt.defaultPrevented).toBe(true);
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" }))
      .getByRole("button", { name: "저장하지 않고 이동" }));
    expect(mocks.routerPush).toHaveBeenCalledWith("/tools/links");
    expect(mocks.createQuiz).not.toHaveBeenCalled();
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
    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: examJson } });

    expect(dispatchRouteClick().defaultPrevented).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(dialog).getByText(/등록 전 JSON 입력.*이동하면 해당 내용이 폐기/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "저장 후 이동" })).not.toBeInTheDocument();
    expect(mocks.createQuiz).not.toHaveBeenCalled();
  });

  it("뒤로가기·앞으로가기 이탈을 탐색 API에서 보류하고 취소 선택 시 현재 화면을 유지", async () => {
    const navigationApi = createNavigationApi();
    render(<QuizScreen />);
    loadJson();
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

    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: examJson } });
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
  });

  it("설명 Flag는 답안과 독립 갱신되고 풀이 저장 요청에 포함", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    render(<QuizScreen />);
    loadJson();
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
    await waitFor(() => expect(mocks.createQuiz).toHaveBeenCalledWith(expect.objectContaining({ explanationRequests: [1] })));
    expect(screen.queryByRole("button", { name: "문항 1로 이동" })).toHaveTextContent("Flag");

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
    expect(within(drawer).getByRole("button", { name: "문항 1로 이동" })).toHaveTextContent("Flag");
    fireEvent.click(within(drawer).getByRole("button", { name: "문항 3로 이동" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "답안 미리보기" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("region", { name: "출력값은?" })).toHaveFocus());
  });

  it("제목 없는 JSON에 가짜 제목을 만들지 않고 사용자 입력을 요구", () => {
    render(<QuizScreen />);
    loadJson(JSON.stringify({ questions: [{ type: "short", question: "답은?" }] }));
    expect(screen.getByLabelText("저장 제목")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없음");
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
    expect(screen.getByLabelText("저장 제목")).toHaveValue("저장된 자바");
    expect(screen.getByText("불러오기 완료")).toBeInTheDocument();
  });

  it("잘못된 저장 JSON과 Dirty 교체 취소가 현재 화면을 덮어쓰지 않음", async () => {
    render(<QuizScreen />);
    loadJson();
    let dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    let confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    expect(mocks.getQuiz).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    mocks.getQuiz.mockResolvedValueOnce({ ...savedQuiz, quizJson: { questions: [] } });
    dialog = screen.getByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(confirm).getByRole("button", { name: "저장하지 않고 이동" }));
    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("questions 배열이 필요합니다."));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    mocks.getQuiz.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "상세 조회 실패", traceId: "detail-trace", fieldErrors: [],
    }));
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    fireEvent.click(within(confirm).getByRole("button", { name: "저장하지 않고 이동" }));
    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    await waitFor(() => expect(screen.getAllByRole("alert").at(-1)).toHaveTextContent("상세 조회 실패 (추적 ID: detail-trace)"));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
  });

  it("미저장 문제를 새 JSON으로 교체하기 전에 통합 이탈 확인 Dialog를 사용", () => {
    render(<QuizScreen />);
    loadJson();
    fireEvent.change(screen.getByLabelText("문제 JSON"), { target: { value: JSON.stringify({ ...examData, title: "교체 문제" }) } });
    fireEvent.click(screen.getByRole("button", { name: "문제 불러오기" }));

    const confirm = screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" });
    expect(within(confirm).getByText(/Quiz JSON 수정 초안.*답안 저장에는 포함되지 않으며 이동하면 해당 내용이 폐기/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "문제 불러오기" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장하지 않은 변경사항이 있습니다" })).getByRole("button", { name: "저장하지 않고 이동" }));
    expect(screen.getByRole("heading", { name: "교체 문제" })).toBeInTheDocument();
  });

  it("과목만 있어도 과목과 저장된 퀴즈 섹션 순서로 Empty를 표시", async () => {
    mocks.getQuizSubjects.mockResolvedValueOnce({ items: [subject] });
    mocks.getQuizzes.mockResolvedValueOnce({ items: [] });
    render(<QuizScreen />);
    const dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    expect(await within(dialog).findByText("저장된 문제가 없습니다.")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Quiz", "과목", "저장된 퀴즈"]);
  });

  it("저장 목록 오류에도 Desktop Sidebar Toggle은 동작", async () => {
    mocks.getQuizzes.mockRejectedValueOnce(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "목록 조회 실패", traceId: "list-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("저장 목록 불러오기 실패"));
    fireEvent.click(screen.getByRole("button", { name: "저장된 문제 사이드바 닫기" }));
    expect(screen.queryByRole("complementary", { name: "저장된 문제" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장된 문제 사이드바 열기" }));
    expect(screen.getByRole("complementary", { name: "저장된 문제" })).toBeInTheDocument();
  });

  it("열린 저장본 삭제 후 문제·답안은 유지하고 미저장 상태로 전환", async () => {
    render(<QuizScreen />);
    let dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByText("저장된 자바").closest("button")!);
    await waitFor(() => expect(screen.getByText("불러오기 완료")).toBeInTheDocument());

    dialog = await screen.findByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByRole("button", { name: "저장된 자바 삭제" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "저장된 문제 삭제" })).getByRole("button", { name: "삭제" }));
    await waitFor(() => expect(mocks.deleteQuiz).toHaveBeenCalledWith(11));
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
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
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 문제 삭제" }));
    let confirm = screen.getByRole("dialog", { name: "저장된 문제 삭제" });
    expect(within(confirm).getByText("이전 문제")).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
    expect(mocks.deleteQuiz).not.toHaveBeenCalled();

    dialog = screen.getByRole("complementary", { name: "저장된 문제" });
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 문제 삭제" }));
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
    mocks.createQuiz.mockRejectedValue(new ApiError(503, {
      code: "COMMON_SERVICE_UNAVAILABLE", message: "저장 서비스를 사용할 수 없습니다.", traceId: "quiz-trace", fieldErrors: [],
    }));
    render(<QuizScreen />);
    loadJson();
    saveQuiz();
    await waitFor(() => expect(screen.getByRole("status", { name: "저장 상태" })).toHaveTextContent("저장 실패"));
    expect(screen.getByRole("alert")).toHaveTextContent("저장 서비스를 사용할 수 없습니다. (추적 ID: quiz-trace)");
    expect(screen.getByRole("heading", { name: "자바 기초" })).toBeInTheDocument();
  });
});
