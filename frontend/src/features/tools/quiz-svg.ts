const SVG_NS = "http://www.w3.org/2000/svg";
const ELEMENTS = new Set("svg g defs title desc rect circle ellipse line polyline polygon path text tspan marker linearGradient radialGradient stop clipPath".split(" "));
const ATTRIBUTES = new Set("id viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity fill-opacity stroke-opacity transform font-size font-family font-weight text-anchor dominant-baseline offset stop-color stop-opacity marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits gradientUnits gradientTransform clip-path clipPathUnits preserveAspectRatio".split(" "));
const REFERENCES = new Set(["fill", "stroke", "marker-start", "marker-mid", "marker-end", "clip-path"]);
const ID = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const COLORS = new Set("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor none".split(" "));
const NUMERIC = new Set("viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points stroke-width stroke-dasharray opacity fill-opacity stroke-opacity transform font-size font-weight offset stop-opacity markerWidth markerHeight refX refY orient gradientTransform".split(" "));
const SCALAR = new Set("width height x y x1 y1 x2 y2 cx cy r rx ry stroke-width opacity fill-opacity stroke-opacity font-size offset stop-opacity markerWidth markerHeight refX refY".split(" "));
const PAINT = new Set(["fill", "stroke", "stop-color"]);

// 색상과 좌표의 의미를 분리한 안전한 색상 표현 검증
function validColor(value: string): boolean {
  if (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) || COLORS.has(value.toLowerCase())) return true;
  const rgb = /^(rgb|rgba)\(\s*([^()]*)\s*\)$/i.exec(value);
  if (!rgb) return false;
  const parts = rgb[2].split(",").map((part) => part.trim());
  if (parts.length !== (rgb[1].toLowerCase() === "rgba" ? 4 : 3)) return false;
  return parts.every((part, index) => {
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(part)) return false;
    const percent = part.endsWith("%");
    const n = Number(percent ? part.slice(0, -1) : part);
    return Number.isFinite(n) && n <= (percent ? 100 : index === 3 ? 1 : 255);
  });
}

// 검증된 SVG의 고유 비율과 미리보기 기준 크기 계산
export function getQuizSvgSize(source: string, choice: boolean): { width: number; height: number } {
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  const viewBox = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const viewWidth = viewBox?.[2] || 0;
  const viewHeight = viewBox?.[3] || 0;
  const dimension = (name: string) => {
    const value = root.getAttribute(name) ?? "";
    if (!/^[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?(?:px)?$/.test(value)) return 0;
    const number = Number(value.replace(/px$/, ""));
    return Number.isFinite(number) && number > 0 ? number : 0;
  };
  let width = dimension("width");
  let height = dimension("height");
  if (viewWidth > 0 && viewHeight > 0) {
    if (width && !height) height = width * viewHeight / viewWidth;
    else if (height && !width) width = height * viewWidth / viewHeight;
    else if (!width && !height) { width = viewWidth; height = viewHeight; }
  }
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) { width = 300; height = 150; }
  const scale = Math.min(1, (choice ? 360 : 560) / width, (choice ? 180 : 300) / height);
  return { width: Math.max(1, width * scale), height: Math.max(1, height * scale) };
}

// 사용자 SVG의 독립 이미지 사용을 위한 XML 및 안전 속성 검증
export function validateQuizSvg(source: string): boolean {
  if (new TextEncoder().encode(source).length > 131072 || /<!|<\?(?!xml\s)/i.test(source)) return false;
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = document.documentElement;
  if (document.querySelector("parsererror") || root.localName !== "svg" || root.namespaceURI !== SVG_NS) return false;
  const number = /^[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?$/;
  const dimensions = root.getAttribute("viewBox")?.trim().split(/[\s,]+/);
  if (dimensions) {
    if (dimensions.length !== 4 || dimensions.some((part) => !number.test(part) || !Number.isFinite(Number(part)) || Math.abs(Number(part)) > 1000000) || Number(dimensions[2]) <= 0 || Number(dimensions[3]) <= 0) return false;
  } else {
    for (const attribute of ["width", "height"]) {
      const size = root.getAttribute(attribute)?.replace(/px$/, "") ?? "";
      if (!number.test(size) || !Number.isFinite(Number(size)) || Number(size) <= 0 || Number(size) > 1000000) return false;
    }
  }
  const ids = new Map<string, string>();
  const refs: Array<{ id: string; attr: string; owner: string | null }> = [];
  let count = 0;
  const walk = (element: Element, depth: number, owner: string | null): boolean => {
    if (++count > 2000 || depth > 32 || element.namespaceURI !== SVG_NS || element.prefix || !ELEMENTS.has(element.localName)) return false;
    const id = element.getAttribute("id");
    if (id && (!ID.test(id) || ids.has(id))) return false;
    if (id) ids.set(id, element.localName);
    const resource = ["marker", "linearGradient", "radialGradient", "clipPath"].includes(element.localName) ? id : owner;
    for (const attr of Array.from(element.attributes)) {
      if (attr.name === "xmlns" && element === root && attr.value === SVG_NS) continue;
      if (attr.namespaceURI || !ATTRIBUTES.has(attr.name) || attr.value.length > 8192 || !/^[A-Za-z0-9_#.,%+()\-\s]*$/.test(attr.value) || /(?:javascript|data:|https?:|file:|expression|var\s*\()/i.test(attr.value)) return false;
      const value = attr.value.trim();
      if (PAINT.has(attr.name) && !/^url\(/i.test(value) && !validColor(value)) return false;
      if (SCALAR.has(attr.name)) {
        const scalar = value.replace(/(?:px|%)$/, "");
        if (!number.test(scalar) || !Number.isFinite(Number(scalar)) || Math.abs(Number(scalar)) > 1000000) return false;
        if (["opacity", "fill-opacity", "stroke-opacity", "stop-opacity", "offset"].includes(attr.name)
          && (Number(scalar) < 0 || Number(scalar) > (value.endsWith("%") ? 100 : 1))) return false;
      }
      if (attr.name === "orient" && !["auto", "auto-start-reverse"].includes(value) && !number.test(value)) return false;
      if (["width", "height", "r", "rx", "ry", "markerWidth", "markerHeight", "stroke-width", "font-size"].includes(attr.name)) {
        const size = value.replace(/(?:px|%)$/, "");
        if (!number.test(size) || Number(size) < 0) return false;
      }
      if (attr.name === "d" && value && (!/^[Mm]/.test(value) || !/^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\-\s]+$/.test(value)
        || (value.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) ?? []).length < 2)) return false;
      if (attr.name === "points" && value) {
        const points = value.split(/[\s,]+/);
        if (points.length < 2 || points.length % 2 !== 0 || points.some((point) => !number.test(point))) return false;
      }
      if (["transform", "gradientTransform"].includes(attr.name)) {
        if (!/^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\s*\([0-9eE+.,\-\s]+\)\s*,?)+$/.test(value)) return false;
        for (const match of value.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
          const args = match[2].trim().split(/[\s,]+/);
          const counts: Record<string, number[]> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };
          if (!counts[match[1]].includes(args.length) || args.some((arg) => !number.test(arg))) return false;
        }
      }
      if (/url\s*\(/i.test(value)) {
        const ref = /^url\(#([A-Za-z_][A-Za-z0-9_.-]{0,63})\)$/.exec(value);
        if (!REFERENCES.has(attr.name) || !ref) return false;
        refs.push({ id: ref[1], attr: attr.name, owner: resource });
      }
      if (/[<>\x00-\x1f]/.test(value)) return false;
      if (attr.name === "viewBox") {
        const parts = value.split(/[\s,]+/);
        if (parts.length !== 4 || parts.some((part) => !number.test(part)) || Number(parts[2]) <= 0 || Number(parts[3]) <= 0) return false;
      }
      if (attr.name === "stroke-dasharray" && value !== "none" && value.split(/[\s,]+/).some((part) => !number.test(part) || Number(part) < 0)) return false;
      for (const part of NUMERIC.has(attr.name) ? value.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) ?? [] : []) {
        if (!Number.isFinite(Number(part)) || Math.abs(Number(part)) > 1000000) return false;
      }
    }
    return Array.from(element.children).every((child) => walk(child, depth + 1, resource));
  };
  if (!walk(root, 1, null)) return false;
  const edges = new Map<string, string[]>();
  for (const ref of refs) {
    const target = ids.get(ref.id);
    if (!target || (ref.attr.startsWith("marker-") ? target !== "marker" : ref.attr === "clip-path" ? target !== "clipPath" : !["linearGradient", "radialGradient"].includes(target))) return false;
    if (ref.owner) edges.set(ref.owner, [...(edges.get(ref.owner) ?? []), ref.id]);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return false;
    if (done.has(id)) return true;
    if (visiting.size >= 32) return false;
    visiting.add(id);
    if (!(edges.get(id) ?? []).every(visit)) return false;
    visiting.delete(id);
    done.add(id);
    return true;
  };
  return [...edges.keys()].every(visit);
}
