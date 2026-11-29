import { describe, expect, it } from "vitest";
import {
  createQuizWorkspaceSnapshot,
  hasQuizJsonDraft,
  hasQuizJsonChanges,
  hasQuizWorkspaceChanges,
} from "./quiz-workspace";

const quizJson = {
  title: "자바",
  questions: [{ id: 1, type: "multiple", question: "선택", choices: ["A", "B"] }],
};

const saved = createQuizWorkspaceSnapshot({
  title: "자바",
  subjectId: 3,
  quizJson,
  answers: { 0: ["2", "1"] },
  explanationRequests: [1, 2],
});

describe("Quiz Workspace 저장 Snapshot", () => {
  it("객체 Key 순서와 복수 선택·Flag 순서 차이는 같은 저장 상태로 판단", () => {
    const current = createQuizWorkspaceSnapshot({
      title: " 자바 ",
      subjectId: 3,
      quizJson: { questions: quizJson.questions, title: "자바" },
      answers: { 0: ["1", "2", "2"] },
      explanationRequests: [2, 1],
    });

    expect(hasQuizWorkspaceChanges(current, saved)).toBe(false);
  });

  it.each([
    ["답안", { answers: { 0: ["1"] } }],
    ["Flag", { explanationRequests: [1] }],
    ["제목", { title: "다른 제목" }],
    ["과목", { subjectId: null }],
    ["원본", { quizJson: { ...quizJson, description: "수정" } }],
  ])("실제 %s 변경은 저장 안 됨으로 판단", (_label, change) => {
    const current = createQuizWorkspaceSnapshot({
      title: "자바",
      subjectId: 3,
      quizJson,
      answers: { 0: ["1", "2"] },
      explanationRequests: [1, 2],
      ...change,
    });

    expect(hasQuizWorkspaceChanges(current, saved)).toBe(true);
  });

  it("등록 Draft와 변경·잘못된 JSON 입력을 감지하고 같은 Quiz JSON은 허용", () => {
    expect(hasQuizJsonDraft(" ", quizJson, true)).toBe(false);
    expect(hasQuizJsonDraft(JSON.stringify(quizJson, null, 2), quizJson, true)).toBe(true);
    expect(hasQuizJsonDraft(JSON.stringify(quizJson, null, 2), quizJson, false)).toBe(false);
    expect(hasQuizJsonDraft('{"questions":', quizJson, false)).toBe(true);
    expect(hasQuizJsonDraft(JSON.stringify({ ...quizJson, title: "수정" }), quizJson, false)).toBe(true);
  });

  it("복구 후 파싱한 의미가 기존 JSON과 같으면 내용 변경으로 보지 않음", () => {
    expect(hasQuizJsonChanges(JSON.parse('{"questions":[{"id":1,"type":"multiple","question":"선택","choices":["A","B"]}],"title":"자바"}'), quizJson)).toBe(false);
    expect(hasQuizJsonChanges({ ...quizJson, title: "다른 제목" }, quizJson)).toBe(true);
  });
});
