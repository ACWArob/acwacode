/**
 * A page's readable text, for the tab the user shares, with what is typed or chosen in its fields.
 * Fields only the user may read are skipped whole.
 */

const NEVER = new Set(
  "SCRIPT STYLE NOSCRIPT TEMPLATE SVG CANVAS IFRAME OBJECT EMBED VIDEO AUDIO OPTION OPTGROUP DATALIST".split(
    " ",
  ),
);

const CONTROLS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** Inputs holding nothing a person typed or chose. */
const UNTYPED = new Set(["hidden", "file", "submit", "button", "reset", "image"]);

const BLOCKS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE BR CAPTION DD DETAILS DIALOG DIV DL DT FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TFOOT THEAD TR UL".split(
    " ",
  ),
);

/** The page's menus and furniture, left out when nothing marks the main content. */
const FURNITURE =
  "nav, aside, body > header, body > footer, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]";

/** Less than this is not the main content, whatever it is marked as. */
const MAIN_MIN_CHARS = 200;

/** What a control holds, as a person looking at it would read it. */
const heldBy = (control: Element) => {
  if (control.tagName === "SELECT") {
    return [...(control as HTMLSelectElement).selectedOptions].map((each) => each.label).join(", ");
  }
  const { type, checked, value } = control as HTMLInputElement;
  if (type === "checkbox" || type === "radio") return checked ? "[checked]" : "[unchecked]";
  return UNTYPED.has(type) ? "" : value;
};

export interface TextOptions {
  /** Fields only the user may read, however they are built. */
  readonly isSecret: (element: Element) => boolean;
  readonly shadowOf: (element: Element) => ShadowRoot | null;
  readonly skip?: (element: Element) => boolean;
  /** For naming an element, where what a control holds is not part of the words. */
  readonly withoutControls?: boolean;
}

export function textIn(root: Node, options: TextOptions): string {
  const parts: Array<string> = [];
  const visit = (node: Node, shown: boolean) => {
    if (node.nodeType === 3) {
      if (shown) parts.push((node.textContent ?? "").replace(/\s+/g, " "));
      return;
    }
    if (node.nodeType !== 1) {
      for (const child of node.childNodes) visit(child, shown);
      return;
    }
    const element = node as Element;
    if (options.isSecret(element) || options.skip?.(element)) return;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if (style?.display === "none" || element.hasAttribute("hidden")) return;
    // A child may be visible inside a hidden parent, so only this element's own words go.
    const visible = style?.visibility !== "hidden";
    const tag = element.tagName.toUpperCase();
    if (NEVER.has(tag)) return;
    if (CONTROLS.has(tag)) {
      if (visible && !options.withoutControls) parts.push(` ${heldBy(element)} `);
      return;
    }
    if (BLOCKS.has(tag)) parts.push("\n");
    const shadow = options.shadowOf(element);
    const slotted = tag === "SLOT" ? (element as HTMLSlotElement).assignedNodes() : [];
    const children = shadow ? shadow.childNodes : slotted.length > 0 ? slotted : element.childNodes;
    for (const child of children) visit(child, visible);
    if (BLOCKS.has(tag)) parts.push("\n");
    else if (tag === "TD" || tag === "TH") parts.push(" ");
  };
  visit(root, true);
  return parts
    .join("")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The main content where the page marks it, and the page without its furniture otherwise. */
export function mainText(document: Document, options: TextOptions): string {
  const articles = document.querySelectorAll("article");
  const marked =
    document.querySelector("main, [role=main]") ?? (articles.length === 1 ? articles[0]! : null);
  if (marked !== null) {
    const text = textIn(marked, options);
    if (text.length >= MAIN_MIN_CHARS) return text;
  }
  if (document.body === null) return "";
  const plain = textIn(document.body, {
    ...options,
    skip: (element) => element.matches(FURNITURE),
  });
  return plain.length >= MAIN_MIN_CHARS ? plain : textIn(document.body, options);
}

/** The selected text, unless the selection reaches into a field only the user may read. */
export function selectedText(document: Document, options: Pick<TextOptions, "isSecret">): string {
  const active = document.activeElement;
  if (active !== null) {
    if (options.isSecret(active)) return "";
    // A selection inside an input or text area is not part of the document's own.
    const { selectionStart, selectionEnd, value } = active as Partial<HTMLInputElement>;
    if (value !== undefined && (selectionEnd ?? 0) > (selectionStart ?? 0)) {
      return value.slice(selectionStart ?? 0, selectionEnd ?? 0).trim();
    }
  }
  const selection = document.defaultView?.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
  const range = selection.getRangeAt(0);
  const from = range.commonAncestorContainer;
  const scope = from.nodeType === 1 ? (from as Element) : from.parentElement;
  if (scope === null) return "";
  for (let element: Element | null = scope; element; element = element.parentElement) {
    if (options.isSecret(element)) return "";
  }
  for (const element of scope.querySelectorAll("*")) {
    if (range.intersectsNode(element) && options.isSecret(element)) return "";
  }
  return String(selection).trim();
}
