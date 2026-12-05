/**
 * Which fields only the user may fill or read. These rules are the guardrail: they run in the
 * page, whatever an agent or a server asks for.
 */

export interface FieldDescriptor {
  readonly type: string;
  readonly autocomplete: string;
  readonly inputMode: string;
  /** -1 when unlimited. */
  readonly maxLength: number;
  /** Everything that names the field: name, id, placeholder, labels, ARIA text. */
  readonly hints: ReadonlyArray<string>;
  /** One of a row of single-digit boxes. */
  readonly digitBox: boolean;
}

export type SensitiveKind = "password" | "verification code" | "card number";

const AUTOCOMPLETE: Record<string, SensitiveKind> = {
  "current-password": "password",
  "new-password": "password",
  "one-time-code": "verification code",
  "cc-number": "card number",
  "cc-csc": "card number",
};

const PASSWORD = /\b(pass ?word|passwd|pwd|pass ?code|pass ?phrase)|(password|passwd|pwd)\b/;

const CODE = new RegExp(
  [
    String.raw`\b(otp|totp|2 ?fa|mfa)|(otp|totp|2fa|mfa)\b`,
    String.raw`\b(two|2) ?(factor|step)\b`,
    String.raw`\b(verification|verify|security|authentication|authenticator|auth|one ?time|sms|confirmation|recovery|backup|login|log in|sign ?in) ?(code|pin|token|number)`,
    String.raw`\b(\d|six|four) ?digit (code|pin)\b`,
    String.raw`\bpin ?(code|number)\b|^pin$`,
    String.raw`\b(cvv|cvc)\b`,
  ].join("|"),
);

const words = (hint: string) =>
  hint
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Only the number itself, not a field that is merely about a card. */
const CARD = /(card ?(number|num|no)|\bcc ?(number|num|no))\b/;

/** Codes that are not secrets, so a short "code" field with one of these names is fillable. */
const PUBLIC_CODE =
  /\b(zip|post|postal|area|country|dial|promo|coupon|discount|gift|voucher|referral|invite|product|color|colour|source|bar)\b/;
const SENT_CODE =
  /\bcode\b.*\b(sent|texted|emailed|received)\b|\b(enter|type) (your |the )?(pin|code)$/;

export function sensitiveKind(field: FieldDescriptor): SensitiveKind | null {
  if (field.type === "password") return "password";
  for (const token of field.autocomplete.toLowerCase().split(/\s+/)) {
    const kind = AUTOCOMPLETE[token];
    if (kind !== undefined) return kind;
  }
  const numeric = field.inputMode === "numeric" || field.type === "number" || field.type === "tel";
  if (field.digitBox && numeric) return "verification code";
  const short = field.maxLength >= 3 && field.maxLength <= 8;
  const hints = field.hints.map(words);
  const publicCode = hints.some((hint) => PUBLIC_CODE.test(hint));
  for (const hint of hints) {
    if (PASSWORD.test(hint)) return "password";
    if (CARD.test(hint)) return "card number";
    if (CODE.test(hint)) return "verification code";
    if (publicCode) continue;
    if (SENT_CODE.test(hint)) return "verification code";
    // A bare "code" or "pin" is a secret when the field is shaped like one.
    if (/\b(code|pin)\b/.test(hint) && (numeric || short)) return "verification code";
  }
  return null;
}

const CODE_CONTEXT =
  /verification|one[- ]time|security code|passcode|\botp\b|\b2fa\b|(login|sign[- ]in|confirmation|your) code/i;

/** Codes written out on a page, as in an email, are not for the agent either. */
export function redactCodes(text: string): string {
  let reach = 0;
  return text
    .split("\n")
    .map((line) => {
      if (CODE_CONTEXT.test(line)) reach = 3;
      if (reach <= 0) return line;
      reach -= 1;
      return line.replace(
        /(?<![\w./]|\/\/[^\s/]{0,200}:)\d(?:[ -]?\d){3,7}(?![\w.]\d|\w)/g,
        "[code hidden]",
      );
    })
    .join("\n");
}
