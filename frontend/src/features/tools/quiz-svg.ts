const SVG_NS = "http://www.w3.org/2000/svg";
const ELEMENTS = new Set("svg g defs title desc rect circle ellipse line polyline polygon path text tspan marker linearGradient radialGradient stop clipPath".split(" "));
const ATTRIBUTES = new Set("id viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity fill-opacity stroke-opacity transform font-size font-family font-weight text-anchor dominant-baseline offset stop-color stop-opacity marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits gradientUnits gradientTransform clip-path clipPathUnits preserveAspectRatio".split(" "));
const REFERENCES = new Set(["fill", "stroke", "marker-start", "marker-mid", "marker-end", "clip-path"]);
const ID = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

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
      if (/url\s*\(/i.test(value)) {
        const ref = /^url\(#([A-Za-z_][A-Za-z0-9_.-]{0,63})\)$/.exec(value);
        if (!REFERENCES.has(attr.name) || !ref) return false;
        refs.push({ id: ref[1], attr: attr.name, owner: resource });
      }
      if (/[<>\x00-\x1f]/.test(value)) return false;
      for (const number of value.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) ?? []) {
        if (!Number.isFinite(Number(number)) || Math.abs(Number(number)) > 1000000) return false;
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
