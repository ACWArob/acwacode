import { expect, it, vi } from "vite-plus/test";
import { contextText, pdfUrl } from "./context.ts";
import { readPdf, readTabPdf } from "./contextCapture.ts";
import { pdfContext } from "./pdfContext.ts";

vi.mock(import("pdfjs-dist/build/pdf.worker.min.mjs?url"), () => ({
  default: "pdfjs-dist/build/pdf.worker.min.mjs",
}));

function samplePdf() {
  const stream = (word: string) => {
    const text = `BT /F1 12 Tf 10 100 Td (${word}) Tj ET`;
    return `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  };
  const page = (contents: number) =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 9 0 R >> >> /Contents ${contents} 0 R >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>",
    page(6),
    page(7),
    page(8),
    stream("First page"),
    stream("Second page"),
    stream("Third page"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Title (Sample document) >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = pdf.length;
  pdf += `xref\n0 11\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Root 1 0 R /Info 10 0 R /Size 11 >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

it("extracts local PDF text and metadata and omits removed chips", async () => {
  const attachment = await readPdf(samplePdf(), "fallback.pdf");
  expect(attachment.title).toBe("Sample document");
  expect(attachment.text).toContain("3 pages total");
  expect(attachment.text).toContain("Third page");
  expect(contextText([{ id: "pdf", label: attachment.title, text: attachment.text }])).toContain(
    "Third page",
  );
  expect(contextText([])).not.toContain("Third page");
});

it("reads the PDF viewer source and includes only the selected pages", async () => {
  const source = "https://example.test/read?id=42";
  const viewer = `chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=${encodeURIComponent(source)}`;
  expect(pdfUrl(viewer)).toBe(source);
  expect(pdfUrl(source, "application/pdf")).toBe(source);
  expect(pdfUrl("https://example.test/test.PDF#page=3")).toContain("test.PDF");
  const fetchPdf = vi.fn(async () => new Response(samplePdf()));
  vi.stubGlobal("fetch", fetchPdf);
  try {
    const { text } = await readTabPdf(pdfUrl(viewer)!, "fallback.pdf", "2-3");
    expect(fetchPdf).toHaveBeenCalledWith(source, { credentials: "include" });
    expect(text).toContain("Included pages 2–3");
    expect(text).toContain("Second page");
    expect(text).not.toContain("First page");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reports the pages actually included when trimming", async () => {
  const { text } = await pdfContext(samplePdf(), "fallback.pdf", "2-3", 18);
  expect(text).toContain("Included pages 2–2");
  expect(text).toContain("trimmed to fit");
  expect(text).not.toContain("Third page");
  await expect(pdfContext(samplePdf(), "fallback.pdf", "2-4")).rejects.toThrow("within 1–3");
});
