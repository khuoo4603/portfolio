import { jsonrepair } from "jsonrepair";

const FENCE = /^\s*```[^\r\n]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/;

// 구분자 위치를 기준으로 문자열 안쪽의 큰따옴표 판별
function closesString(source: string, index: number) {
  let next = index + 1;
  while (/\s/.test(source[next] ?? "")) next += 1;
  if (next === source.length || [",", "}", "]", ":"].includes(source[next])) {
    if (source[next] !== ",") return true;
    next += 1;
    while (/\s/.test(source[next] ?? "")) next += 1;
    if (next === source.length || ["}", "]"].includes(source[next])) return true;
    if (source[next] === '"' || source[next] === "'") {
      const keyEnd = source.indexOf(source[next], next + 1);
      if (keyEnd >= 0) {
        let colon = keyEnd + 1;
        while (/\s/.test(source[colon] ?? "")) colon += 1;
        if (source[colon] === ":") return true;
        let separator = colon;
        while (/\s/.test(source[separator] ?? "")) separator += 1;
        if ([",", "]"].includes(source[separator])) return true;
      }
      return false;
    }
    if (source[next] === "{" || source[next] === "[" || /[-0-9]/.test(source[next])) return true;
    if (/^(?:true|false|null)(?=\s*[,}\]])/.test(source.slice(next))) return true;
    return /^[A-Za-z_$][\w$]*\s*:(?!\/)/.test(source.slice(next));
  }
  if (source[next] === '"' || source[next] === "'") {
    const keyEnd = source.indexOf(source[next], next + 1);
    if (keyEnd >= 0) {
      let colon = keyEnd + 1;
      while (/\s/.test(source[colon] ?? "")) colon += 1;
      if (source[colon] === ":") return true;
    }
  }
  const bareProperty = /^([A-Za-z_$][\w$]*)\s*:(?!\/)/.exec(source.slice(next));
  if (!bareProperty) return false;
  const valueIndex = next + bareProperty[0].length;
  return /^(?:\s+["'{\[\]0-9-]|\s+(?:true|false|null)\b)/.test(source.slice(valueIndex));
}

// 불필요 Escape와 실제 문자열 제어문자만 복구하고 코드 역슬래시 보존
function repairLooseStrings(source: string) {
  let output = "";
  let quote: '"' | "'" | "“" | "‘" | null = null;
  let windowsPath = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (!quote) {
      if (char === "/" && source[index + 1] === "/") {
        const end = source.indexOf("\n", index);
        const comment = end < 0 ? source.slice(index) : source.slice(index, end);
        output += comment;
        index += comment.length - 1;
        continue;
      }
      if (char === "/" && source[index + 1] === "*") {
        const close = source.indexOf("*/", index + 2);
        if (close < 0) throw new Error("주석이 닫히지 않아 자동 복구할 수 없습니다.");
        const end = close + 2;
        output += source.slice(index, end);
        index = end - 1;
        continue;
      }
      if (char === '"' || char === "'" || char === "“" || char === "‘") {
        quote = char;
        windowsPath = char === '"' && /^[^\"]*[A-Za-z]:\\/.test(source.slice(index + 1));
      }
      output += char;
      continue;
    }
    const closingQuote = quote === '"' ? '"' : quote === "'" ? "'" : quote === "“" ? "”" : "’";
    if (quote === '"' && !windowsPath && /^[A-Za-z]:\\/.test(source.slice(index))) windowsPath = true;
    if (char === "\\") {
      const next = source[index + 1];
      if (next === undefined) throw new Error("문자열 끝에 Escape가 남았습니다.");
      if (windowsPath) {
        output += `\\\\${next}`;
        index += 1;
        continue;
      }
      if (quote === '"' && '"\\/bfnrt'.includes(next)) {
        output += char + next;
        index += 1;
        continue;
      }
      if (quote === '"' && next === "u") {
        if (!/^[0-9a-f]{4}$/i.test(source.slice(index + 2, index + 6))) throw new Error("Unicode Escape 형식이 올바르지 않습니다.");
        output += source.slice(index, index + 6);
        index += 5;
        continue;
      }
      if (quote === '"' && next === "~") {
        output += "~";
        index += 1;
        continue;
      }
      // JSON에 정의되지 않은 Escape는 역슬래시를 보존할 수 있도록 중복 표기
      output += quote === '"' ? `\\\\${next}` : char + next;
      index += 1;
      continue;
    }
    if (char === closingQuote) {
      if (quote === "“" || quote === "‘" || closesString(source, index)) {
        quote = null;
        windowsPath = false;
        output += char;
      } else {
        output += '\\"';
      }
      continue;
    }
    if (quote === '"' && char === "\n") output += "\\n";
    else if (quote === '"' && char === "\r") output += "\\r";
    else if (quote === '"' && char === "\t") output += "\\t";
    else if (quote === '"' && char.charCodeAt(0) < 0x20) output += `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    else output += char;
  }
  if (quote) throw new Error("문자열이 닫히지 않아 자동 복구할 수 없습니다.");
  return output;
}

// 명확한 외부 Markdown Fence와 복구 전 의미 변경 후보 검사
function prepareQuizJson(source: string) {
  const trimmed = source.trim();
  const fence = FENCE.exec(trimmed);
  if (fence) return fence[1];
  if (trimmed.startsWith("```")) throw new Error("닫는 Markdown Fence가 없습니다.");
  return source;
}

// 문자열과 주석을 제외한 토큰에서 데이터 삭제형 복구 및 다중 문서 거부
function unsupportedRepairReason(source: string) {
  const visible: string[] = [];
  let quote: "double" | "single" | null = null;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (quote) {
      if (char === "\\") {
        visible.push(" ", " ");
        index += 1;
      } else if (quote === "double" && char === '"' || quote === "single" && char === "'") {
        quote = null;
        visible.push(" ");
      } else {
        visible.push(" ");
      }
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      visible.push(" ");
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index += 1;
      index += 1;
      visible.push(" ");
      continue;
    }
    if (char === '"') {
      quote = "double";
      visible.push("\u0001");
      continue;
    }
    if (char === "'") {
      quote = "single";
      visible.push("\u0001");
      continue;
    }
    visible.push(char);
  }

  const tokens = visible.join("");
  if (/\.\.\./.test(tokens)) return "생략 기호가 포함된 JSON";
  if (/\b(?:None|True|False|undefined|NaN|Infinity|NumberLong|ISODate)\b/.test(tokens)) return "JSON 이외의 값 표기";
  const bareValue = /:\s*([A-Za-z_$][\w$]*(?:\s+[^,}\]]*)?)\s*[,}\]]/g;
  for (const match of tokens.matchAll(bareValue)) {
    if (!["true", "false", "null"].includes(match[1])) return "따옴표가 없는 문자열 값";
  }
  if (/\:\s*[,}\]]/.test(tokens)) return "값이 누락된 JSON 필드";
  if (/[:,]$/.test(source.trimEnd())) return "끝난 구분자";
  if (/"\s*\+\s*"/.test(source)) return "이어 붙인 문자열";
  if (!tokens.trimStart().startsWith("{")) return "JSON 객체 바깥의 내용";
  return null;
}

// 표준 JSON 파싱 실패 후 제한된 단일 복구 후보 생성
export function repairQuizJson(source: string) {
  const prepared = prepareQuizJson(source);
  const unsupported = unsupportedRepairReason(prepared);
  if (unsupported) throw new Error(unsupported);

  const repaired = jsonrepair(repairLooseStrings(prepared));
  if (repaired.length > prepared.length + 1024) throw new Error("복구 결과가 허용 범위를 초과했습니다.");
  return repaired;
}
