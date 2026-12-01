import { describe, expect, it } from "vite-plus/test";

import {
  approxMeasure,
  hasMath,
  layoutMath,
  layoutRichText,
  type MathBox,
  type MathNode,
  type MeasureText,
  parseMath,
  splitMathSegments,
  typesetMath,
} from "./noteMath.logic";

/** Every character is 0.5em wide, so widths are easy to reason about. */
const measure: MeasureText = (text, font) =>
  [...text].length * 0.5 * Number(/([0-9.]+)px/.exec(font)![1]);
const prose = { font: (size: number) => `${size}px sans-serif`, lineHeight: 1.3 };

const parsed = (tex: string): MathNode => {
  const node = parseMath(tex);
  if (node === null) throw new Error(`did not parse: ${tex}`);
  return node;
};
const box = (tex: string, display = false): MathBox =>
  layoutMath(parsed(tex), 40, measure, display);
const texts = (laid: MathBox) => laid.ops.flatMap((op) => (op.k === "text" ? [op] : []));
const textOp = (laid: MathBox, text: string) => texts(laid).find((op) => op.text === text)!;
const fontPx = (font: string) => Number(/([0-9.]+)px/.exec(font)![1]);

describe("splitMathSegments", () => {
  it.each([
    ["plain text", [{ kind: "text", text: "plain text" }]],
    [
      "Compare $f(n)$ with $n^2$.",
      [
        { kind: "text", text: "Compare " },
        { kind: "math", tex: "f(n)", display: false, source: "$f(n)$" },
        { kind: "text", text: " with " },
        { kind: "math", tex: "n^2", display: false, source: "$n^2$" },
        { kind: "text", text: "." },
      ],
    ],
    [
      "$$\\frac{a}{b}$$",
      [{ kind: "math", tex: "\\frac{a}{b}", display: true, source: "$$\\frac{a}{b}$$" }],
    ],
    [
      "a \\(x\\) b",
      [
        { kind: "text", text: "a " },
        { kind: "math", tex: "x", display: false, source: "\\(x\\)" },
        { kind: "text", text: " b" },
      ],
    ],
    ["\\[x\\]", [{ kind: "math", tex: "x", display: true, source: "\\[x\\]" }]],
    ["costs \\$5", [{ kind: "text", text: "costs $5" }]],
    ["$5 and $10", [{ kind: "text", text: "$5 and $10" }]],
    ["one $ only", [{ kind: "text", text: "one $ only" }]],
    ["$x", [{ kind: "text", text: "$x" }]],
    ["$$ $$", [{ kind: "text", text: "$$ $$" }]],
    ["$\\$5$", [{ kind: "math", tex: "\\$5", display: false, source: "$\\$5$" }]],
  ])("splits %j", (text, expected) => {
    expect(splitMathSegments(text)).toEqual(expected);
  });

  it("detects whether there is math at all", () => {
    expect(hasMath("Theta(n^2)")).toBe(false);
    expect(hasMath("$\\Theta(n^2)$")).toBe(true);
  });
});

describe("parseMath", () => {
  it.each([
    ["x^2", { t: "scripts", base: { t: "sym", text: "x" }, sup: { t: "sym", text: "2" } }],
    ["a_i^{2}", { t: "scripts", sub: { t: "sym", text: "i" }, sup: { t: "sym", text: "2" } }],
    ["x^{y^z}", { t: "scripts", sup: { t: "scripts", sup: { t: "sym", text: "z" } } }],
    ["\\frac{a}{b}", { t: "frac", bar: true, style: null }],
    ["\\dfrac12", { t: "frac", style: 0, num: { text: "1" }, den: { text: "2" } }],
    ["\\binom{n}{k}", { t: "delim", left: "(", right: ")", body: { t: "frac", bar: false } }],
    ["\\sqrt[3]{x}", { t: "sqrt", index: { text: "3" }, body: { text: "x" } }],
    ["\\Theta", { t: "sym", text: "Θ", font: "main" }],
    ["\\theta", { t: "sym", text: "θ", font: "math" }],
    ["\\le", { t: "sym", text: "≤", cls: "rel" }],
    ["\\cdot", { t: "sym", text: "⋅", cls: "bin" }],
    ["\\lfloor", { t: "sym", text: "⌊", cls: "open" }],
    ["\\sum_{i=1}^{n}", { t: "scripts", base: { t: "bigop", text: "∑" } }],
    ["\\int_0^1", { t: "scripts", base: { t: "bigop", integral: true } }],
    ["\\log", { t: "fn", text: "log" }],
    ["\\left( x \\right]", { t: "delim", left: "(", right: "]" }],
    ["\\left. x \\right|", { t: "delim", left: "", right: "|" }],
    ["\\text{if } x", { t: "row", items: [{ t: "text", text: "if " }, { t: "sym" }] }],
    ["\\mathbb{R}", { t: "sym", text: "R", font: "bb" }],
    ["\\mathbf{v}", { t: "sym", text: "v", font: "bold" }],
    ["\\hat{x}", { t: "accent", kind: "hat" }],
    ["f'", { t: "scripts", sup: { t: "sym", text: "′" } }],
    ["a\\,b", { t: "row", items: [{}, { t: "space" }, {}] }],
    [
      "\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}",
      { t: "delim", left: "{", right: "", body: { t: "array" } },
    ],
    [
      "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
      { t: "delim", left: "(", body: { t: "array" } },
    ],
    ["a &= b \\\\ &= c", { t: "array", paired: true }],
  ])("parses %s", (tex, shape) => {
    expect(parsed(tex)).toMatchObject(shape);
  });

  it.each([
    "\\foo{x}",
    "\\frac{a}",
    "x^",
    "{x",
    "x}",
    "\\left( x",
    "x^a^b",
    "\\begin{cases} x",
    "\\begin{tabular} x \\end{tabular}",
    "{".repeat(200) + "x" + "}".repeat(200),
  ])("refuses %s", (tex) => {
    expect(parseMath(tex)).toBeNull();
  });
});

describe("layoutMath", () => {
  it("sets a superscript smaller and raised, a subscript smaller and lowered", () => {
    const sup = box("x^2");
    const base = textOp(sup, "x");
    const two = textOp(sup, "2");
    expect(fontPx(two.font)).toBeCloseTo(fontPx(base.font) * 0.7);
    expect(two.y).toBeLessThan(base.y);
    expect(two.x).toBeGreaterThanOrEqual(measure("x", base.font));
    const sub = box("x_i");
    expect(textOp(sub, "i").y).toBeGreaterThan(0);
  });

  it("shrinks nested scripts down to the script-script size and no further", () => {
    const laid = box("x^{a^{b^{c}}}");
    expect(texts(laid).map((op) => fontPx(op.font))).toEqual([40, 28, 20, 20]);
  });

  it("stacks a fraction: numerator above the bar, denominator below, both centred", () => {
    const num = box("a+b");
    const den = box("c");
    const frac = box("\\frac{a+b}{c}", true);
    const bar = frac.ops.find((op) => op.k === "rule")!;
    expect(frac.h + frac.d).toBeGreaterThan(num.h + num.d + den.h + den.d);
    expect(textOp(frac, "a").y).toBeLessThan(bar.y);
    expect(textOp(frac, "c").y).toBeGreaterThan(bar.y);
    const c = textOp(frac, "c");
    expect(c.x + measure("c", c.font) / 2).toBeCloseTo(frac.w / 2);
  });

  it("wraps the radicand under the radical and its vinculum", () => {
    const body = box("x+1");
    const root = box("\\sqrt{x+1}");
    const sign = root.ops.find((op) => op.k === "path")!;
    expect(root.w).toBeGreaterThan(body.w);
    expect(root.h).toBeGreaterThan(body.h);
    const vinculumEnd = sign.pts.at(-2)!;
    expect(vinculumEnd).toBeGreaterThanOrEqual(texts(root).at(-1)!.x);
    expect(sign.pts.at(-1)!).toBeLessThan(-body.h);
  });

  it("puts big-operator limits below and above in display style and beside inline", () => {
    const display = box("\\sum_{i=1}^{n} i", true);
    const sigma = textOp(display, "∑");
    expect(textOp(display, "n").y).toBeLessThan(sigma.y - 20);
    expect(textOp(display, "1").y).toBeGreaterThan(sigma.y + 10);
    const inline = box("\\sum_{i=1}^{n} i");
    expect(textOp(inline, "n").x).toBeGreaterThan(textOp(inline, "∑").x);
  });

  it("grows \\left and \\right delimiters with their content", () => {
    const small = box("\\left( x \\right)");
    const tall = box("\\left( \\frac{a}{b} \\right)", true);
    expect(small.ops.some((op) => op.k === "path")).toBe(false);
    const paren = tall.ops.find((op) => op.k === "path")!;
    const ys = paren.pts.filter((_, index) => index % 2 === 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(40);
  });

  it("spaces relations wider than binary operators", () => {
    const gap = (tex: string) => {
      const laid = box(tex);
      const [a, , b] = texts(laid);
      return b!.x - a!.x;
    };
    expect(gap("a=b")).toBeGreaterThan(gap("a+b"));
    // A leading minus is unary, with no space after it.
    expect(textOp(box("-x"), "x").x).toBeCloseTo(measure("−", textOp(box("-x"), "−").font));
  });

  it("falls back to the raw source for anything it cannot parse", () => {
    const laid = typesetMath("\\unknown{x}", "$\\unknown{x}$", 40, false, measure);
    expect(laid.ok).toBe(false);
    expect(texts(laid.box)).toMatchObject([{ text: "$\\unknown{x}$" }]);
    expect(texts(laid.box)[0]!.font).toContain("monospace");
  });
});

describe("layoutRichText", () => {
  const at = (text: string, width: number) => layoutRichText(text, width, 20, measure, prose);

  it("keeps plain text on 1.3 line heights", () => {
    expect(at("aa bb cc", 50)).toMatchObject({ lineCount: 2, height: 52 });
    expect(at("", 50)).toMatchObject({ lineCount: 1, height: 26 });
    expect(at("one\n\ntwo", 500).lineCount).toBe(3);
  });

  it("moves an inline math box that does not fit the rest of the line to the next line", () => {
    // "aaaa " is 50 wide at 20px; the box for x^2 (about 22) cannot fit in the remaining 15.
    const laid = at("aaaa $x^2$ b", 65);
    expect(laid.lineCount).toBe(2);
    const x = laid.ops.find((op) => op.k === "text" && op.text === "x")!;
    expect(x.k === "text" && x.x).toBe(0);
  });

  it("keeps punctuation glued to the math before it", () => {
    const laid = at("see $x$, then", 1000);
    const comma = laid.ops.find((op) => op.k === "text" && op.text === ",")!;
    const x = laid.ops.find((op) => op.k === "text" && op.text === "x")!;
    expect(comma.k === "text" && x.k === "text" && comma.x).toBeGreaterThan(
      x.k === "text" ? x.x : 0,
    );
  });

  it("grows a line to fit a tall inline fraction", () => {
    expect(at("a $\\frac{1}{2}$ b", 1000).height).toBeGreaterThan(26);
  });

  it("centres display math in a wide box and left-aligns it in a narrow one", () => {
    const wide = layoutRichText("$$x$$", 1000, 20, measure, prose);
    const narrow = layoutRichText("$$x$$", 300, 20, measure, prose);
    const xOf = (laid: typeof wide) => laid.ops.find((op) => op.k === "text")!;
    expect(xOf(wide).k === "text" && xOf(wide).x).toBeGreaterThan(400);
    expect(xOf(narrow).k === "text" && xOf(narrow).x).toBe(0);
    expect(wide.lineCount).toBe(1);
  });

  it("puts display math between paragraphs on its own line", () => {
    expect(at("before\n$$x$$\nafter", 1000).lineCount).toBe(3);
  });

  it("uses the approximate measurer without a canvas", () => {
    expect(approxMeasure("aaaa", "10px sans-serif")).toBeCloseTo(20.8);
    expect(
      layoutRichText("$\\sum_{i=1}^n i$", 400, 30, approxMeasure, prose).height,
    ).toBeGreaterThan(0);
  });
});
