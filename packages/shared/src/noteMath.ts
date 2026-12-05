/**
 * A small typesetter for the TeX subset agents and users write on the note sheet. It parses math
 * into a tree, lays it out into positioned text runs, rules and stroked paths (TeX-like metrics,
 * in page units), and line-breaks prose with inline math boxes. No DOM: text widths come from an
 * injected `measure`, so the same code drives the canvas, exports, and hit-testing.
 */

export type MeasureText = (text: string, font: string) => number;

/** A drawing operation; `y` is a baseline (text) or top edge (rule), positive downwards. */
export type MathOp =
  | {
      readonly k: "text";
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly font: string;
    }
  | {
      readonly k: "rule";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    }
  | { readonly k: "path"; readonly pts: ReadonlyArray<number>; readonly lw: number };

/** Width, height above the baseline and depth below it, with ops relative to (left, baseline). */
export interface MathBox {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly ops: ReadonlyArray<MathOp>;
}

export type MathSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "math";
      readonly tex: string;
      readonly display: boolean;
      readonly source: string;
    };

const isEscaped = (text: string, at: number) => {
  let slashes = 0;
  for (let index = at - 1; index >= 0 && text[index] === "\\"; index--) slashes++;
  return slashes % 2 === 1;
};

function findClose(text: string, close: string, from: number, valid: (at: number) => boolean) {
  for (let at = text.indexOf(close, from); at >= 0; at = text.indexOf(close, at + 1)) {
    if (!isEscaped(text, at) && valid(at)) return at;
  }
  return -1;
}

const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

/**
 * Splits prose from math: `$…$` and `\(…\)` inline, `$$…$$` and `\[…\]` display. `\$` is a
 * literal dollar. An inline `$` opens only before a non-space and closes only after a non-space
 * and not before a digit, so prices like "$5 and $10" stay text; an unmatched one is text too.
 */
export function splitMathSegments(text: string): MathSegment[] {
  const segments: MathSegment[] = [];
  let plain = "";
  const flush = () => {
    if (plain !== "") segments.push({ kind: "text", text: plain });
    plain = "";
  };
  const math = (tex: string, display: boolean, source: string) => {
    flush();
    segments.push({ kind: "math", tex, display, source });
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    const next = text[index + 1];
    if (char === "\\" && next === "$") {
      plain += "$";
      index += 2;
      continue;
    }
    if (char === "\\" && (next === "(" || next === "[")) {
      const close = next === "(" ? "\\)" : "\\]";
      const end = findClose(text, close, index + 2, () => true);
      const inner = end < 0 ? "" : text.slice(index + 2, end);
      if (inner.trim() !== "") {
        math(inner, next === "[", text.slice(index, end + 2));
        index = end + 2;
        continue;
      }
    }
    if (char === "$" && next === "$") {
      const end = findClose(text, "$$", index + 2, () => true);
      const inner = end < 0 ? "" : text.slice(index + 2, end);
      if (inner.trim() !== "") {
        math(inner, true, text.slice(index, end + 2));
        index = end + 2;
        continue;
      }
      plain += "$$";
      index += 2;
      continue;
    }
    if (char === "$" && !isSpace(next)) {
      const end = findClose(
        text,
        "$",
        index + 1,
        (at) => at > index + 1 && !isSpace(text[at - 1]) && !/[0-9]/.test(text[at + 1] ?? ""),
      );
      if (end >= 0) {
        math(text.slice(index + 1, end), false, text.slice(index, end + 1));
        index = end + 1;
        continue;
      }
    }
    plain += char;
    index += 1;
  }
  flush();
  return segments;
}

/** Whether `text` has any math to typeset; plain text skips the math path entirely. */
export const hasMath = (text: string) => splitMathSegments(text).some((s) => s.kind === "math");

type AtomClass = "ord" | "op" | "bin" | "rel" | "open" | "close" | "punct" | "inner";
export type MathFontKind = "math" | "main" | "bold" | "bb" | "cal" | "tt" | "size1" | "size2";
type Style = 0 | 1 | 2 | 3; // display, text, script, scriptscript
type AccentKind = "hat" | "tilde" | "vec" | "dot" | "ddot" | "bar" | "under";
type ColumnAlign = "l" | "c" | "r";

export type MathNode =
  | {
      readonly t: "sym";
      readonly text: string;
      readonly font: MathFontKind;
      readonly cls: AtomClass;
    }
  | { readonly t: "row"; readonly items: ReadonlyArray<MathNode> }
  | {
      readonly t: "scripts";
      readonly base: MathNode;
      readonly sup?: MathNode | undefined;
      readonly sub?: MathNode | undefined;
    }
  | {
      readonly t: "frac";
      readonly num: MathNode;
      readonly den: MathNode;
      readonly bar: boolean;
      readonly style: Style | null;
    }
  | { readonly t: "sqrt"; readonly body: MathNode; readonly index?: MathNode | undefined }
  | {
      readonly t: "bigop";
      readonly text: string;
      readonly integral: boolean;
      limits: boolean | null;
    }
  | { readonly t: "fn"; readonly text: string; limits: boolean | null }
  | {
      readonly t: "delim";
      readonly left: string;
      readonly right: string;
      readonly body: MathNode;
      readonly size: number | null;
    }
  | { readonly t: "text"; readonly text: string; readonly font: MathFontKind }
  | { readonly t: "space"; readonly em: number }
  | { readonly t: "accent"; readonly kind: AccentKind; readonly body: MathNode }
  | {
      readonly t: "stack";
      readonly base: MathNode;
      readonly over?: MathNode | undefined;
      readonly under?: MathNode | undefined;
    }
  | { readonly t: "style"; readonly style: Style; readonly body: MathNode }
  | {
      readonly t: "array";
      readonly rows: ReadonlyArray<ReadonlyArray<MathNode>>;
      readonly align: ReadonlyArray<ColumnAlign>;
      readonly gap: number;
      readonly paired: boolean;
      readonly style: Style | null;
    };

const sym = (text: string, font: MathFontKind, cls: AtomClass): MathNode => ({
  t: "sym",
  text,
  font,
  cls,
});

/** "name:glyph" pairs separated by spaces. */
const glyphs = (spec: string): Record<string, string> =>
  Object.fromEntries(
    spec
      .trim()
      .split(/\s+/)
      .map((entry) => [
        entry.slice(0, entry.indexOf(":", 1)),
        entry.slice(entry.indexOf(":", 1) + 1),
      ]),
  );

const GREEK_LOWER = glyphs(`
  alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ
  iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς
  tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω`);
const GREEK_UPPER = glyphs(`
  Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω`);
const RELATIONS = glyphs(`
  le:≤ leq:≤ ge:≥ geq:≥ ne:≠ neq:≠ approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ to:→
  rightarrow:→ leftarrow:← gets:← Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ iff:⟺
  implies:⟹ leftrightarrow:↔ mapsto:↦ longrightarrow:⟶ in:∈ notin:∉ ni:∋ subset:⊂
  subseteq:⊆ supset:⊃ supseteq:⊇ mid:∣ parallel:∥ perp:⊥ ll:≪ gg:≫ models:⊨ vdash:⊢
  lt:< gt:> coloneqq:≔ prec:≺ succ:≻ preceq:⪯ succeq:⪰ nsubseteq:⊈ leqslant:⩽
  geqslant:⩾ uparrow:↑ downarrow:↓`);
const BINARIES = glyphs(`
  cdot:⋅ times:× div:÷ pm:± mp:∓ cup:∪ cap:∩ setminus:∖ wedge:∧ land:∧ vee:∨ lor:∨
  oplus:⊕ otimes:⊗ circ:∘ bullet:∙ ast:∗ star:⋆ bmod:mod odot:⊙ sqcup:⊔ sqcap:⊓`);
const ORDINARIES = glyphs(`
  infty:∞ partial:∂ nabla:∇ forall:∀ exists:∃ nexists:∄ emptyset:∅ varnothing:∅ neg:¬
  lnot:¬ prime:′ ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ angle:∠ triangle:△ ell:ℓ hbar:ℏ
  aleph:ℵ top:⊤ bot:⊥ Re:ℜ Im:ℑ %:% &:& #:# _:_ $:$ |:‖ Vert:‖ vert:| backslash:∖
  degree:° square:□ checkmark:✓ dagger:† wp:℘ surd:√`);
const OPENERS = glyphs("{:{ lbrace:{ lfloor:⌊ lceil:⌈ langle:⟨ lvert:| lVert:‖ lbrack:[");
const CLOSERS = glyphs("}:} rbrace:} rfloor:⌋ rceil:⌉ rangle:⟩ rvert:| rVert:‖ rbrack:]");
const BIG_OPERATORS = glyphs(`
  sum:∑ prod:∏ coprod:∐ int:∫ iint:∬ iiint:∭ oint:∮ bigcup:⋃ bigcap:⋂ bigoplus:⨁
  bigotimes:⨂ bigvee:⋁ bigwedge:⋀ bigsqcup:⨆`);
const INTEGRALS = new Set(["∫", "∬", "∭", "∮"]);
const DELIMITER_COMMANDS = { ...OPENERS, ...CLOSERS, ...glyphs("vert:| Vert:‖ |:‖ backslash:\\") };
/** Function names set upright; those in the second list take limits below in display style. */
const FUNCTIONS = new Set(
  "log ln lg sin cos tan sec csc cot arcsin arccos arctan sinh cosh tanh exp deg dim ker arg hom".split(
    " ",
  ),
);
const LIMIT_FUNCTIONS: Record<string, string> = {
  min: "min",
  max: "max",
  lim: "lim",
  sup: "sup",
  inf: "inf",
  det: "det",
  gcd: "gcd",
  Pr: "Pr",
  liminf: "lim inf",
  limsup: "lim sup",
  argmin: "arg min",
  argmax: "arg max",
};
const SPACES: Record<string, number> = {
  ",": 3 / 18,
  thinspace: 3 / 18,
  ":": 4 / 18,
  ">": 4 / 18,
  medspace: 4 / 18,
  ";": 5 / 18,
  thickspace: 5 / 18,
  "!": -3 / 18,
  negthinspace: -3 / 18,
  quad: 1,
  qquad: 2,
  " ": 0.25,
  space: 0.25,
  enspace: 0.5,
};
const DELIMITER_CHARS = new Set(["(", ")", "[", "]", "|", "/", "<", ">", "."]);
const BIG_SIZES: Record<string, number> = { big: 1.2, Big: 1.8, bigg: 2.4, Bigg: 3 };
const TEXT_FONTS = glyphs(`
  text:main textrm:main mbox:main textup:main textnormal:main mathrm:main textit:math
  mathit:math textbf:bold mathbf:bold boldsymbol:bold bm:bold mathsf:main textsf:main
  mathtt:tt texttt:tt mathbb:bb mathcal:cal operatorname:main`) as Record<string, MathFontKind>;
const ACCENTS = glyphs(`
  hat:hat widehat:hat tilde:tilde widetilde:tilde vec:vec overrightarrow:vec dot:dot
  ddot:ddot bar:bar overline:bar underline:under`) as Record<string, AccentKind>;
const ENVIRONMENTS: Record<
  string,
  {
    align: ColumnAlign[];
    gap: number;
    paired?: boolean;
    left?: string;
    right?: string;
    style?: Style;
  }
> = {
  cases: { align: ["l", "l"], gap: 1, left: "{", style: 1 },
  dcases: { align: ["l", "l"], gap: 1, left: "{", style: 0 },
  aligned: { align: ["r", "l"], gap: 0, paired: true, style: 0 },
  align: { align: ["r", "l"], gap: 0, paired: true, style: 0 },
  "align*": { align: ["r", "l"], gap: 0, paired: true, style: 0 },
  split: { align: ["r", "l"], gap: 0, paired: true, style: 0 },
  gathered: { align: ["c"], gap: 1, style: 0 },
  gather: { align: ["c"], gap: 1, style: 0 },
  "gather*": { align: ["c"], gap: 1, style: 0 },
  matrix: { align: ["c"], gap: 1 },
  pmatrix: { align: ["c"], gap: 1, left: "(", right: ")" },
  bmatrix: { align: ["c"], gap: 1, left: "[", right: "]" },
  Bmatrix: { align: ["c"], gap: 1, left: "{", right: "}" },
  vmatrix: { align: ["c"], gap: 1, left: "|", right: "|" },
  Vmatrix: { align: ["c"], gap: 1, left: "‖", right: "‖" },
  array: { align: ["c"], gap: 1 },
};
const RELATION_CHARS = new Set(["=", "<", ">", ":", "≤", "≥", "≠", "≈", "≡", "→", "⇒", "∈"]);
const BINARY_CHARS: Record<string, string> = {
  "+": "+",
  "-": "−",
  "*": "∗",
  "±": "±",
  "×": "×",
  "·": "⋅",
};
const MAX_DEPTH = 40;

const PARSE_FAILURE = Symbol("parse failure");

/** Parses TeX math; null when it uses anything outside the supported subset or is malformed. */
export function parseMath(tex: string): MathNode | null {
  let index = 0;
  let depth = 0;
  const fail = (): never => {
    throw PARSE_FAILURE;
  };
  const peek = () => tex[index];
  const skipSpace = () => {
    while (index < tex.length && /\s/.test(tex[index]!)) index++;
  };
  /** The name of the command at `index` (after its backslash), without consuming it. */
  const peekCommand = () => {
    if (tex[index] !== "\\") return null;
    const letters = /^[A-Za-z]+/.exec(tex.slice(index + 1, index + 40));
    if (letters) return letters[0];
    return tex[index + 1] ?? fail();
  };
  const readCommand = () => {
    const name = peekCommand() ?? fail();
    index += 1 + name.length;
    return name;
  };
  /** A `{…}` group's raw text, for \text and environment names. */
  const readRawGroup = () => {
    skipSpace();
    if (peek() !== "{") fail();
    let level = 0;
    const start = index + 1;
    for (; index < tex.length; index++) {
      const char = tex[index]!;
      if (char === "\\") {
        index++;
        continue;
      }
      if (char === "{") level++;
      if (char === "}" && --level === 0) {
        index++;
        return tex.slice(start, index - 1);
      }
    }
    return fail();
  };
  const readDelimiter = (): string => {
    skipSpace();
    const char = peek() ?? fail();
    if (char === "\\") {
      const name = readCommand();
      return DELIMITER_COMMANDS[name] ?? fail();
    }
    if (!DELIMITER_CHARS.has(char)) fail();
    index++;
    if (char === ".") return "";
    if (char === "<") return "⟨";
    if (char === ">") return "⟩";
    return char;
  };
  /** One argument: a group or a single token. */
  const readArgument = (): MathNode => {
    skipSpace();
    if (peek() === "{") {
      index++;
      const row = parseRow(new Set(["}"]));
      if (peek() !== "}") fail();
      index++;
      return row;
    }
    // An unbraced argument is one token: \frac12 is 1 over 2.
    if (/[0-9]/.test(peek() ?? "")) return sym(tex[index++]!, "main", "ord");
    return parseAtom() ?? fail();
  };
  const readOptional = (): MathNode | undefined => {
    skipSpace();
    if (peek() !== "[") return undefined;
    index++;
    const row = parseRow(new Set(["]"]));
    if (peek() !== "]") fail();
    index++;
    return row;
  };

  /** Rows split by `\\`, cells by `&`, up to `\end{name}` (or the end when name is null). */
  const parseArrayBody = (name: string | null): MathNode[][] => {
    const rows: MathNode[][] = [];
    let cells: MathNode[] = [];
    for (;;) {
      cells.push(parseRow(new Set(["&", "\\\\", "end"])));
      skipSpace();
      if (index >= tex.length) {
        if (name !== null) fail();
        rows.push(cells);
        break;
      }
      if (peek() === "&") {
        index++;
        continue;
      }
      const command = readCommand();
      if (command === "\\") {
        rows.push(cells);
        cells = [];
        readOptional();
        continue;
      }
      if (command === "end" && name !== null) {
        if (readRawGroup() !== name) fail();
        rows.push(cells);
        break;
      }
      fail();
    }
    // A trailing `\\` leaves an empty last row.
    const last = rows.at(-1);
    if (rows.length > 1 && last?.length === 1 && isEmptyRow(last[0]!)) rows.pop();
    return rows;
  };

  const parseEnvironment = (): MathNode => {
    const name = readRawGroup();
    const env = ENVIRONMENTS[name] ?? fail();
    let align = env.align;
    if (name === "array") {
      const spec = readRawGroup().replace(/[|\s]/g, "");
      if (!/^[lcr]+$/.test(spec)) fail();
      align = [...spec] as ColumnAlign[];
    }
    const rows = parseArrayBody(name);
    const array: MathNode = {
      t: "array",
      rows,
      align,
      gap: env.gap,
      paired: env.paired ?? false,
      style: env.style ?? null,
    };
    if (env.left === undefined && env.right === undefined) return array;
    return { t: "delim", left: env.left ?? "", right: env.right ?? "", body: array, size: null };
  };

  const parseCommand = (): MathNode | null => {
    const name = readCommand();
    if (name in GREEK_LOWER) return sym(GREEK_LOWER[name]!, "math", "ord");
    if (name in GREEK_UPPER) return sym(GREEK_UPPER[name]!, "main", "ord");
    if (name in RELATIONS) return sym(RELATIONS[name]!, "main", "rel");
    if (name in BINARIES) return sym(BINARIES[name]!, "main", "bin");
    if (name in OPENERS) return sym(OPENERS[name]!, "main", "open");
    if (name in CLOSERS) return sym(CLOSERS[name]!, "main", "close");
    if (name in ORDINARIES) return sym(ORDINARIES[name]!, "main", "ord");
    if (name in BIG_OPERATORS) {
      const text = BIG_OPERATORS[name]!;
      return { t: "bigop", text, integral: INTEGRALS.has(text), limits: null };
    }
    if (FUNCTIONS.has(name)) return { t: "fn", text: name, limits: false };
    if (name in LIMIT_FUNCTIONS) return { t: "fn", text: LIMIT_FUNCTIONS[name]!, limits: null };
    if (name in SPACES) return { t: "space", em: SPACES[name]! };
    if (name in TEXT_FONTS) {
      const font = TEXT_FONTS[name]!;
      if (name === "operatorname") return { t: "fn", text: readRawGroup(), limits: false };
      if (
        font === "bold" ||
        font === "bb" ||
        font === "cal" ||
        name === "mathrm" ||
        name === "mathit" ||
        name === "mathsf" ||
        name === "mathtt"
      ) {
        return restyle(readArgument(), font);
      }
      return { t: "text", text: readRawGroup().replace(/\\([{}$%&#_ ])/g, "$1"), font };
    }
    if (name in ACCENTS) return { t: "accent", kind: ACCENTS[name]!, body: readArgument() };
    if (name in BIG_SIZES || /^(big|Big|bigg|Bigg)[lrm]$/.test(name)) {
      const size = BIG_SIZES[name.replace(/[lrm]$/, "")]!;
      const char = readDelimiter();
      const cls: AtomClass = name.endsWith("l") ? "open" : name.endsWith("r") ? "close" : "ord";
      return {
        t: "delim",
        left: cls === "close" ? "" : char,
        right: cls === "close" ? char : "",
        body: { t: "row", items: [] },
        size,
      };
    }
    switch (name) {
      case "frac":
      case "dfrac":
      case "tfrac":
      case "cfrac":
      case "binom":
      case "dbinom":
      case "tbinom": {
        const num = readArgument();
        const den = readArgument();
        const style: Style | null =
          name.startsWith("d") || name === "cfrac" ? 0 : name.startsWith("t") ? 1 : null;
        const binom = name.endsWith("binom");
        const frac: MathNode = { t: "frac", num, den, bar: !binom, style };
        if (!binom) return frac;
        const body: MathNode = style === null ? frac : { t: "style", style, body: frac };
        return { t: "delim", left: "(", right: ")", body, size: null };
      }
      case "sqrt": {
        const root = readOptional();
        return { t: "sqrt", body: readArgument(), index: root };
      }
      case "left": {
        const left = readDelimiter();
        const body = parseRow(new Set(["right"]));
        if (readCommand() !== "right") fail();
        return { t: "delim", left, right: readDelimiter(), body, size: null };
      }
      case "begin":
        return parseEnvironment();
      case "overset":
      case "stackrel": {
        const over = readArgument();
        return { t: "stack", base: readArgument(), over };
      }
      case "underset": {
        const under = readArgument();
        return { t: "stack", base: readArgument(), under };
      }
      case "pmod": {
        const body = readArgument();
        return {
          t: "row",
          items: [
            { t: "space", em: 0.75 },
            sym("(", "main", "open"),
            { t: "text", text: "mod", font: "main" },
            { t: "space", em: 1 / 3 },
            body,
            sym(")", "main", "close"),
          ],
        };
      }
      case "colon":
        return sym(":", "main", "punct");
      default:
        return fail();
    }
  };

  /** One atom without scripts, or null at a terminator. */
  const parseAtom = (): MathNode | null => {
    skipSpace();
    const char = peek();
    if (char === undefined) return null;
    if (char === "{") {
      index++;
      const row = parseRow(new Set(["}"]));
      if (peek() !== "}") fail();
      index++;
      return row;
    }
    if (char === "}" || char === "&" || char === "]") return null;
    if (char === "\\") return parseCommand();
    index++;
    if (/[A-Za-z]/.test(char)) return sym(char, "math", "ord");
    if (/[0-9.]/.test(char)) {
      let text = char;
      while (/[0-9.]/.test(peek() ?? "")) text += tex[index++];
      return sym(text, "main", "ord");
    }
    if (char in BINARY_CHARS) return sym(BINARY_CHARS[char]!, "main", "bin");
    if (RELATION_CHARS.has(char)) return sym(char, "main", "rel");
    if (char === "(" || char === "[") return sym(char, "main", "open");
    if (char === ")" || char === "!" || char === "?") return sym(char, "main", "close");
    if (char === "," || char === ";") return sym(char, "main", "punct");
    if (char === "~") return { t: "space", em: 0.25 };
    if (char === "^" || char === "_" || char === "'") {
      index--;
      return { t: "row", items: [] };
    }
    if (char === "#" || char === "%") return fail();
    if (/[α-ω]/.test(char)) return sym(char, "math", "ord");
    return sym(char, "main", "ord");
  };

  /** Atoms with their scripts until a terminator (`}`, `]`, `&`, `\\`, `\right`, `\end`, EOF). */
  const parseRow = (stops: ReadonlySet<string>): MathNode => {
    if (++depth > MAX_DEPTH) fail();
    const items: MathNode[] = [];
    for (;;) {
      skipSpace();
      const char = peek();
      if (char === undefined || (stops.has(char) && char !== "\\")) break;
      if (char === "}" || char === "]" || char === "&") {
        if (!stops.has(char)) {
          if (char === "]") {
            index++;
            items.push(sym("]", "main", "close"));
            continue;
          }
          fail();
        }
        break;
      }
      if (char === "\\") {
        const name = peekCommand();
        if (name !== null && stops.has(name === "\\" ? "\\\\" : name)) break;
        if (name === "right" || name === "end" || name === "\\") fail();
        if (name === "displaystyle" || name === "textstyle" || name === "scriptstyle") {
          readCommand();
          const style: Style = name === "displaystyle" ? 0 : name === "textstyle" ? 1 : 2;
          items.push({ t: "style", style, body: parseRow(stops) });
          break;
        }
        if (name === "limits" || name === "nolimits") {
          readCommand();
          const previous = items.at(-1);
          const target = previous?.t === "scripts" ? previous.base : previous;
          if (target?.t !== "bigop" && target?.t !== "fn") fail();
          (target as { limits: boolean | null }).limits = name === "limits";
          continue;
        }
      }
      const atom = parseAtom();
      if (atom === null) fail();
      items.push(attachScripts(atom!));
    }
    depth--;
    return items.length === 1 ? items[0]! : { t: "row", items };
  };

  const attachScripts = (base: MathNode): MathNode => {
    let sup: MathNode | undefined;
    let sub: MathNode | undefined;
    for (;;) {
      skipSpace();
      const char = peek();
      if (
        char === "\\" &&
        (peekCommand() === "limits" || peekCommand() === "nolimits") &&
        (base.t === "bigop" || base.t === "fn")
      ) {
        (base as { limits: boolean | null }).limits = readCommand() === "limits";
        continue;
      }
      if (char === "'") {
        let primes = "";
        while (peek() === "'") {
          primes += "′";
          index++;
        }
        const prime = sym(primes, "main", "ord");
        sup = sup === undefined ? prime : { t: "row", items: [prime, sup] };
        continue;
      }
      if (char !== "^" && char !== "_") break;
      index++;
      const argument = readArgument();
      if (char === "^") {
        if (sup !== undefined && !(sup.t === "sym" && sup.text.startsWith("′"))) fail();
        sup = sup === undefined ? argument : { t: "row", items: [sup, argument] };
      } else {
        if (sub !== undefined) fail();
        sub = argument;
      }
    }
    return sup === undefined && sub === undefined ? base : { t: "scripts", base, sup, sub };
  };

  try {
    const rows = parseArrayBody(null);
    if (index < tex.length) fail();
    if (rows.length === 1 && rows[0]!.length === 1) return rows[0]![0]!;
    const columns = Math.max(...rows.map((row) => row.length));
    return columns > 1
      ? { t: "array", rows, align: ["r", "l"], gap: 0, paired: true, style: null }
      : { t: "array", rows, align: ["c"], gap: 1, paired: false, style: null };
  } catch {
    // PARSE_FAILURE, or a RangeError from pathological nesting: either way the source is shown.
    return null;
  }
}

const isEmptyRow = (node: MathNode) => node.t === "row" && node.items.length === 0;

function restyle(node: MathNode, font: MathFontKind): MathNode {
  switch (node.t) {
    case "sym":
      if (font === "bb" || font === "cal") {
        return /^[A-Za-z0-9]+$/.test(node.text) ? { ...node, font } : node;
      }
      return { ...node, font: node.font === "math" || node.font === "main" ? font : node.font };
    case "row":
      return { t: "row", items: node.items.map((item) => restyle(item, font)) };
    case "scripts":
      return { ...node, base: restyle(node.base, font) };
    default:
      return node;
  }
}

const SERIF = '"STIX Two Math", "Cambria Math", "Times New Roman", serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/** The canvas font for a math font kind; KaTeX's faces first, then serif fallbacks. */
function mathFont(kind: MathFontKind | "mono", px: number): string {
  const size = `${Math.round(px * 100) / 100}px`;
  switch (kind) {
    case "math":
      return `italic ${size} KaTeX_Math, ${SERIF}`;
    case "bold":
      return `bold ${size} KaTeX_Main, ${SERIF}`;
    case "bb":
      return `${size} KaTeX_AMS, ${SERIF}`;
    case "cal":
      return `${size} KaTeX_Caligraphic, ${SERIF}`;
    case "size1":
      return `${size} KaTeX_Size1, ${SERIF}`;
    case "size2":
      return `${size} KaTeX_Size2, ${SERIF}`;
    case "tt":
    case "mono":
      return `${size} ${MONO}`;
    default:
      return `${size} KaTeX_Main, ${SERIF}`;
  }
}

const NARROW = new Set("il.,;:'|!fjtrI()[]{}′");
const WIDE = new Set("mwMW∑∏∫⋯…");

/** Character-class width estimate, for callers without a canvas (about 0.5em average prose). */
export const approxMeasure: MeasureText = (text, font) => {
  const px = Number(/([0-9.]+)px/.exec(font)?.[1] ?? 16);
  if (font.includes("monospace")) return text.length * 0.6 * px;
  let em = 0;
  for (const char of text) {
    if (char === " ") em += 0.28;
    else if (NARROW.has(char)) em += 0.3;
    else if (WIDE.has(char)) em += 0.85;
    else if (/[A-Z0-9]/.test(char)) em += 0.62;
    else em += 0.52;
  }
  return em * px;
};

const SHORT = new Set("acemnorsuvwxzαεικνοπστυω+−=<>≤≥≠≈≡∼×⋅÷±∓∗∘∙:∈∉∪∩→←⇒⇐⇔↦∧∨¬");
const DESCENDERS = new Set("gjpqyβγζημξρφϕχψςϱ,;");
const TALL_DELIMS = new Set("()[]{}|‖⌊⌋⌈⌉⟨⟩/");

/** Height and depth (em) of a run of glyphs, from their character classes. */
function glyphExtent(text: string): { h: number; d: number } {
  let h = 0;
  let d = 0;
  for (const char of text) {
    if (TALL_DELIMS.has(char)) {
      h = Math.max(h, 0.75);
      d = Math.max(d, 0.25);
      continue;
    }
    if (char === "…" || char === ".") h = Math.max(h, 0.12);
    else if (char === "⋯") h = Math.max(h, 0.31);
    else if (char === "′") h = Math.max(h, 0.75);
    else h = Math.max(h, SHORT.has(char) ? 0.45 : 0.7);
    if (DESCENDERS.has(char)) d = Math.max(d, 0.2);
    if ("=≤≥≠≈≡+−×±".includes(char)) d = Math.max(d, 0.08);
  }
  return { h, d };
}

const SIZE_FACTORS = [1, 1, 0.7, 0.5] as const;
const AXIS = 0.25;
const RULE = 0.04;
const X_HEIGHT = 0.431;
const SCRIPT_SPACE = 0.05;
const NULL_DELIMITER = 0.12;
// TeX's inter-atom spacing in mu (1/18 em); negative values apply only in display and text style.
const SPACING: Record<AtomClass, Record<AtomClass, number>> = {
  ord: { ord: 0, op: 3, bin: -4, rel: -5, open: 0, close: 0, punct: 0, inner: -3 },
  op: { ord: 3, op: 3, bin: 0, rel: -5, open: 0, close: 0, punct: 0, inner: -3 },
  bin: { ord: -4, op: -4, bin: 0, rel: 0, open: -4, close: 0, punct: 0, inner: -4 },
  rel: { ord: -5, op: -5, bin: 0, rel: 0, open: -5, close: 0, punct: 0, inner: -5 },
  open: { ord: 0, op: 0, bin: 0, rel: 0, open: 0, close: 0, punct: 0, inner: 0 },
  close: { ord: 0, op: 3, bin: -4, rel: -5, open: 0, close: 0, punct: 0, inner: -3 },
  punct: { ord: -3, op: -3, bin: 0, rel: -3, open: -3, close: -3, punct: -3, inner: -3 },
  inner: { ord: -3, op: 3, bin: -4, rel: -5, open: -3, close: 0, punct: -3, inner: -3 },
};

const scriptStyle = (style: Style): Style => (style < 2 ? 2 : 3);
const fracStyle = (style: Style): Style => (style === 0 ? 1 : style === 1 ? 2 : 3);

function shift(ops: ReadonlyArray<MathOp>, dx: number, dy: number, into: MathOp[]): void {
  for (const op of ops) {
    if (op.k === "path") {
      into.push({
        k: "path",
        lw: op.lw,
        pts: op.pts.map((value, index) => value + (index % 2 === 0 ? dx : dy)),
      });
    } else {
      into.push({ ...op, x: op.x + dx, y: op.y + dy });
    }
  }
}

const emptyBox: MathBox = { w: 0, h: 0, d: 0, ops: [] };

function hbox(parts: ReadonlyArray<{ box: MathBox; dx?: number; dy?: number }>): MathBox {
  const ops: MathOp[] = [];
  let x = 0;
  let h = 0;
  let d = 0;
  for (const { box, dx = 0, dy = 0 } of parts) {
    shift(box.ops, x + dx, dy, ops);
    h = Math.max(h, box.h - dy);
    d = Math.max(d, box.d + dy);
    x += box.w + dx;
  }
  return { w: x, h, d, ops };
}

function sampleQuad(
  out: number[],
  [x0, y0]: readonly [number, number],
  [x1, y1]: readonly [number, number],
  [x2, y2]: readonly [number, number],
  steps = 8,
) {
  for (let step = out.length === 0 ? 0 : 1; step <= steps; step++) {
    const t = step / steps;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    out.push(a * x0 + b * x1 + c * x2, a * y0 + b * y1 + c * y2);
  }
}

/** A delimiter spanning `top`..`bottom`, as a stroked path in a box of its own width. */
function pathDelimiter(char: string, top: number, bottom: number, em: number): MathBox {
  const height = bottom - top;
  const lw = Math.min(0.09, 0.05 + 0.006 * (height / em)) * em;
  const narrow = char === "|" || char === "‖";
  const w =
    (narrow
      ? 0.3
      : char === "(" || char === ")"
        ? Math.min(0.62, 0.38 + 0.05 * (height / em))
        : 0.5) * em;
  const mid = (top + bottom) / 2;
  const left = 0.12 * em;
  const right = w - 0.12 * em;
  const mirror = (pts: number[]) =>
    pts.map((value, index) => (index % 2 === 0 ? w - value : value));
  let paths: number[][] = [];
  switch (char) {
    case "(":
    case ")": {
      const pts: number[] = [];
      for (let step = 0; step <= 20; step++) {
        const t = step / 20;
        pts.push(right - (right - left) * Math.sin(Math.PI * t), top + t * height);
      }
      paths = [char === "(" ? pts : mirror(pts)];
      break;
    }
    case "[":
    case "]": {
      const pts = [right, top, left + lw / 2, top, left + lw / 2, bottom, right, bottom];
      paths = [char === "[" ? pts : mirror(pts)];
      break;
    }
    case "{":
    case "}": {
      const amp = (right - left) / 2;
      const center = (left + right) / 2;
      const r = Math.min(amp * 1.6, height / 4);
      const pts: number[] = [];
      sampleQuad(pts, [right, top], [center, top], [center, top + r]);
      pts.push(center, mid - r);
      sampleQuad(pts, [center, mid - r], [center, mid], [left, mid]);
      sampleQuad(pts, [left, mid], [center, mid], [center, mid + r]);
      pts.push(center, bottom - r);
      sampleQuad(pts, [center, bottom - r], [center, bottom], [right, bottom]);
      paths = [char === "{" ? pts : mirror(pts)];
      break;
    }
    case "⌊":
    case "⌋": {
      const pts = [left + lw / 2, top, left + lw / 2, bottom, right, bottom];
      paths = [char === "⌊" ? pts : mirror(pts)];
      break;
    }
    case "⌈":
    case "⌉": {
      const pts = [left + lw / 2, bottom, left + lw / 2, top, right, top];
      paths = [char === "⌈" ? pts : mirror(pts)];
      break;
    }
    case "⟨":
    case "⟩": {
      const pts = [right, top, left, mid, right, bottom];
      paths = [char === "⟨" ? pts : mirror(pts)];
      break;
    }
    case "/":
      paths = [[left, bottom, right, top]];
      break;
    case "\\":
      paths = [[left, top, right, bottom]];
      break;
    case "‖":
      paths = [
        [w / 2 - 0.06 * em, top, w / 2 - 0.06 * em, bottom],
        [w / 2 + 0.06 * em, top, w / 2 + 0.06 * em, bottom],
      ];
      break;
    default:
      paths = [[w / 2, top, w / 2, bottom]];
  }
  return { w, h: -top, d: bottom, ops: paths.map((pts) => ({ k: "path" as const, pts, lw })) };
}

/** A delimiter tall enough for content of height `h` and depth `d`, centred on the axis. */
function delimiterBox(
  char: string,
  h: number,
  d: number,
  em: number,
  measure: MeasureText,
  minSize?: number,
): MathBox {
  if (char === "") return { w: NULL_DELIMITER * em, h: 0, d: 0, ops: [] };
  const axis = AXIS * em;
  const needed = Math.max(2 * Math.max(h - axis, d + axis), (minSize ?? 0) * em);
  if (needed <= 1.02 * em && minSize === undefined) {
    const font = mathFont("main", em);
    const extent = glyphExtent(char);
    return {
      w: measure(char, font),
      h: extent.h * em,
      d: extent.d * em,
      ops: [{ k: "text", x: 0, y: 0, text: char, font }],
    };
  }
  const half = Math.max(needed, 1.0 * em) / 2;
  return pathDelimiter(char, -axis - half, -axis + half, em);
}

interface Laid {
  readonly box: MathBox;
  readonly cls: AtomClass;
  /** Italic correction for a following superscript. */
  readonly italic?: number;
  /** A single glyph, whose scripts sit at fixed shifts instead of following its extent. */
  readonly glyph?: boolean;
}

/** Lays out a parsed formula at `size` page units per em; `display` sets display style. */
export function layoutMath(
  node: MathNode,
  size: number,
  measure: MeasureText,
  display = false,
): MathBox {
  const lay = (node: MathNode, style: Style): Laid => {
    const em = size * SIZE_FACTORS[style];
    switch (node.t) {
      case "sym": {
        const font = mathFont(node.font, em);
        const extent = glyphExtent(node.text);
        const w = measure(node.text, font);
        const box: MathBox = {
          w,
          h: extent.h * em,
          d: extent.d * em,
          ops: [{ k: "text", x: 0, y: 0, text: node.text, font }],
        };
        return { box, cls: node.cls, glyph: true, italic: node.font === "math" ? 0.06 * em : 0 };
      }
      case "text": {
        const font = mathFont(node.font, em);
        return {
          box: {
            w: measure(node.text, font),
            h: 0.7 * em,
            d: 0.2 * em,
            ops: [{ k: "text", x: 0, y: 0, text: node.text, font }],
          },
          cls: "ord",
        };
      }
      case "fn": {
        const font = mathFont("main", em);
        const extent = glyphExtent(node.text.replace(/ /g, ""));
        return {
          box: {
            w: measure(node.text, font),
            h: extent.h * em,
            d: extent.d * em,
            ops: [{ k: "text", x: 0, y: 0, text: node.text, font }],
          },
          cls: "op",
          glyph: true,
        };
      }
      case "space":
        return { box: { w: node.em * em, h: 0, d: 0, ops: [] }, cls: "ord" };
      case "row":
        return { box: layRow(node.items, style), cls: "ord" };
      case "style":
        return { box: layRow([node.body], node.style), cls: "ord" };
      case "scripts":
        return layScripts(node, style);
      case "frac":
        return { box: layFrac(node, node.style ?? style), cls: "ord" };
      case "sqrt":
        return { box: laySqrt(node, style), cls: "ord" };
      case "bigop": {
        const big = style === 0;
        const font = mathFont(big ? "size2" : "size1", em);
        const h = (node.integral ? (big ? 1.36 : 0.806) : big ? 1.05 : 0.75) * em;
        const d = (node.integral ? (big ? 0.862 : 0.306) : big ? 0.55 : 0.25) * em;
        // Centre the operator on the math axis, as TeX does.
        const dy = (h - d) / 2 - AXIS * em;
        return {
          box: {
            w: measure(node.text, font),
            h: h - dy,
            d: d + dy,
            ops: [{ k: "text", x: 0, y: dy, text: node.text, font }],
          },
          cls: "op",
          italic: node.integral ? (big ? 0.44 : 0.19) * em : 0,
        };
      }
      case "delim": {
        const inner = layRow([node.body], style);
        const left = delimiterBox(node.left, inner.h, inner.d, em, measure, node.size ?? undefined);
        const right = delimiterBox(
          node.right,
          inner.h,
          inner.d,
          em,
          measure,
          node.size ?? undefined,
        );
        const parts =
          node.size !== null
            ? [{ box: node.left ? left : right }]
            : [{ box: left }, { box: inner }, { box: right }];
        const cls: AtomClass =
          node.size === null ? "inner" : node.left ? "open" : node.right ? "close" : "ord";
        return { box: hbox(parts), cls };
      }
      case "accent":
        return { box: layAccent(node.kind, layRow([node.body], style), em), cls: "ord" };
      case "stack": {
        const base = lay(node.base, style);
        return {
          box: layLimits(base.box, node.over, node.under, style, 0.6 * em),
          cls: node.base.t === "sym" && node.base.cls === "rel" ? "rel" : base.cls,
        };
      }
      case "array":
        return { box: layArray(node, node.style ?? (style === 0 ? 0 : style)), cls: "ord" };
    }
  };

  const layRow = (items: ReadonlyArray<MathNode>, style: Style): MathBox => {
    const flat = items;
    const laid = flat.map((item) => lay(item, style));
    // A binary operator with nothing to combine on one side is set as an ordinary symbol.
    const classes = laid.map((entry) => entry.cls);
    classes.forEach((cls, k) => {
      if (cls !== "bin") return;
      const before = classes[k - 1];
      const after = classes[k + 1];
      if (before === undefined || ["bin", "op", "rel", "open", "punct"].includes(before))
        classes[k] = "ord";
      else if (after === undefined || ["rel", "close", "punct"].includes(after)) classes[k] = "ord";
    });
    const em = size * SIZE_FACTORS[style];
    const parts: Array<{ box: MathBox; dx?: number }> = [];
    laid.forEach((entry, k) => {
      const previous = k > 0 ? classes[k - 1] : undefined;
      const isSpace = flat[k]!.t === "space";
      let gap = 0;
      if (previous !== undefined && !isSpace && flat[k - 1]!.t !== "space") {
        const mu = SPACING[previous][classes[k]!];
        gap = mu < 0 ? (style < 2 ? -mu : 0) : mu;
      }
      parts.push({ box: entry.box, dx: (gap / 18) * em });
    });
    return parts.length === 0 ? emptyBox : hbox(parts);
  };

  const layScripts = (node: Extract<MathNode, { t: "scripts" }>, style: Style): Laid => {
    const base = lay(node.base, style);
    const em = size * SIZE_FACTORS[style];
    const limitsBelow =
      (node.base.t === "bigop" || node.base.t === "fn") &&
      (node.base.limits ?? (style === 0 && !(node.base.t === "bigop" && node.base.integral)));
    if (limitsBelow) {
      return { box: layLimits(base.box, node.sup, node.sub, style, 0), cls: "op" };
    }
    const child = scriptStyle(style);
    const childEm = size * SIZE_FACTORS[child];
    const sup = node.sup ? layRow([node.sup], child) : null;
    const sub = node.sub ? layRow([node.sub], child) : null;
    let u = base.glyph ? 0 : base.box.h - 0.386 * childEm;
    let v = base.glyph ? 0 : base.box.d + 0.05 * childEm;
    if (sup) u = Math.max(u, (style === 0 ? 0.413 : 0.363) * em, sup.d + 0.25 * X_HEIGHT * em);
    if (sub && !sup) v = Math.max(v, 0.15 * em, sub.h - 0.8 * X_HEIGHT * em);
    if (sup && sub) {
      v = Math.max(v, 0.247 * em);
      const gap = u - sup.d - (sub.h - v);
      if (gap < 4 * RULE * em) v += 4 * RULE * em - gap;
      const lift = 0.8 * X_HEIGHT * em - (u - sup.d);
      if (lift > 0) {
        u += lift;
        v -= lift;
      }
    }
    const italic = base.italic ?? 0;
    const ops: MathOp[] = [...base.box.ops];
    let w = base.box.w;
    let h = base.box.h;
    let d = base.box.d;
    const integralSub = node.base.t === "bigop" && node.base.integral ? italic : 0;
    if (sup) {
      shift(sup.ops, base.box.w + (node.base.t === "bigop" ? 0 : italic), -u, ops);
      w = Math.max(w, base.box.w + italic + sup.w);
      h = Math.max(h, u + sup.h);
    }
    if (sub) {
      shift(sub.ops, base.box.w - integralSub * 0.5, v, ops);
      w = Math.max(w, base.box.w + sub.w);
      d = Math.max(d, v + sub.d);
    }
    return { box: { w: w + SCRIPT_SPACE * em, h, d, ops }, cls: base.cls };
  };

  /** Limits centred above and below an operator (display \sum, \lim, \overset). */
  const layLimits = (
    base: MathBox,
    over: MathNode | undefined,
    under: MathNode | undefined,
    style: Style,
    gapOverride: number,
  ): MathBox => {
    const em = size * SIZE_FACTORS[style];
    const child = scriptStyle(style);
    const up = over ? layRow([over], child) : null;
    const down = under ? layRow([under], child) : null;
    const w = Math.max(base.w, up?.w ?? 0, down?.w ?? 0);
    const ops: MathOp[] = [];
    shift(base.ops, (w - base.w) / 2, 0, ops);
    let h = base.h;
    let d = base.d;
    if (up) {
      const gap = gapOverride > 0 ? 0.1 * em : Math.max(0.111 * em, 0.2 * em - up.d);
      const baseline = -(base.h + gap + up.d);
      shift(up.ops, (w - up.w) / 2, baseline, ops);
      h = -baseline + up.h + (gapOverride > 0 ? 0 : 0.1 * em);
    }
    if (down) {
      const gap = gapOverride > 0 ? 0.1 * em : Math.max(0.167 * em, 0.6 * em - down.h);
      const baseline = base.d + gap + down.h;
      shift(down.ops, (w - down.w) / 2, baseline, ops);
      d = baseline + down.d + (gapOverride > 0 ? 0 : 0.1 * em);
    }
    return { w, h, d, ops };
  };

  const layFrac = (node: Extract<MathNode, { t: "frac" }>, style: Style): MathBox => {
    const em = size * SIZE_FACTORS[style];
    const child = fracStyle(style);
    const num = layRow([node.num], child);
    const den = layRow([node.den], child);
    const theta = node.bar ? RULE * em : 0;
    const axis = AXIS * em;
    let up = (style === 0 ? 0.677 : node.bar ? 0.394 : 0.444) * em;
    let down = (style === 0 ? 0.686 : 0.345) * em;
    const clearance = node.bar
      ? (style === 0 ? 3 : 1) * RULE * em
      : (style === 0 ? 7 : 3) * RULE * em;
    if (node.bar) {
      const above = up - num.d - (axis + theta / 2);
      if (above < clearance) up += clearance - above;
      const below = axis - theta / 2 - (den.h - down);
      if (below < clearance) down += clearance - below;
    } else {
      const gap = up - num.d - (den.h - down);
      if (gap < clearance) {
        up += (clearance - gap) / 2;
        down += (clearance - gap) / 2;
      }
    }
    const pad = NULL_DELIMITER * em;
    const w = Math.max(num.w, den.w) + 2 * pad;
    const ops: MathOp[] = [];
    shift(num.ops, (w - num.w) / 2, -up, ops);
    shift(den.ops, (w - den.w) / 2, down, ops);
    if (node.bar)
      ops.push({ k: "rule", x: pad * 0.6, y: -axis - theta / 2, w: w - pad * 1.2, h: theta });
    return { w, h: up + num.h, d: down + den.d, ops };
  };

  const laySqrt = (node: Extract<MathNode, { t: "sqrt" }>, style: Style): MathBox => {
    const em = size * SIZE_FACTORS[style];
    const body = layRow([node.body], style);
    const theta = RULE * em;
    const gap = theta + (style === 0 ? X_HEIGHT / 4 : RULE / 4) * em;
    const bodyH = Math.max(body.h, 0.45 * em);
    const bodyD = Math.max(body.d, 0.05 * em);
    const top = -(bodyH + gap + theta / 2);
    const bottom = bodyD + 0.08 * em;
    const height = bottom - top;
    const signW = Math.min(1.0, 0.62 + 0.06 * (height / em)) * em;
    let indexBox: MathBox | null = null;
    let indent = 0;
    if (node.index) {
      indexBox = layRow([node.index], 3);
      indent = Math.max(0, indexBox.w - signW * 0.45);
    }
    const x0 = indent;
    const lw = theta * 1.15;
    const tick = bottom - height * 0.42;
    const pts = [
      x0 + 0.05 * em,
      tick + 0.08 * em,
      x0 + 0.17 * em,
      tick - 0.02 * em,
      x0 + signW * 0.45,
      bottom,
      x0 + signW - lw / 2,
      top,
      x0 + signW + body.w + 0.08 * em,
      top,
    ];
    const ops: MathOp[] = [{ k: "path", pts, lw }];
    shift(body.ops, x0 + signW + 0.04 * em, 0, ops);
    let h = -top + theta;
    if (indexBox) {
      const raise = -(bottom - height * 0.6) + indexBox.d;
      shift(indexBox.ops, Math.max(0, x0 + signW * 0.45 - indexBox.w), -raise, ops);
      h = Math.max(h, raise + indexBox.h);
    }
    return { w: x0 + signW + body.w + 0.12 * em, h, d: bottom, ops };
  };

  const layAccent = (kind: AccentKind, body: MathBox, em: number): MathBox => {
    const lw = 0.05 * em;
    const ops: MathOp[] = [...body.ops];
    const w = body.w;
    if (kind === "under") {
      const y = body.d + 0.12 * em;
      ops.push({ k: "rule", x: 0, y, w, h: RULE * em });
      return { w, h: body.h, d: y + RULE * em, ops };
    }
    const base = -Math.max(body.h, 0.45 * em) - 0.1 * em;
    const cx =
      w / 2 +
      (body.ops.some((op) => op.k === "text" && op.font.startsWith("italic")) ? 0.05 * em : 0);
    const reach = Math.max(
      0.2 * em,
      Math.min(w / 2, kind === "bar" || kind === "vec" ? w / 2 : 0.35 * em),
    );
    let top = base - 0.14 * em;
    switch (kind) {
      case "bar":
        ops.push({
          k: "rule",
          x: 0.04 * em,
          y: base - RULE * em,
          w: Math.max(w - 0.08 * em, 0.3 * em),
          h: RULE * em,
        });
        top = base - RULE * em;
        break;
      case "hat":
        ops.push({
          k: "path",
          pts: [cx - reach, base, cx, base - 0.14 * em, cx + reach, base],
          lw,
        });
        break;
      case "tilde": {
        const pts: number[] = [];
        for (let step = 0; step <= 12; step++) {
          const t = step / 12;
          pts.push(
            cx - reach + 2 * reach * t,
            base - 0.06 * em - Math.sin(t * 2 * Math.PI) * 0.06 * em,
          );
        }
        ops.push({ k: "path", pts, lw });
        break;
      }
      case "vec": {
        const left = Math.min(0.05 * em, w / 2 - 0.2 * em);
        const right = Math.max(w - 0.02 * em, left + 0.45 * em);
        const y = base - 0.05 * em;
        ops.push({ k: "path", pts: [left, y, right, y], lw });
        ops.push({
          k: "path",
          pts: [right - 0.12 * em, y - 0.09 * em, right, y, right - 0.12 * em, y + 0.09 * em],
          lw,
        });
        top = y - 0.12 * em;
        break;
      }
      case "dot":
        ops.push({ k: "path", pts: [cx, base - 0.05 * em, cx, base - 0.05 * em], lw: 0.1 * em });
        break;
      case "ddot":
        for (const dx of [-0.1, 0.1]) {
          ops.push({
            k: "path",
            pts: [cx + dx * em, base - 0.05 * em, cx + dx * em, base - 0.05 * em],
            lw: 0.1 * em,
          });
        }
        break;
    }
    return { w: Math.max(w, 0.4 * em), h: Math.max(body.h, -top), d: body.d, ops };
  };

  const layArray = (node: Extract<MathNode, { t: "array" }>, style: Style): MathBox => {
    const em = size * SIZE_FACTORS[style];
    const cells = node.rows.map((row) => row.map((cell) => layRow([cell], style)));
    const columns = Math.max(...cells.map((row) => row.length));
    const widths = Array.from({ length: columns }, (_, column) =>
      Math.max(0, ...cells.map((row) => row[column]?.w ?? 0)),
    );
    const alignOf = (column: number): ColumnAlign =>
      node.paired
        ? column % 2 === 0
          ? "r"
          : "l"
        : (node.align[column] ?? node.align.at(-1) ?? "c");
    const gapAfter = (column: number) =>
      node.paired ? (column % 2 === 0 ? 0 : 2 * em) : node.gap * em;
    const strutH = 0.7 * em;
    const strutD = 0.3 * em;
    const gathered = node.align.length === 1 && node.gap === 1 && node.style === 0;
    const jot = (node.paired || gathered ? 0.25 : 0.12) * em;
    const ops: MathOp[] = [];
    let y = 0;
    const rowTops: number[] = [];
    cells.forEach((row, rowIndex) => {
      const h = Math.max(strutH, ...row.map((cell) => cell.h));
      const d = Math.max(strutD, ...row.map((cell) => cell.d));
      if (rowIndex > 0) y += jot;
      rowTops.push(y);
      const baseline = y + h;
      let x = 0;
      for (let column = 0; column < columns; column++) {
        const cell = row[column];
        const width = widths[column]!;
        if (cell) {
          const align = alignOf(column);
          const dx = align === "l" ? 0 : align === "r" ? width - cell.w : (width - cell.w) / 2;
          // In aligned pairs, the right column starts with its relation's spacing.
          const relationGap =
            node.paired && column % 2 === 1 && startsWithRelation(node.rows[rowIndex]![column]!)
              ? (5 / 18) * em
              : 0;
          shift(cell.ops, x + dx + relationGap, baseline, ops);
          if (relationGap > 0) widths[column] = Math.max(width, cell.w + relationGap);
        }
        x += widths[column]! + (column < columns - 1 ? gapAfter(column) : 0);
      }
      y = baseline + d;
    });
    const w = widths.reduce(
      (sum, width, column) => sum + width + (column < columns - 1 ? gapAfter(column) : 0),
      0,
    );
    const total = y;
    const axis = AXIS * em;
    const dy = -(total / 2) - axis;
    const moved: MathOp[] = [];
    shift(ops, 0, dy, moved);
    return { w, h: total / 2 + axis, d: total / 2 - axis, ops: moved };
  };

  return layRow([node], display ? 0 : 1);
}

function startsWithRelation(node: MathNode): boolean {
  if (node.t === "sym") return node.cls === "rel";
  if (node.t === "row") return node.items[0] !== undefined && startsWithRelation(node.items[0]);
  if (node.t === "scripts") return startsWithRelation(node.base);
  return false;
}

/** The source shown when math does not parse: monospace, exactly as written. */
function rawBox(source: string, size: number, measure: MeasureText): MathBox {
  const font = mathFont("mono", size * 0.85);
  return {
    w: measure(source, font),
    h: 0.7 * size,
    d: 0.2 * size,
    ops: [{ k: "text", x: 0, y: 0, text: source, font }],
  };
}

/** Typesets one math segment; unsupported or malformed TeX comes back as its raw source. */
export function typesetMath(
  tex: string,
  source: string,
  size: number,
  display: boolean,
  measure: MeasureText,
): { readonly box: MathBox; readonly ok: boolean } {
  const node = parseMath(tex);
  if (node === null) return { box: rawBox(source, size, measure), ok: false };
  return { box: layoutMath(node, size, measure, display), ok: true };
}

/** Math is set a little larger than the sans prose so their x-heights match. */
const MATH_SCALE = 1.15;
/** Display math is centred in boxes at least this wide (page units); narrower ones align left. */
const DISPLAY_CENTER_MIN_WIDTH = 480;
const MIN_DISPLAY_SHRINK = 0.55;
/** Share of a prose line's height above the baseline. */
const PROSE_ASCENT = 0.74;

export interface ProseStyle {
  readonly font: (size: number) => string;
  readonly lineHeight: number;
}

export interface RichTextLayout {
  readonly height: number;
  readonly lineCount: number;
  /** Ops relative to the item's top-left corner. */
  readonly ops: ReadonlyArray<MathOp>;
}

type Piece =
  | { readonly kind: "word"; readonly text: string; readonly w: number; readonly font: string }
  | { readonly kind: "space"; readonly w: number }
  | { readonly kind: "box"; readonly box: MathBox }
  | { readonly kind: "break" }
  | { readonly kind: "display"; readonly box: MathBox };

type Placed =
  | { readonly kind: "word"; readonly text: string; readonly x: number; readonly font: string }
  | { readonly kind: "box"; readonly box: MathBox; readonly x: number };

interface Line {
  readonly items: Placed[];
  readonly display?: boolean;
}

/**
 * Lays out a text item: prose words wrap to `width`, each inline math segment is an unbreakable
 * box on the baseline (its line grows to fit it), and display math gets its own line, centred
 * when the box is wide and shrunk when it would not fit.
 */
export function layoutRichText(
  text: string,
  width: number,
  size: number,
  measure: MeasureText,
  prose: ProseStyle,
): RichTextLayout {
  const font = prose.font(size);
  const mathSize = size * MATH_SCALE;
  const pieces: Piece[] = [];
  for (const segment of splitMathSegments(text)) {
    if (segment.kind === "text") {
      pushWords(pieces, segment.text, font, measure);
      continue;
    }
    if (!segment.display) {
      pieces.push({
        kind: "box",
        box: typesetMath(segment.tex, segment.source, mathSize, false, measure).box,
      });
      continue;
    }
    let typeset = typesetMath(segment.tex, segment.source, mathSize, true, measure);
    if (typeset.ok && typeset.box.w > width && width > 0) {
      const factor = Math.max(MIN_DISPLAY_SHRINK, width / typeset.box.w);
      typeset = typesetMath(segment.tex, segment.source, mathSize * factor, true, measure);
    }
    if (typeset.ok) {
      pieces.push({ kind: "display", box: typeset.box });
      continue;
    }
    // Unparsed display math wraps like prose on lines of its own, so a long source stays visible.
    if (pieces.length > 0 && pieces.at(-1)!.kind !== "break") pieces.push({ kind: "break" });
    pushWords(pieces, segment.source, mathFont("mono", size * 0.85), measure);
    pieces.push({ kind: "break" });
  }

  const lines: Line[] = [];
  let line: Placed[] = [];
  let x = 0;
  let pendingSpace = 0;
  let paragraphStart = true;
  let afterDisplay = false;
  const endLine = () => {
    lines.push({ items: line });
    line = [];
    x = 0;
    pendingSpace = 0;
  };

  let index = 0;
  while (index < pieces.length) {
    const piece = pieces[index]!;
    if (piece.kind === "break") {
      index++;
      paragraphStart = true;
      // The newline that follows display math only ends the display line.
      if (afterDisplay && line.length === 0) {
        afterDisplay = false;
        continue;
      }
      endLine();
      continue;
    }
    if (piece.kind === "display") {
      index++;
      if (line.length > 0) endLine();
      lines.push({ items: [{ kind: "box", box: piece.box, x: 0 }], display: true });
      afterDisplay = true;
      paragraphStart = true;
      continue;
    }
    afterDisplay = false;
    if (piece.kind === "space") {
      index++;
      // Leading spaces indent a paragraph's first line; spaces at a wrap are dropped.
      if (line.length === 0) {
        if (paragraphStart) x += piece.w;
      } else {
        pendingSpace += piece.w;
      }
      continue;
    }
    // A unit: the run of words and math boxes up to the next space or break.
    let end = index;
    let unitW = 0;
    while (end < pieces.length) {
      const next = pieces[end]!;
      if (next.kind === "word") unitW += next.w;
      else if (next.kind === "box") unitW += next.box.w;
      else break;
      end++;
    }
    const unit = pieces.slice(index, end) as Array<Extract<Piece, { kind: "word" | "box" }>>;
    index = end;
    paragraphStart = false;
    if (line.length > 0 && x + pendingSpace + unitW > width) endLine();
    if (line.length > 0) x += pendingSpace;
    pendingSpace = 0;
    const lone = unit.length === 1 ? unit[0]! : null;
    if (x + unitW > width && lone?.kind === "word") {
      // A word wider than the box breaks between characters.
      let chunk = "";
      for (const char of lone.text) {
        const next = chunk + char;
        if (chunk !== "" && x + measure(next, lone.font) > width) {
          line.push({ kind: "word", text: chunk, x, font: lone.font });
          endLine();
          chunk = char;
        } else {
          chunk = next;
        }
      }
      line.push({ kind: "word", text: chunk, x, font: lone.font });
      x += measure(chunk, lone.font);
      continue;
    }
    for (const part of unit) {
      if (part.kind === "word") {
        line.push({ kind: "word", text: part.text, x, font: part.font });
        x += part.w;
      } else {
        line.push({ kind: "box", box: part.box, x });
        x += part.box.w;
      }
    }
  }
  if (line.length > 0 || lines.length === 0 || !afterDisplay) endLine();

  const lineHeight = size * prose.lineHeight;
  const proseAbove = lineHeight * PROSE_ASCENT;
  const proseBelow = lineHeight - proseAbove;
  const ops: MathOp[] = [];
  let top = 0;
  for (const entry of lines) {
    let above = proseAbove;
    let below = proseBelow;
    const extra = (entry.display ? 0.2 : 0.04) * size;
    for (const item of entry.items) {
      if (item.kind !== "box") continue;
      above = Math.max(above, item.box.h + extra);
      below = Math.max(below, item.box.d + extra);
    }
    const baseline = top + above;
    for (const item of entry.items) {
      if (item.kind === "word") {
        if (item.text !== "")
          ops.push({ k: "text", x: item.x, y: baseline, text: item.text, font: item.font });
        continue;
      }
      const dx = entry.display
        ? width >= DISPLAY_CENTER_MIN_WIDTH && item.box.w < width
          ? (width - item.box.w) / 2
          : 0
        : item.x;
      shift(item.box.ops, dx, baseline, ops);
    }
    top = baseline + below;
  }
  return { height: Math.max(top, lineHeight), lineCount: lines.length, ops };
}

function pushWords(pieces: Piece[], text: string, font: string, measure: MeasureText) {
  const spaceW = measure(" ", font);
  text.split("\n").forEach((paragraph, k) => {
    if (k > 0) pieces.push({ kind: "break" });
    paragraph.split(" ").forEach((word, j) => {
      if (j > 0) pieces.push({ kind: "space", w: spaceW });
      if (word !== "") pieces.push({ kind: "word", text: word, w: measure(word, font), font });
    });
  });
}
