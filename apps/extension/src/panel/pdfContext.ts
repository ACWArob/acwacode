import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function pdfContext(
  bytes: Uint8Array,
  fallbackTitle: string,
  range: string,
  limit = 24_000,
) {
  const task = getDocument({ data: bytes, useWasm: false });
  try {
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata();
    const title = (info as { Title?: string }).Title?.trim() || fallbackTitle;
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(range.trim());
    const start = range ? Number(match?.[1]) : 1;
    const end = range ? Number(match?.[2] ?? match?.[1]) : pdf.numPages;
    if (!(start >= 1 && end >= start && end <= pdf.numPages)) {
      throw new Error(`Enter a page or range within 1–${pdf.numPages}.`);
    }
    const pages: string[] = [];
    let remaining = limit;
    let partial = false;
    for (let number = start; number <= end && remaining > 0; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items
        .flatMap((item) => ("str" in item ? [item.str] : []))
        .join(" ")
        .trim();
      const block = `Page ${number}\n${text}`;
      partial = block.length > remaining;
      pages.push(block.slice(0, remaining));
      remaining -= block.length;
    }
    if (!pages.some((page) => /\n\S/.test(page)))
      throw new Error("This PDF range has no extractable text.");
    const last = start + pages.length - 1;
    return {
      title,
      text: `${title} · ${pdf.numPages} pages total\nIncluded pages ${start}–${last}${partial ? " (last page partially included)" : ""}${last < end || partial ? " · trimmed to fit" : ""}\n\n${pages.join("\n\n")}`,
    };
  } finally {
    await task.destroy();
  }
}
