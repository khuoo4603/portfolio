package com.khuoo.portfolio.tool.service;

import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;

// Quiz SVG의 외부 참조 차단과 허용된 도형 구조 검증
final class QuizSvgValidator {
    private static final String NS = "http://www.w3.org/2000/svg";
    private static final Set<String> ELEMENTS = Set.of("svg", "g", "defs", "title", "desc", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "tspan", "marker", "linearGradient", "radialGradient", "stop", "clipPath");
    private static final Set<String> ATTRS = Set.of("id", "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "transform", "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline", "offset", "stop-color", "stop-opacity", "marker-start", "marker-mid", "marker-end", "markerWidth", "markerHeight", "refX", "refY", "orient", "markerUnits", "gradientUnits", "gradientTransform", "clip-path", "clipPathUnits", "preserveAspectRatio");
    private static final Set<String> REF_ATTRS = Set.of("fill", "stroke", "marker-start", "marker-mid", "marker-end", "clip-path");
    private static final Set<String> RESOURCES = Set.of("marker", "linearGradient", "radialGradient", "clipPath");
    private static final Pattern ID = Pattern.compile("[A-Za-z_][A-Za-z0-9_.-]{0,63}");
    private static final Pattern REF = Pattern.compile("url\\(#([A-Za-z_][A-Za-z0-9_.-]{0,63})\\)");
    private static final Pattern UNSAFE = Pattern.compile("[\\\\@;<>\\x00-\\x1f]|javascript|data:|https?:|file:|expression|var\\s*\\(", Pattern.CASE_INSENSITIVE);
    private static final Pattern NUMBER = Pattern.compile("[-+]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:[eE][-+]?\\d+)?");
    private static final Pattern ATTR_VALUE = Pattern.compile("[A-Za-z0-9_#.,%+()\\-\\s]*");

    private static final Set<String> COLORS = Set.of("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor none".split(" "));
    private static final Set<String> NUMERIC = Set.of("viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points stroke-width stroke-dasharray opacity fill-opacity stroke-opacity transform font-size font-weight offset stop-opacity markerWidth markerHeight refX refY orient gradientTransform".split(" "));
    private static final Set<String> SCALAR = Set.of("width height x y x1 y1 x2 y2 cx cy r rx ry stroke-width opacity fill-opacity stroke-opacity font-size offset stop-opacity markerWidth markerHeight refX refY".split(" "));
    private static final Set<String> PAINT = Set.of("fill", "stroke", "stop-color");

    // ??? ??? ??? ??? ??? ?? ?? ??
    private static boolean validColor(String value) {
        if (value.matches("(?i)#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})") || COLORS.contains(value.toLowerCase(java.util.Locale.ROOT))) return true;
        var rgb = Pattern.compile("(?i)^(rgb|rgba)\\(\\s*([^()]*)\\s*\\)$").matcher(value);
        if (!rgb.matches()) return false;
        String[] parts = rgb.group(2).split(",", -1);
        if (parts.length != (rgb.group(1).equalsIgnoreCase("rgba") ? 4 : 3)) return false;
        for (int i = 0; i < parts.length; i++) {
            String part = parts[i].trim();
            if (!part.matches("(?:\\d+(?:\\.\\d*)?|\\.\\d+)%?")) return false;
            boolean percent = part.endsWith("%");
            double number = Double.parseDouble(percent ? part.substring(0, part.length() - 1) : part);
            if (!Double.isFinite(number) || number > (percent ? 100 : i == 3 ? 1 : 255)) return false;
        }
        return true;
    }

    private QuizSvgValidator() {}

    static boolean valid(String source) {
        if (source.getBytes(StandardCharsets.UTF_8).length > 131072 || Pattern.compile("<!|<\\?(?!xml\\s)", Pattern.CASE_INSENSITIVE).matcher(source).find()) return false;
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var builder = factory.newDocumentBuilder();
            builder.setErrorHandler(new org.xml.sax.helpers.DefaultHandler() {
                @Override public void error(org.xml.sax.SAXParseException e) throws org.xml.sax.SAXException { throw e; }
                @Override public void fatalError(org.xml.sax.SAXParseException e) throws org.xml.sax.SAXException { throw e; }
            });
            Element root = builder.parse(new InputSource(new StringReader(source))).getDocumentElement();
            if (!"svg".equals(root.getLocalName()) || !NS.equals(root.getNamespaceURI())) return false;
            if (root.hasAttribute("viewBox")) {
                String[] viewBox = root.getAttribute("viewBox").trim().split("[\\s,]+");
                if (viewBox.length != 4) return false;
                for (int i = 0; i < 4; i++) {
                    if (!NUMBER.matcher(viewBox[i]).matches()) return false;
                    double value = Double.parseDouble(viewBox[i]);
                    if (!Double.isFinite(value) || Math.abs(value) > 1000000 || (i > 1 && value <= 0)) return false;
                }
            } else {
                for (String attr : List.of("width", "height")) {
                    String size = root.getAttribute(attr).replaceFirst("px$", "");
                    if (!NUMBER.matcher(size).matches()) return false;
                    double value = Double.parseDouble(size);
                    if (!Double.isFinite(value) || value <= 0 || value > 1000000) return false;
                }
            }
            State state = new State();
            return walk(root, 1, null, state) && state.referencesValid();
        } catch (Exception e) {
            return false;
        }
    }

    private record Reference(String id, String attr, String owner) {}
    private static final class State {
        int count;
        final Map<String, String> ids = new HashMap<>();
        final List<Reference> references = new ArrayList<>();
        boolean referencesValid() {
            Map<String, List<String>> edges = new HashMap<>();
            for (Reference ref : references) {
                String type = ids.get(ref.id());
                if (type == null || (ref.attr().startsWith("marker-") ? !type.equals("marker") : ref.attr().equals("clip-path") ? !type.equals("clipPath") : !Set.of("linearGradient", "radialGradient").contains(type))) return false;
                if (ref.owner() != null) edges.computeIfAbsent(ref.owner(), key -> new ArrayList<>()).add(ref.id());
            }
            Set<String> visiting = new HashSet<>(), done = new HashSet<>();
            for (String id : edges.keySet()) if (!visit(id, edges, visiting, done)) return false;
            return true;
        }
        boolean visit(String id, Map<String, List<String>> edges, Set<String> visiting, Set<String> done) {
            if (visiting.contains(id)) return false;
            if (done.contains(id)) return true;
            if (visiting.size() >= 32) return false;
            visiting.add(id);
            for (String next : edges.getOrDefault(id, List.of())) if (!visit(next, edges, visiting, done)) return false;
            visiting.remove(id);
            done.add(id);
            return true;
        }
    }

    private static boolean walk(Element element, int depth, String owner, State state) {
        if (++state.count > 2000 || depth > 32 || !NS.equals(element.getNamespaceURI()) || element.getPrefix() != null || !ELEMENTS.contains(element.getLocalName())) return false;
        String id = element.getAttribute("id");
        if (!id.isEmpty() && (!ID.matcher(id).matches() || state.ids.putIfAbsent(id, element.getLocalName()) != null)) return false;
        String resource = RESOURCES.contains(element.getLocalName()) ? (id.isEmpty() ? null : id) : owner;
        var attributes = element.getAttributes();
        for (int i = 0; i < attributes.getLength(); i++) {
            Node attr = attributes.item(i);
            if (attr.getNodeName().equals("xmlns") && depth == 1 && NS.equals(attr.getNodeValue())) continue;
            String value = attr.getNodeValue().trim();
            if (attr.getNamespaceURI() != null || !ATTRS.contains(attr.getNodeName()) || attr.getNodeValue().length() > 8192 || !ATTR_VALUE.matcher(value).matches() || UNSAFE.matcher(value).find()) return false;
            if (PAINT.contains(attr.getNodeName()) && !value.toLowerCase(java.util.Locale.ROOT).startsWith("url(") && !validColor(value)) return false;
            if (SCALAR.contains(attr.getNodeName())) {
                String scalar = value.replaceFirst("(?:px|%)$", "");
                if (!NUMBER.matcher(scalar).matches()) return false;
                double numeric = Double.parseDouble(scalar);
                if (!Double.isFinite(numeric) || Math.abs(numeric) > 1000000) return false;
                if (Set.of("opacity", "fill-opacity", "stroke-opacity", "stop-opacity", "offset").contains(attr.getNodeName())
                        && (numeric < 0 || numeric > (value.endsWith("%") ? 100 : 1))) return false;
            }
            if (attr.getNodeName().equals("orient") && !Set.of("auto", "auto-start-reverse").contains(value) && !NUMBER.matcher(value).matches()) return false;
            if (Set.of("width", "height", "r", "rx", "ry", "markerWidth", "markerHeight", "stroke-width", "font-size").contains(attr.getNodeName())) {
                String size = value.replaceFirst("(?:px|%)$", "");
                if (!NUMBER.matcher(size).matches() || Double.parseDouble(size) < 0) return false;
            }
            if (attr.getNodeName().equals("d") && !value.isEmpty()
                    && (!value.matches("[Mm].*") || !value.matches("[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\\-\\s]+")
                    || NUMBER.matcher(value).results().limit(2).count() < 2)) return false;
            if (attr.getNodeName().equals("points") && !value.isEmpty()) {
                String[] points = value.split("[\\s,]+", -1);
                if (points.length < 2 || points.length % 2 != 0) return false;
                for (String point : points) if (!NUMBER.matcher(point).matches()) return false;
            }
            if (Set.of("transform", "gradientTransform").contains(attr.getNodeName())) {
                if (!value.matches("(?:\\s*(?:matrix|translate|scale|rotate|skewX|skewY)\\s*\\([0-9eE+.,\\-\\s]+\\)\\s*,?)+")) return false;
                var transforms = Pattern.compile("(matrix|translate|scale|rotate|skewX|skewY)\\s*\\(([^)]*)\\)").matcher(value);
                while (transforms.find()) {
                    String[] args = transforms.group(2).trim().split("[\\s,]+", -1);
                    int count = args.length;
                    boolean validCount = switch (transforms.group(1)) {
                        case "matrix" -> count == 6;
                        case "translate", "scale" -> count == 1 || count == 2;
                        case "rotate" -> count == 1 || count == 3;
                        default -> count == 1;
                    };
                    if (!validCount) return false;
                    for (String arg : args) if (!NUMBER.matcher(arg).matches()) return false;
                }
            }
            if (Pattern.compile("url\\s*\\(", Pattern.CASE_INSENSITIVE).matcher(value).find()) {
                var match = REF.matcher(value);
                if (!REF_ATTRS.contains(attr.getNodeName()) || !match.matches()) return false;
                state.references.add(new Reference(match.group(1), attr.getNodeName(), resource));
            }
            if (attr.getNodeName().equals("viewBox")) {
                String[] parts = value.split("[\\s,]+", -1);
                if (parts.length != 4) return false;
                for (String part : parts) if (!NUMBER.matcher(part).matches()) return false;
                if (Double.parseDouble(parts[2]) <= 0 || Double.parseDouble(parts[3]) <= 0) return false;
            }
            if (attr.getNodeName().equals("stroke-dasharray") && !value.equals("none")) {
                for (String part : value.split("[\\s,]+", -1)) if (!NUMBER.matcher(part).matches() || Double.parseDouble(part) < 0) return false;
            }
            var number = NUMBER.matcher(value);
            while (NUMERIC.contains(attr.getNodeName()) && number.find()) {
                double numeric = Double.parseDouble(number.group());
                if (!Double.isFinite(numeric) || Math.abs(numeric) > 1000000) return false;
            }
        }
        for (Node child = element.getFirstChild(); child != null; child = child.getNextSibling()) {
            if (child instanceof Element nested && !walk(nested, depth + 1, resource, state)) return false;
        }
        return true;
    }
}
