import { describe, expect, it } from "vitest";
import {
  buildAnswerText,
  getQuizAnswerPreview,
  normalizeCodeBlocks,
  parseExamJson,
  parseFencedCode,
  parseQuizRegistrationJson,
  restoreExplanationRequests,
  restoreQuizAnswers,
  type QuizExam,
} from "./quiz-model";
import { QUIZ_PROMPT } from "./quiz-prompt";
import { getQuizSvgSize, validateQuizSvg } from "./quiz-svg";

describe("기존 QuizPage 데이터 계약", () => {
  it("SVG viewBox와 명시 크기를 최대 크기 안에서 비율에 맞게 계산", () => {
    const svg = (attrs: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}></svg>`;
    expect(getQuizSvgSize(svg('viewBox="0 0 320 180"'), false)).toEqual({ width: 320, height: 180 });
    expect(getQuizSvgSize(svg('viewBox="0 0 1200 600"'), false)).toEqual({ width: 560, height: 280 });
    expect(getQuizSvgSize(svg('viewBox="0 0 400 1000"'), true)).toEqual({ width: 72, height: 180 });
    expect(getQuizSvgSize(svg('width="200" height="100" viewBox="0 0 1200 600"'), false)).toEqual({ width: 200, height: 100 });
    expect(getQuizSvgSize(svg('width="160" viewBox="0 0 320 180"'), true)).toEqual({ width: 160, height: 90 });
  });
  it("SVG 원문과 선지 연결을 복원하고 위험 XML 및 잘못된 위치를 차단", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><marker id="arrow" markerWidth="4" markerHeight="4"><path d="M0 0 L4 2 L0 4 Z"/></marker><linearGradient id="shade"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M1 1 L50 50" marker-end="url(#arrow)" stroke="url(#shade)"/><text x="2" y="20">A &amp; B</text></svg>';
    expect(validateQuizSvg(svg)).toBe(true);
    expect(validateQuizSvg("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 135\"><rect width=\"320\" height=\"135\" fill=\"#ffffff\"/><defs><linearGradient id=\"bar\" x1=\"0%\" y1=\"0%\" x2=\"100%\" y2=\"0%\"><stop offset=\"0%\" stop-color=\"#60a5fa\"/><stop offset=\"100%\" stop-color=\"#1d4ed8\"/></linearGradient><clipPath id=\"barclip\"><rect x=\"30\" y=\"50\" width=\"260\" height=\"32\" rx=\"8\"/></clipPath></defs><rect x=\"30\" y=\"50\" width=\"260\" height=\"32\" rx=\"8\" fill=\"#e2e8f0\"/><rect x=\"30\" y=\"50\" width=\"195\" height=\"32\" fill=\"url(#bar)\" clip-path=\"url(#barclip)\"/><text x=\"160\" y=\"35\" font-size=\"15\" text-anchor=\"middle\" fill=\"#18263a\">\uc9c4\ud589\ub960</text><text x=\"160\" y=\"110\" font-size=\"15\" text-anchor=\"middle\" fill=\"#18263a\">\uc644\ub8cc 3 / \uc804\uccb4 4</text></svg>")).toBe(true);
    const colorSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="gradient2e8"><stop offset="0" stop-color="#e2e8f0"/></linearGradient><marker id="arrow3e9" markerWidth="4" markerHeight="4"><path d="M0 0 L4 2 L0 4 Z"/></marker><clipPath id="clip2e8"><rect width="10" height="10"/></clipPath></defs><rect width="10" height="10" fill="#e2e8f0" stroke="#2e8b57"/><rect width="10" height="10" fill="rgb(226,232,240)"/><path d="M0 0 L1e2 1" fill="none" stroke="url(#gradient2e8)" marker-end="url(#arrow3e9)" clip-path="url(#clip2e8)"/></svg>';
    expect(validateQuizSvg(colorSvg)).toBe(true);
    expect(validateQuizSvg(colorSvg.replace('L1e2 1', 'L2e8 1'))).toBe(false);
    expect(validateQuizSvg(colorSvg.replace('width="10"', 'width="1000001"'))).toBe(false);
    expect(validateQuizSvg(colorSvg.replace('rgb(226,232,240)', 'rgb(999,232,240)'))).toBe(false);
    const raw = JSON.stringify({ questions: [{ id: 1, type: "single", question: "Q", choices: ["A", "B"], codeBlocks: [
      { language: "svg", code: svg }, { language: "svg", choiceIndex: 0, code: svg }, "const a = \"1~10\";\n",
    ] }] });
    const exam = parseExamJson(raw);
    expect(normalizeCodeBlocks(exam.questions[0])[1].choiceIndex).toBe(0);
    for (const integral of ["1.0", "1e0"]) {
      const decimal = raw.replace('"choiceIndex":0', `"choiceIndex":${integral}`);
      expect(normalizeCodeBlocks(parseExamJson(decimal).questions[0])[1].choiceIndex).toBe(1);
    }
    const answer = buildAnswerText(exam, { 0: ["1"] }, [1]);
    expect(answer).toContain(`선지 1 SVG: \n${svg}`);
    expect(answer).toContain("[자세한 설명 필요]");
    for (const invalid of [-1, 1.5, "0", null, 2]) {
      expect(() => parseExamJson(JSON.stringify({ questions: [{ type: "single", question: "Q", choices: ["A", "B"], codeBlocks: [{ language: "svg", choiceIndex: invalid, code: svg }] }] }))).toThrow("choiceIndex");
    }
    for (const question of [
      { type: "short", question: "Q", codeBlocks: [{ language: "svg", choiceIndex: 0, code: svg }] },
      { type: "single", question: "Q", choices: ["A"], codeBlocks: [{ language: "java", choiceIndex: 0, code: "code" }] },
    ]) expect(() => parseExamJson(JSON.stringify({ questions: [question] }))).toThrow("choiceIndex");
    for (const unsafe of [
      svg.replace("<defs>", "<script/> <defs>"),
      svg.replace("<defs>", '<foreignObject/> <defs>'),
      svg.replace("<defs>", '<g onload="alert(1)"/> <defs>'),
      svg.replace("url(#shade)", "url(https://example.com/x)"),
      svg.replace("url(#shade)", "url/**/(#shade)"),
      svg.replace("url(#shade)", "url(#missing)"),
      svg.replace('markerWidth="4"', 'markerWidth="-4"'),
      svg.replace('<path d="M1', '<path transform="invalid(2)" d="M1'),
      svg.replace('<path d="M1 1 L50 50"', '<path transform="translate(1,2,3)" d="M1 1 L50 50"'),
      svg.replace('d="M1 1 L50 50"', 'd="M"'),
      svg.replace("<defs>", '<polygon points="0,0 1"/><defs>'),
      svg.replace("<defs>", `<g fill="${" ".repeat(8200)}red"/><defs>`),
      svg.replace("<defs>", '<defs><marker id="loop" marker-end="url(#loop)"/>'),
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
      svg.replace("</svg>", ""),
      svg.replace("<defs>", "<g>".repeat(33) + "<defs>").replace("</svg>", "</g>".repeat(33) + "</svg>"),
      svg.replace("</svg>", " ".repeat(131073) + "</svg>"),
    ]) expect(validateQuizSvg(unsafe)).toBe(false);
  });
  it("single·multiple·short·essay와 codeBlocks를 기존 규칙으로 검증", () => {
    const exam = parseExamJson(JSON.stringify({
      title: "자료구조",
      questions: [
        { type: "single", question: "단일", choices: ["A", "B"] },
        { type: "multiple", question: "복수", choices: ["A", "B"] },
        { type: "short", question: "단답", codeBlocks: ["const a = 1;"] },
        { type: "essay", question: "서술", codeBlocks: [{ id: "main", label: "Main.java", code: "class Main {}" }] },
      ],
    }));

    expect(exam.questions.map((question) => question.type)).toEqual(["single", "multiple", "short", "essay"]);
    expect(normalizeCodeBlocks(exam.questions[2])).toEqual([
      { label: "", code: "const a = 1;", key: "field_0" },
    ]);
    expect(normalizeCodeBlocks(exam.questions[3])).toEqual([
      { label: "Main.java", code: "class Main {}", key: "main" },
    ]);
  });

  it("기존 Validation 오류 문구와 허용 유형을 유지", () => {
    expect(() => parseExamJson("")).toThrow("JSON 내용을 먼저 입력하세요.");
    expect(() => parseExamJson("[]")).toThrow("JSON 최상위 구조가 올바르지 않습니다.");
    expect(() => parseExamJson('{"questions":[]}')).toThrow("questions 배열이 필요합니다.");
    expect(() => parseExamJson('{"questions":[{"type":"single","question":"문제"}]}'))
      .toThrow("1번 객관식 문항에 choices가 없습니다.");
    expect(() => parseExamJson('{"questions":[{"type":"short","question":"문제","choices":[]}]}'))
      .toThrow("1번 문항은 choices를 가질 수 없습니다.");
    expect(() => parseExamJson('{"questions":[{"type":"unknown","question":"문제"}]}'))
      .toThrow("1번 문항 type은 single, multiple, short, essay만 지원합니다.");
  });

  it("등록 Parser는 JSON BOM과 기존 선택 개수·유형·Code Block 계약을 보존", () => {
    const parsed = parseQuizRegistrationJson(`\uFEFF${JSON.stringify({
      title: "  자료구조  ",
      description: "자료구조 Quiz",
      questions: [
        { id: 1, type: "single", question: "단일", choices: ["A", "B", "C", "D", "E"] },
        { id: "q-2", type: "multiple", question: "복수", choices: ["A", "B"] },
        { id: 3, type: "short", question: "단답", codeBlocks: ["console.log(1)"] },
        { id: 4, type: "essay", question: "서술", codeBlocks: [{ label: "Main.java", code: "class Main {}" }] },
      ],
    })}`);

    expect(parsed.title).toBe("자료구조");
    expect(parsed.quizJson.questions).toHaveLength(4);
    expect(parsed.quizJson.questions[0].choices).toHaveLength(5);
    expect(normalizeCodeBlocks(parsed.quizJson.questions[2])[0].code).toBe("console.log(1)");
  });

  it("등록 Parser는 제목·설명·ID·choices·codeBlocks 경로별 오류를 안내", () => {
    expect(() => parseQuizRegistrationJson(JSON.stringify({ questions: [{ type: "short", question: "Q" }] })))
      .toThrow("title");
    expect(() => parseQuizRegistrationJson(JSON.stringify({ title: " ", questions: [{ type: "short", question: "Q" }] })))
      .toThrow("title");
    expect(() => parseQuizRegistrationJson(JSON.stringify({ title: "T".repeat(201), questions: [{ type: "short", question: "Q" }] })))
      .toThrow("200");
    expect(() => parseQuizRegistrationJson(JSON.stringify({ title: "T", description: 10, questions: [{ type: "short", question: "Q" }] })))
      .toThrow("description");
    expect(() => parseQuizRegistrationJson(JSON.stringify({
      title: "T",
      questions: [
        { id: 1, type: "short", question: "Q" },
        { id: "1", type: "essay", question: "Q2" },
      ],
    }))).toThrow("questions[1].id");
    expect(() => parseQuizRegistrationJson(JSON.stringify({
      title: "T", questions: [{ id: {}, type: "short", question: "Q" }],
    }))).toThrow("questions[0].id");
    expect(() => parseQuizRegistrationJson(JSON.stringify({
      title: "T", questions: [{ type: "short", question: "Q", codeBlocks: {} }],
    }))).toThrow("questions[0].codeBlocks");
    expect(() => parseQuizRegistrationJson("{\n  \"title\": }"))
      .toThrow("JSON 문법 오류");
    let errorMessage = "";
    try {
      parseQuizRegistrationJson('{"title":"private-content","questions":}');
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : "";
    }
    expect(errorMessage).toContain("JSON 문법 오류");
    expect(errorMessage).not.toContain("private-content");
  });

  it.each([
    ["물결표 Markdown Escape", String.raw`{"title":"T","questions":[{"type":"short","question":"1\~10 범위"}]}`, "1~10 범위"],
    ["문항 안쪽 큰따옴표", String.raw`{"title":"T","questions":[{"type":"short","question":"변수에 "Hello"를 저장"}]}`, '변수에 "Hello"를 저장'],
    ["Java 코드 큰따옴표", String.raw`{"title":"T","questions":[{"type":"short","question":"출력","codeBlocks":[{"language":"java","code":"System.out.println("Hello");"}]}]}`, 'System.out.println("Hello");'],
    ["SVG 속성 큰따옴표", String.raw`{"title":"T","questions":[{"type":"short","question":"SVG","codeBlocks":[{"language":"svg","code":"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"}]}]}`, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/><\/svg>'],
  ])("문법 오류를 복구해 %s 데이터 보존", (_label, raw, expected) => {
    const exam = parseExamJson(raw);
    const question = exam.questions[0];
    if (expected.startsWith("System.") || expected.startsWith("<svg")) {
      expect(normalizeCodeBlocks(question)[0].code).toContain(expected);
    } else {
      expect(question.question).toContain(expected);
    }
  });

  it("Markdown Fence, 단일 인용부호, 누락 쉼표, trailing comma와 문자열 내부 개행을 복구", () => {
    const raw = "```json\n{title 'T', questions: [{type: 'short' question: '첫째 줄\n둘째 줄',}],}\n```";
    const exam = parseExamJson(raw);

    expect(exam.title).toBe("T");
    expect(exam.questions).toEqual([{ type: "short", question: "첫째 줄\n둘째 줄" }]);
  });

  it("주석과 스마트 따옴표를 처리하고 문항 내부 개행·Tab 보존", () => {
    const raw = `// GPT 출력\n{title: “T”, questions: [{type: 'short', question: "첫째 줄\n둘째 줄\t끝",}],}`;
    const exam = parseExamJson(raw);
    expect(exam.title).toBe("T");
    expect(exam.questions[0].question).toBe("첫째 줄\n둘째 줄\t끝");
  });

  it("완성된 문항 뒤 구조 닫힘은 복구하고 내용 중간에서 끊긴 입력은 거절", () => {
    expect(parseExamJson(String.raw`{"title":"T","questions":[{"type":"short","question":"완성"}`).questions)
      .toEqual([{ type: "short", question: "완성" }]);
    expect(() => parseExamJson(String.raw`{"title":"T","questions":[{"type":"short","question":"완성",`))
      .toThrow("JSON 문법 오류");
  });

  it("깨진 JSON의 Python 정규식과 Windows 경로 역슬래시 보존", () => {
    const raw = String.raw`{"title":"T","questions":[{"type":"short","question":"정규식 \d+ 경로 C:\Users\Nina\file.txt"}]}`;
    const exam = parseExamJson(raw);
    expect(exam.questions[0].question).toBe(String.raw`정규식 \d+ 경로 C:\Users\Nina\file.txt`);
  });

  it("문자열 내부 인용문과 쉼표 뒤 자연어를 JSON 구분자로 오인하지 않음", () => {
    const raw = '{"title":"T","questions":[{"type":"short","question":"문자열 "a", "b"를 구분하는 What\'s 규칙?"}]}';
    const exam = parseExamJson(raw);
    expect(exam.questions[0].question).toBe('문자열 "a", "b"를 구분하는 What\'s 규칙?');
  });

  it("문항 문자열 안의 Markdown Fence와 JSON 예시 원문 보존", () => {
    const fence = String.fromCharCode(96).repeat(3);
    const original = { title: "T", questions: [{ type: "short", question: "예시 " + fence + "json\n{\"a\": 1,}\n" + fence + " 끝, 보존" }] };
    const raw = JSON.stringify(original).replace(/\]}$/, "],}");
    expect(parseExamJson(raw)).toEqual(original);
    const code = parseExamJson(JSON.stringify({ title: "T", questions: [{ type: "short", question: "\\uAC00" }] }));
    expect(code.questions[0].question).toBe("\\uAC00");
  });

  it("문항 내용이 따옴표 없이 남은 경우 의미를 추측하지 않고 실패", () => {
    let errorMessage = "";
    try {
      parseExamJson('{"title":"T","questions":[{"type":"short","question":bare}]}');
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : "";
    }
    expect(errorMessage).toContain("JSON 문법 오류");
    expect(errorMessage).toContain("따옴표가 없는 문자열 값");
    expect(errorMessage).toContain("원문 위치를 제공하지 않았습니다");
  });

  it("복구 결과도 필수 Quiz 구조와 SVG 보안 검증을 통과해야 함", () => {
    expect(() => parseExamJson("```json\n{title:'T', questions:[{type:'single', question:'Q',}] }\n```"))
      .toThrow("choices");
    expect(() => parseExamJson(String.raw`{"title":"T","questions":[{"type":"short","question":"Q","codeBlocks":[{"language":"svg","code":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><script/></svg>"}]}]}`))
      .toThrow("안전한 SVG");
  });

  it.each([
    ["잘린 문항", String.raw`{"title":"T","questions":[{"type":"short","question":"문항`],
    ["여러 최상위 객체", String.raw`{"title":"T","questions":[{"type":"short","question":"첫째"}]} {"title":"U","questions":[{"type":"short","question":"둘째"}]}`],
  ])("내용을 버리거나 채워야 하는 %s 입력은 복구하지 않음", (_label, raw) => {
    expect(() => parseExamJson(raw)).toThrow("JSON 문법 오류");
  });

  it("문항·코드·선지·답안을 기존 buildAnswerText 형식으로 직렬화", () => {
    const exam: QuizExam = {
      title: "자바 기초",
      questions: [
        {
          type: "single",
          question: "기본 타입은?",
          choices: ["String", "int"],
          codeBlocks: [{ label: "Main.java", code: "int value = 1;" }],
        },
        { type: "multiple", question: "모두 고르시오.", choices: ["int", "String", "boolean"] },
        { type: "short", question: "출력값은?" },
        { type: "essay", question: "차이를 설명하시오." },
      ],
    };

    expect(buildAnswerText(exam, {
      0: ["2"],
      1: ["3", "1"],
      2: "  5  ",
      3: "설명 답안",
    })).toContain([
      "시험명: 자바 기초",
      "문항수: 4",
      "",
      "1) [객관식 단일답안] 기본 타입은?",
      "코드: Main.java",
      "int value = 1;",
      "선지: 1.String / 2.int",
      "답: 2",
      "",
      "2) [객관식 중복답안] 모두 고르시오.",
      "선지: 1.int / 2.String / 3.boolean",
      "답: 1, 3",
      "",
      "3) [단답형] 출력값은?",
      "답:   5  ",
      "",
      "4) [서술형] 차이를 설명하시오.",
      "답: 설명 답안",
      "",
    ].join("\n"));
  });

  it("실제 작성 답안과 미작성 수·진행률·Flag 수를 유형별로 계산", () => {
    const exam: QuizExam = {
      questions: [
        { id: 1, type: "single", question: "단일", choices: ["A", "B"] },
        { id: "multi", type: "multiple", question: "복수", choices: ["A", "B", "C"] },
        { type: "short", question: "단답" },
        { id: 4, type: "essay", question: "서술" },
      ],
    };
    const preview = getQuizAnswerPreview(exam, {
      0: ["2"],
      1: ["0", "3", "3", "invalid"],
      2: " \t ",
      3: "긴 서술 답안",
    }, [1, { position: 2 }, "unknown"]);

    expect(preview).toMatchObject({
      total: 4,
      answered: 3,
      unanswered: 1,
      progress: 75,
      explanationRequestCount: 2,
    });
    expect(preview.items.map(({ answer, explanationRequested }) => [answer, explanationRequested])).toEqual([
      ["2", true],
      ["3", false],
      ["미작성", true],
      ["긴 서술 답안", false],
    ]);
  });

  it("빈 퀴즈 진행률은 0으로 방어하고 저장 Flag만 실제 문항 기준으로 복원", () => {
    expect(getQuizAnswerPreview({ questions: [] }, {}, []).progress).toBe(0);
    const exam = parseExamJson(JSON.stringify({
      questions: [
        { id: "same", type: "short", question: "첫째" },
        { id: 2, type: "short", question: "둘째" },
        { type: "short", question: "셋째" },
      ],
    }));

    expect(restoreExplanationRequests(exam, ["same", 2, { position: 2 }, "orphan", { position: 0 }, 2]))
      .toEqual(["same", 2, { position: 2 }]);
    expect(restoreExplanationRequests(exam, null)).toEqual([]);
  });

  it("기존 문항 포함 답안 복사에 Flag만 표시하고 GPT 설명 지시를 덧붙임", () => {
    const exam: QuizExam = {
      title: "Flag 확인",
      questions: [
        { id: 1, type: "single", question: "선택 문항", choices: ["가", "나"] },
        { id: 2, type: "essay", question: "미작성 문항" },
      ],
    };
    const text = buildAnswerText(exam, { 0: ["2"] }, [1, 2]);

    expect(text).toContain("답: 2 [자세한 설명 필요]");
    expect(text).toContain("답: - [자세한 설명 필요]");
    expect(text).toContain("정답 여부와 무관하게");
    expect(text).toContain("선지별 판단 근거");
    expect(buildAnswerText(exam, { 0: ["2"] })).not.toContain("자세한 설명 필요");
  });

  it("Fenced Code와 복사용 Prompt의 예시 JSON을 파싱", () => {
    expect(parseFencedCode("설명\n```java\nint a = 1;\n```\n질문")).toEqual([
      { type: "text", content: "설명\n" },
      { type: "code", language: "java", content: "int a = 1;\n" },
      { type: "text", content: "\n질문" },
    ]);
    const example = JSON.parse(QUIZ_PROMPT.split("Example JSON (format only):\n")[1]);
    const parsed = parseExamJson(JSON.stringify(example));
    expect(parsed.questions.map((question) => question.type)).toEqual(["single", "short", "multiple", "essay"]);
    expect(normalizeCodeBlocks(parsed.questions[0])[0].code).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(normalizeCodeBlocks(parsed.questions[1])[0].code).toBe('System.out.println("1~10");');
  });

  it("저장 답안의 single·multiple·short·essay 유효 값만 부분 복원", () => {
    const exam = parseExamJson(JSON.stringify({
      questions: [
        { type: "single", question: "단일", choices: ["A", "B"] },
        { type: "multiple", question: "복수", choices: ["A", "B", "C"] },
        { type: "short", question: "단답" },
        { type: "essay", question: "서술" },
      ],
    }));

    expect(restoreQuizAnswers(exam, {
      0: ["2", "1"],
      1: ["3", "1", "3", "invalid"],
      2: "단답 복원",
      3: "서술 복원",
      4: "범위 밖",
    })).toEqual({
      0: ["2"],
      1: ["3", "1"],
      2: "단답 복원",
      3: "서술 복원",
    });
    expect(restoreQuizAnswers(exam, ["invalid"])).toEqual({});
  });
});
