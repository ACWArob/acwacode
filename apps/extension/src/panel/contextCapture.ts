import { PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES } from "@t3tools/contracts";
import { tellWorker } from "../messages.ts";
import { pdfUrl, type ContextChip } from "./context.ts";

const MAX_PDF_BYTES = 32 * 1024 * 1024;
const pdfTooLarge = () => new Error("Choose a PDF smaller than 32 MiB.");

export async function localPdf(file: File) {
  if (file.size > MAX_PDF_BYTES) throw pdfTooLarge();
  return readPdf(new Uint8Array(await file.arrayBuffer()), file.name);
}

export async function readPdf(bytes: Uint8Array, name: string, range = "") {
  const { pdfContext } = await import("./pdfContext.ts");
  return pdfContext(bytes, name, range);
}

export async function tabPdfSource(tab: chrome.tabs.Tab | undefined) {
  const url = tab?.url ?? "";
  const source = pdfUrl(url);
  if (source || tab?.id === undefined || !/^https?:/i.test(url)) return source;
  try {
    const [top] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.contentType,
    });
    return pdfUrl(url, top?.result);
  } catch {
    return null;
  }
}

export async function readTabPdf(source: string, title: string, range: string) {
  const response = await fetch(source, { credentials: "include" });
  if (!response.ok) throw new Error("Chrome could not open this PDF.");
  if (Number(response.headers.get("content-length")) > MAX_PDF_BYTES) {
    await response.body?.cancel();
    throw pdfTooLarge();
  }
  const stream = response.body?.getReader();
  if (!stream) throw new Error("This PDF has no data.");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_PDF_BYTES) {
        await stream.cancel();
        throw pdfTooLarge();
      }
      chunks.push(chunk.value);
    }
  } finally {
    stream.releaseLock();
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return readPdf(bytes, title, range);
}

export async function readTab(tabId: number, url: string, windowId: number, selection: boolean) {
  const text = await tellWorker({ type: "captureTab", tabId, url, windowId, selection });
  if (!text)
    throw new Error(
      selection ? "Select text on the page first." : "This tab has no readable text.",
    );
  return text;
}

export async function fileChip(label: string, blob: Blob): Promise<ContextChip> {
  if (blob.size === 0) throw new Error("This file is empty.");
  if (blob.size > 4 * 1024 * 1024) throw new Error("Choose a file smaller than 4 MiB.");
  const mimeType = blob.type || "application/octet-stream";
  const imageMimeType = PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.find(
    (type) => type === mimeType,
  );

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return {
    id: crypto.randomUUID(),
    label,
    file: {
      ...(imageMimeType ? { type: "image", mimeType: imageMimeType } : { type: "file", mimeType }),
      name: label.slice(0, 255),
      sizeBytes: blob.size,
      dataUrl,
    },
  };
}
