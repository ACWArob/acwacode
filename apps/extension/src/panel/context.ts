import type { AttachmentCreateUploadUrlInput } from "@t3tools/contracts";
import { attachedContextBlock } from "@t3tools/shared/sharedPage";

export interface ContextChip {
  readonly id: string;
  readonly label: string;
  readonly text?: string;
  readonly file?: AttachmentCreateUploadUrlInput & { readonly dataUrl: string };
}

export const shareCurrent = (automatic: boolean, override: boolean | undefined) =>
  override ?? automatic;

const labelId = () => crypto.randomUUID();

export function contextText(chips: ReadonlyArray<ContextChip>) {
  return chips
    .flatMap(({ label, text }) =>
      text === undefined
        ? []
        : [
            attachedContextBlock(
              `${label.replace(/\s+/g, " ")}\n${text.replace(/^/gm, "> ")}`,
              labelId(),
            ),
          ],
    )
    .join("\n\n");
}

export function pdfUrl(url: string, mimeType?: string) {
  try {
    const parsed = new URL(url);
    const source =
      parsed.protocol === "chrome-extension:" &&
      parsed.hostname === "mhjfbmdgcfjbbpaeojofohoefgiehjai"
        ? (parsed.searchParams.get("file") ?? parsed.searchParams.get("src"))
        : mimeType === "application/pdf" || /\.pdf$/i.test(parsed.pathname)
          ? parsed.href
          : null;
    return source && /^(https?|file):/i.test(source) ? source : null;
  } catch {
    return null;
  }
}
