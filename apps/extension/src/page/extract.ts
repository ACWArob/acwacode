/**
 * A page's readable text, for the tab the user shares. Nothing typed or chosen in a form is part
 * of it: controls and fields are skipped whole, whatever they hold.
 */

const NEVER = new Set(
  "SCRIPT STYLE NOSCRIPT TEMPLATE SVG CANVAS IFRAME OBJECT EMBED VIDEO AUDIO INPUT TEXTAREA SELECT OPTION OPTGROUP DATALIST OUTPUT".split(
    " ",
  ),
);

const FIELD_ROLES = new Set([
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "spinbutton",
  "slider",
]);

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

const isEditable = (element: Element) => {
  const editable = element.getAttribute("contenteditable");
  return editable !== null && editable !== "false";
};

/**
 * A place the user puts values. An editable region outside any form with no field role is a
 * document being edited, and reads as text.
 */
export const isFormField = (element: Element) =>
  NEVER.has(element.tagName.toUpperCase()) ||
  FIELD_ROLES.has(element.getAttribute("role") ?? "") ||
  (isEditable(element) && element.closest("form") !== null);

export interface TextOptions {
  /** Fields only the user may read, however they are built. */
  readonly isSecret: (element: Element) => boolean;
  readonly shadowOf: (element: Element) => ShadowRoot | null;
  readonly skip?: (element: Element) => boolean;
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
    if (isFormField(element) || options.isSecret(element) || options.skip?.(element)) return;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if (style?.display === "none" || element.hasAttribute("hidden")) return;
    // A child may be visible inside a hidden parent, so only this element's own words go.
    const visible = style?.visibility !== "hidden";
    const tag = element.tagName.toUpperCase();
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

/** The selected text, unless the selection reaches into anything the page text leaves out. */
export function selectedText(document: Document, options: Pick<TextOptions, "isSecret">): string {
  const selection = document.defaultView?.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
  const active = document.activeElement;
  if (active !== null && isFormField(active)) return "";
  const range = selection.getRangeAt(0);
  const from = range.commonAncestorContainer;
  const scope = from.nodeType === 1 ? (from as Element) : from.parentElement;
  if (scope === null) return "";
  for (let element: Element | null = scope; element; element = element.parentElement) {
    if (isFormField(element) || options.isSecret(element)) return "";
  }
  for (const element of scope.querySelectorAll("*")) {
    if (!range.intersectsNode(element)) continue;
    if (isFormField(element) || options.isSecret(element)) return "";
  }
  return String(selection).trim();
}
