/**
 * What runs inside a controlled tab, in the extension's isolated world. Each action checks the
 * element it is about to touch and acts on it in the same task, so the page cannot swap it.
 */
import { isFormField, mainText, selectedText, textIn } from "./extract.ts";
import { redactCodes, type SensitiveKind, sensitiveKind } from "./guard.ts";
import type { PageAction, PageOutcome, SharedPage } from "./protocol.ts";

const TEXT_PAGE_CHARS = 8_000;
const SHARED_TEXT_CHARS = 16_000;
const SELECTION_CHARS = 4_000;
const MAX_ELEMENTS = 200;
const LABEL_CHARS = 80;

const INTERACTIVE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "summary",
  "[contenteditable]:not([contenteditable=false])",
  "[role=button]",
  "[role=link]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=tab]",
  "[role=menuitem]",
  "[role=option]",
  "[role=combobox]",
  "[role=switch]",
  "[role=textbox]",
  "[onclick]",
].join(",");

const refs = new Map<number, WeakRef<Element>>();
const numbers = new WeakMap<Element, number>();
/** Once a password field, always one, even after "show password" retypes it. */
const wasSensitive = new WeakMap<Element, SensitiveKind>();
let lastRef = 0;

const shadowOf = (element: Element): ShadowRoot | null =>
  element.shadowRoot ??
  (element instanceof HTMLElement
    ? (globalThis.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? null)
    : null);

function* walk(root: Document | ShadowRoot): Generator<Element> {
  for (const element of root.querySelectorAll("*")) {
    yield element;
    const shadow = shadowOf(element);
    if (shadow !== null) yield* walk(shadow);
  }
}

const textOf = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

/** A label's own words, without the options or text of a control it wraps. */
const labelText = (label: Element) => {
  const copy = label.cloneNode(true) as Element;
  for (const control of copy.querySelectorAll("select, textarea")) control.remove();
  return textOf(copy);
};

const isField = (element: Element) =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement ||
  element.getAttribute("role") === "textbox" ||
  (element instanceof HTMLElement && element.isContentEditable);

const labelsOf = (element: Element, read = textOf, readLabel = labelText) => {
  const root = element.getRootNode() as Document | ShadowRoot;
  const labelled = (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? read(root.getElementById(id)) : ""));
  const labels =
    "labels" in element ? [...((element as HTMLInputElement).labels ?? [])].map(readLabel) : [];
  return [element.getAttribute("aria-label") ?? "", ...labelled, ...labels].filter(Boolean);
};

const isDigitBox = (element: Element) => {
  if (!(element instanceof HTMLInputElement) || element.maxLength !== 1) return false;
  const row = element.parentElement?.parentElement ?? element.parentElement;
  return (row?.querySelectorAll('input[maxlength="1"]').length ?? 0) >= 4;
};

function sensitive(element: Element): SensitiveKind | null {
  if (!isField(element)) return null;
  const known = wasSensitive.get(element);
  if (known !== undefined) return known;
  const input = element as HTMLInputElement;
  const kind = sensitiveKind({
    type: (element.getAttribute("type") ?? "").toLowerCase(),
    autocomplete: element.getAttribute("autocomplete") ?? "",
    inputMode: element.getAttribute("inputmode") ?? "",
    maxLength: input.maxLength ?? -1,
    hints: [
      element.getAttribute("name") ?? "",
      element.id,
      element.getAttribute("placeholder") ?? "",
      element.getAttribute("title") ?? "",
      element.getAttribute("data-testid") ?? "",
      textOf(element.closest("fieldset")?.querySelector("legend") ?? null),
      ...labelsOf(element),
    ],
    digitBox: isDigitBox(element),
  });
  if (kind !== null) wasSensitive.set(element, kind);
  return kind;
}

const needsUser = (kind: SensitiveKind): PageOutcome => ({
  ok: false,
  reason: "needs_user",
  message: `That is a ${kind} field. Only the user may fill it; ask them to do it in this tab.`,
});

const failed = (message: string): PageOutcome => ({ ok: false, reason: "failed", message });

const done = (extra: { page?: string; nextOffset?: number; note?: string } = {}): PageOutcome => ({
  ok: true,
  result: { url: location.href, title: redactCodes(document.title), ...extra },
});

/** The page's text as an agent may see it, whichever way it asks. */
const visibleText = (hidden: ReadonlyArray<string>) => {
  let text = (document.body?.innerText ?? "").replace(/\n{3,}/g, "\n\n");
  for (const secret of hidden) if (secret.trim()) text = text.replaceAll(secret, "");
  // Redacted whole, so a page or search starting mid-line cannot lose the line that gives it away.
  return redactCodes(text);
};

const editableSecrets = () =>
  [...walk(document)].flatMap((element) =>
    element instanceof HTMLElement && element.isContentEditable && sensitive(element) !== null
      ? [element.innerText]
      : [],
  );

const BANNER_ID = "kotrai-agent-banner";

const extraction = {
  isSecret: (element: Element) => sensitive(element) !== null,
  shadowOf,
  skip: (element: Element) => element.id === BANNER_ID,
};

/** Like `textOf`, without anything a form holds. */
const safeTextOf = (node: Element | null) =>
  node === null ? "" : textIn(node, extraction).replace(/\s+/g, " ");

const insideField = (element: Element) => {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (isFormField(at)) return true;
  }
  return false;
};

const sharedText = () => redactCodes(textIn(document.body ?? document, extraction));

const clipText = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit)}\n(${text.length - limit} more characters)` : text;

/** What goes with a message while this tab is shared. */
function share(): SharedPage {
  // Redacted before it is cut, so no cut can part a code from the line announcing it.
  return {
    url: location.href,
    title: redactCodes(document.title),
    selection: clipText(redactCodes(selectedText(document, extraction)), SELECTION_CHARS),
    text: clipText(redactCodes(mainText(document, extraction)), SHARED_TEXT_CHARS),
  };
}

const isVisible = (element: Element) => {
  if (element instanceof HTMLInputElement && element.type === "file") return true;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true });
};

const refFor = (element: Element) => {
  let ref = numbers.get(element);
  if (ref === undefined) {
    ref = ++lastRef;
    numbers.set(element, ref);
    refs.set(ref, new WeakRef(element));
  }
  return ref;
};

const clip = (value: string) =>
  value.length > LABEL_CHARS ? `${value.slice(0, LABEL_CHARS)}…` : value;

function describe(element: Element, shared: boolean): string {
  const tag = element.tagName.toLowerCase();
  const role = element.getAttribute("role") ?? (tag === "a" ? "link" : tag);
  const kind = sensitive(element);
  const read = shared ? safeTextOf : textOf;
  const label = clip(
    redactCodes(
      labelsOf(element, read, shared ? safeTextOf : labelText)[0] ||
        (isField(element) ? "" : read(element)) ||
        element.getAttribute("title") ||
        "",
    ),
  );
  const parts = [`[${refFor(element)}]`, role];
  if (element instanceof HTMLInputElement) parts.push(element.type);
  const name = label || element.getAttribute("placeholder") || element.getAttribute("name") || "";
  if (name) parts.push(JSON.stringify(clip(name)));
  if (kind !== null) return `${parts.join(" ")} (${kind}: only the user may fill or read it)`;
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox" || element.type === "radio") {
      if (!shared) parts.push(element.checked ? "checked" : "unchecked");
    } else if (element.type === "submit" || element.type === "button") {
      if (!label) parts.push(JSON.stringify(clip(element.value)));
    } else if (element.type !== "file" && element.value) {
      parts.push(shared ? "filled" : `value=${JSON.stringify(clip(redactCodes(element.value)))}`);
    }
  } else if (element instanceof HTMLTextAreaElement && element.value) {
    parts.push(shared ? "filled" : `value=${JSON.stringify(clip(redactCodes(element.value)))}`);
  } else if (element instanceof HTMLSelectElement) {
    const options = [...element.options].slice(0, 30).map((option) => clip(option.label));
    if (!shared) parts.push(`selected=${JSON.stringify(element.selectedOptions[0]?.label ?? "")}`);
    parts.push(`options=${JSON.stringify(options)}`);
  } else if (element instanceof HTMLAnchorElement) {
    parts.push(`-> ${clip(element.href)}`);
  }
  if ((element as HTMLInputElement).disabled) parts.push("disabled");
  return parts.join(" ");
}

/** One page of a read for an agent that can take only so much; every element is on some page. */
const pageOf = (whole: string, offset: number, budget: number) => {
  if (whole.length - offset <= budget) return done({ page: whole.slice(offset) });
  const line = whole.lastIndexOf("\n", offset + budget);
  const next = line > offset ? line + 1 : offset + budget;
  return done({
    page: `${whole.slice(offset, next)}\n(more of this page: browser_read with offset ${next})`,
    nextOffset: next,
  });
};

function read(offset: number, shared: boolean, budget?: number): PageOutcome {
  const elements: Array<string> = [];
  let omitted = 0;
  for (const element of walk(document)) {
    if (!element.matches(INTERACTIVE) || !isVisible(element)) continue;
    // Part of something being written there, such as a link in a draft.
    if (shared && insideField(element)) continue;
    if (elements.length >= MAX_ELEMENTS) omitted += 1;
    else elements.push(describe(element, shared));
  }
  const text = shared ? sharedText() : visibleText(editableSecrets());
  const listed = [
    "ELEMENTS",
    ...elements,
    ...(omitted > 0 ? [`(${omitted} more not listed; scroll or follow a narrower page)`] : []),
    "",
    "TEXT",
  ].join("\n");
  if (budget !== undefined) return pageOf(`${listed}\n${text}`, offset, budget);
  const page = `${listed}\n${text.slice(offset, offset + TEXT_PAGE_CHARS)}`;
  const next = offset + TEXT_PAGE_CHARS;
  return done({ page, ...(next < text.length ? { nextOffset: next } : {}) });
}

const resolve = (ref: number): Element | PageOutcome => {
  const element = refs.get(ref)?.deref();
  return element?.isConnected
    ? element
    : { ok: false, reason: "stale_ref", message: "That element is gone; call browser_read again." };
};

const hasPasswordField = (form: HTMLFormElement) =>
  [...form.elements].some((field) => sensitive(field) === "password");

/** Submitting a sign-in form would use whatever Chrome filled in. */
const signInSubmit: PageOutcome = {
  ok: false,
  reason: "needs_user",
  message: "This submits a form with a password. The user signs in; ask them to do it in this tab.",
};

const center = (element: Element) => {
  element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const box = element.getBoundingClientRect();
  return { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
};

/** A script's submit cannot open a new tab either. */
const stayInTab = (form: HTMLFormElement, button: Element | null) => {
  if (form.target) form.target = "_self";
  if (button?.hasAttribute("formtarget")) button.setAttribute("formtarget", "_self");
};

/** What a person would call the element, without anything a form holds. */
const nameOf = (element: Element) => {
  const name =
    labelsOf(element, safeTextOf, safeTextOf)[0] ||
    (isField(element) ? "" : safeTextOf(element)) ||
    element.getAttribute("title") ||
    element.getAttribute("placeholder") ||
    (element instanceof HTMLInputElement && ["submit", "button"].includes(element.type)
      ? element.value
      : "") ||
    element.getAttribute("name") ||
    "";
  return clip(redactCodes(name.replace(/\s+/g, " ").trim()));
};

/** Names the element in the outcome, whether or not the action went through. */
const about = (ref: number, outcome: () => PageOutcome): PageOutcome => {
  const element = refs.get(ref)?.deref();
  // Named first: acting may remove the element.
  const target = element ? nameOf(element) : "";
  return target ? { ...outcome(), target } : outcome();
};

function click(ref: number): PageOutcome {
  const target = resolve(ref);
  if (!(target instanceof Element)) return target;
  const element = target instanceof HTMLLabelElement ? (target.control ?? target) : target;
  const kind = sensitive(element);
  if (kind !== null) return needsUser(kind);
  if (element instanceof HTMLInputElement && element.type === "file") {
    return failed("Use browser_upload for file inputs.");
  }
  if (element.closest("a[download]") !== null) {
    return {
      ok: false,
      reason: "needs_user",
      message: "That downloads a file. Ask the user to download it themselves if they want it.",
    };
  }
  const button = element.closest("button, input");
  const submits =
    (button instanceof HTMLButtonElement && button.type === "submit") ||
    (button instanceof HTMLInputElement && ["submit", "image"].includes(button.type));
  const form = (button as HTMLButtonElement | null)?.form;
  if (submits && form && hasPasswordField(form)) return signInSubmit;
  if ((element as HTMLButtonElement).disabled) return failed("That element is disabled.");
  if (submits && form) stayInTab(form, button);
  // A script's click cannot open a new tab, so follow the link in this one.
  const link = element.closest("a[target]");
  if (link instanceof HTMLAnchorElement) link.target = "_self";
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, ...center(element) };
  element.dispatchEvent(new PointerEvent("pointerdown", init));
  element.dispatchEvent(new MouseEvent("mousedown", init));
  if (element instanceof HTMLElement) element.focus({ preventScroll: true });
  element.dispatchEvent(new PointerEvent("pointerup", init));
  element.dispatchEvent(new MouseEvent("mouseup", init));
  if (element instanceof HTMLElement) element.click();
  else element.dispatchEvent(new MouseEvent("click", init));
  return done();
}

const TYPABLE = new Set([
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "search",
  "tel",
  "text",
  "time",
  "url",
  "week",
]);

const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const prototype = element instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(prototype.prototype, "value")!.set!.call(element, value);
};

const announce = (element: Element) => {
  element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
};

function type(ref: number, text: string, submit: boolean): PageOutcome {
  const element = resolve(ref);
  if (!(element instanceof Element)) return element;
  const before = sensitive(element);
  if (before !== null) return needsUser(before);
  const input =
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && TYPABLE.has(element.type))
      ? element
      : null;
  const editable = element instanceof HTMLElement && element.isContentEditable ? element : null;
  if (input === null && editable === null) return failed("That element does not take text.");
  if (input?.disabled || input?.readOnly) return failed("That field cannot be edited.");
  center(element);
  (element as HTMLElement).focus({ preventScroll: true });
  // A focus handler can retype the field.
  const after = sensitive(element);
  if (after !== null || (element as HTMLInputElement).type === "password") {
    return needsUser(after ?? "password");
  }
  if (input !== null) {
    setNativeValue(input, text);
    announce(input);
  } else if (editable !== null) {
    editable.textContent = text;
    announce(editable);
  }
  if (!submit) return done();
  const form = input?.form;
  if (form) {
    if (hasPasswordField(form)) return signInSubmit;
    stayInTab(form, null);
    form.requestSubmit();
  } else {
    const key = { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true };
    element.dispatchEvent(new KeyboardEvent("keydown", key));
    element.dispatchEvent(new KeyboardEvent("keyup", key));
  }
  return done();
}

function select(ref: number, value: string): PageOutcome {
  const element = resolve(ref);
  if (!(element instanceof Element)) return element;
  const kind = sensitive(element);
  if (kind !== null) return needsUser(kind);
  if (!(element instanceof HTMLSelectElement)) {
    return failed("That is not a dropdown; use browser_click on it and then on the option.");
  }
  const option = [...element.options].find(
    (candidate) => candidate.value === value || candidate.label.trim() === value.trim(),
  );
  if (option === undefined) return failed("No option has that value or label.");
  element.value = option.value;
  announce(element);
  return done();
}

function scroll(ref: number | undefined, direction: "up" | "down"): PageOutcome {
  if (ref === undefined) {
    window.scrollBy({ top: (direction === "up" ? -1 : 1) * innerHeight * 0.85 });
    return done();
  }
  const element = resolve(ref);
  if (!(element instanceof Element)) return element;
  center(element);
  return done();
}

function upload(
  ref: number,
  file: { name: string; mimeType: string; base64: string },
): PageOutcome {
  const element = resolve(ref);
  if (!(element instanceof Element)) return element;
  const target = element instanceof HTMLLabelElement ? element.control : element;
  if (!(target instanceof HTMLInputElement) || target.type !== "file") {
    return failed("That is not a file input.");
  }
  const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], file.name, { type: file.mimeType }));
  target.files = transfer.files;
  announce(target);
  return done();
}

/** True while this frame shows something typed into a field only the user may read. */
function holdsSecret(): boolean {
  for (const element of walk(document)) {
    if (sensitive(element) === null) continue;
    const value = (element as HTMLInputElement).value ?? element.textContent ?? "";
    if (value !== "") return true;
  }
  return false;
}

const BANNER_TEXT = {
  controlling: "kotrai agent is controlling this tab",
  using: "kotrai agent is using this tab",
  waiting: "kotrai agent is waiting for you in this tab",
};

function banner(state: keyof typeof BANNER_TEXT | "off", title: string): void {
  document.getElementById(BANNER_ID)?.remove();
  if (state === "off") return;
  const host = document.createElement("div");
  host.id = BANNER_ID;
  const shadow = host.attachShadow({ mode: "closed" });
  const bar = document.createElement("div");
  bar.textContent = `${BANNER_TEXT[state]} (${title})`;
  bar.style.cssText =
    "position:fixed;left:50%;bottom:8px;transform:translateX(-50%);z-index:2147483647;" +
    "pointer-events:none;padding:6px 14px;border-radius:999px;font:600 12px system-ui,sans-serif;" +
    `color:#fff;background:${state === "waiting" ? "#b45309" : "#4f46e5"};box-shadow:0 2px 8px #0006`;
  shadow.append(bar);
  document.documentElement.append(host);
}

export function runPageAction(action: PageAction): PageOutcome | SharedPage | boolean | void {
  switch (action.type) {
    case "read":
      return read(action.offset, action.shared === true, action.budget);
    case "share":
      return share();
    case "click":
      return about(action.ref, () => click(action.ref));
    case "type":
      return about(action.ref, () => type(action.ref, action.text, action.submit));
    case "select":
      return about(action.ref, () => select(action.ref, action.value));
    case "scroll":
      return scroll(action.ref, action.direction);
    case "upload":
      return about(action.ref, () => upload(action.ref, action.file));
    case "hasText":
      return (action.shared ? sharedText() : visibleText(editableSecrets()))
        .toLowerCase()
        .includes(action.text.toLowerCase());
    case "holdsSecret":
      return holdsSecret();
    case "banner":
      return banner(action.state, action.title);
  }
}
