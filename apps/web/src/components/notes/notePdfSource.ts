import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { PDFDocumentProxy } from "pdfjs-dist";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { noteSheetSavePdf } from "../../state/noteSheets";
import { environmentSession } from "../../state/session";
import { readBoundedDocument } from "../files/readBoundedDocument";
import {
  fnv1aHex,
  NOTE_PDF_MAX_BYTES,
  notePdfFileName,
  SmallLru,
  widthBucket,
} from "./notePdfSource.logic";
import { saveNoteSheetPdfToProject } from "./useNoteSheetSync";

export type NotePdfImportResult =
  | {
      readonly ok: true;
      readonly path: string;
      readonly pageCount: number;
      readonly pageSizes: Array<{ width: number; height: number }>;
    }
  | { readonly ok: false; readonly message: string };

const destroyPdf = (document: PDFDocumentProxy) => void document.loadingTask.destroy();

const QUIET = { reportFailure: false, reportDefect: false } as const;
const RETRY_AFTER_MS = 30_000;

// pdf.js stays out of the notes bundle until a PDF background is first drawn.
const loadPdfModule = () => import("../files/pdfDocument");

let context: ScopedThreadRef | null = null;
const failedAt = new Map<string, number>();

const documents = new SmallLru<string, Promise<PDFDocumentProxy | null>>(2, (pending) => {
  void pending.then((document) => document && destroyPdf(document));
});
const bitmaps = new SmallLru<string, ImageBitmap>(12, (bitmap) => bitmap.close());
const rendering = new Map<string, Promise<ImageBitmap | null>>();
// One page renders at a time, so opening a long deck does not queue every page in the worker at once.
let renderQueue: Promise<unknown> = Promise.resolve();

const scopeKey = (threadRef: ScopedThreadRef) =>
  `${threadRef.environmentId}\u0000${threadRef.threadId}`;

/**
 * Names the thread whose project PDF background paths are relative to. Call it with the panel's
 * thread on mount and with null on unmount; changing threads drops the cached documents and bitmaps.
 */
export function setNotePdfContext(threadRef: ScopedThreadRef | null): void {
  if (
    context?.environmentId === threadRef?.environmentId &&
    context?.threadId === threadRef?.threadId
  )
    return;
  context = threadRef;
  rendering.clear();
  bitmaps.clear();
  documents.clear();
  failedAt.clear();
}

async function fetchWorkspacePdf(threadRef: ScopedThreadRef, path: string): Promise<ArrayBuffer> {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId: threadRef.environmentId,
      input: { resource: { _tag: "workspace-file", threadId: threadRef.threadId, path } },
    }),
    // Signed URLs expire, so each document load gets a fresh one.
    { ...QUIET, refresh: true },
  );
  if (minted._tag === "Failure") throw new Error("PDF unavailable.");
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(threadRef.environmentId),
  );
  const url =
    connection._tag === "Some"
      ? resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl)
      : null;
  if (url === null) throw new Error("PDF unavailable.");
  return readBoundedDocument(url, new AbortController().signal, NOTE_PDF_MAX_BYTES);
}

function loadDocument(threadRef: ScopedThreadRef, path: string): Promise<PDFDocumentProxy | null> {
  const key = `${scopeKey(threadRef)}\u0000${path}`;
  const cached = documents.get(key);
  if (cached) return cached;
  const failed = failedAt.get(key);
  if (failed !== undefined && Date.now() - failed < RETRY_AFTER_MS) return Promise.resolve(null);
  let pending: Promise<PDFDocumentProxy | null> | undefined;
  pending = (async () => {
    try {
      const [bytes, { openPdf }] = await Promise.all([
        fetchWorkspacePdf(threadRef, path),
        loadPdfModule(),
      ]);
      return await openPdf(bytes).promise;
    } catch {
      failedAt.set(key, Date.now());
      if (documents.get(key) === pending) documents.delete(key);
      return null;
    }
  })();
  documents.set(key, pending);
  return pending;
}

/**
 * The PDF page as a bitmap about `widthPx` wide (rounded up to a 200px bucket, long side at most
 * 2400px), or null when it cannot be loaded. The bitmap is shared and closed when it leaves the
 * cache: draw it right away, do not close or keep it, and ask again on the next redraw.
 */
export function getNotePageBackground(
  background: { readonly kind: "pdf"; readonly path: string; readonly page: number },
  widthPx: number,
): Promise<ImageBitmap | null> {
  const threadRef = context;
  if (threadRef === null || background.kind !== "pdf" || !(background.page >= 1))
    return Promise.resolve(null);
  const width = widthBucket(widthPx);
  const key = `${scopeKey(threadRef)}\u0000${background.path}|${background.page}|${width}`;
  const cached = bitmaps.get(key);
  if (cached) return Promise.resolve(cached);
  const inFlight = rendering.get(key);
  if (inFlight) return inFlight;
  let pending: Promise<ImageBitmap | null> | undefined;
  pending = (async (): Promise<ImageBitmap | null> => {
    try {
      const bitmap = await renderBitmap(threadRef, background, width);
      if (bitmap === null) return null;
      if (rendering.get(key) !== pending) {
        bitmap.close();
        return null;
      }
      bitmaps.set(key, bitmap);
      return bitmap;
    } finally {
      if (rendering.get(key) === pending) rendering.delete(key);
    }
  })();
  rendering.set(key, pending);
  return pending;
}

/**
 * A small one-off render of the PDF page for a thumbnail, kept out of the shared cache so the
 * page strip never evicts the open page's bitmap. The caller owns the bitmap and closes it.
 */
export function renderNotePageThumbnailBackground(
  background: { readonly kind: "pdf"; readonly path: string; readonly page: number },
  widthPx: number,
): Promise<ImageBitmap | null> {
  const threadRef = context;
  if (threadRef === null || background.kind !== "pdf" || !(background.page >= 1))
    return Promise.resolve(null);
  return renderBitmap(threadRef, background, widthBucket(widthPx));
}

async function renderBitmap(
  threadRef: ScopedThreadRef,
  background: { readonly path: string; readonly page: number },
  width: number,
): Promise<ImageBitmap | null> {
  try {
    const document = await loadDocument(threadRef, background.path);
    if (document === null || background.page > document.numPages) return null;
    const { renderPdfPageToCanvas } = await loadPdfModule();
    const render = renderQueue.then(() => renderPdfPageToCanvas(document, background.page, width));
    renderQueue = render.catch(() => undefined);
    const canvas = await render;
    try {
      return await createImageBitmap(canvas);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return null;
  }
}

async function pageSizes(document: PDFDocumentProxy) {
  const sizes: Array<{ width: number; height: number }> = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { width, height } = page.getViewport({ scale: 1 });
    sizes.push({ width, height });
    page.cleanup();
  }
  return sizes;
}

/**
 * Saves a picked PDF to the project's `notes/` folder and opens it, so its pages can become
 * sheet backgrounds right away. Never throws.
 */
export async function importPdfForNotes(input: {
  readonly threadRef: ScopedThreadRef;
  readonly file: File;
}): Promise<NotePdfImportResult> {
  const { threadRef, file } = input;
  if (!appAtomRegistry.get(noteSheetSavePdf.permissionAtom(threadRef.environmentId)))
    return { ok: false, message: "You don't have permission to add files to this project." };
  if (file.size > NOTE_PDF_MAX_BYTES)
    return { ok: false, message: "This PDF is larger than 40 MB." };
  let document: PDFDocumentProxy | null = null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { openPdf } = await loadPdfModule();
    try {
      // pdf.js may detach the buffer it is given, and the upload still needs these bytes.
      document = await openPdf(bytes.slice().buffer).promise;
    } catch {
      return { ok: false, message: "This file isn't a readable PDF." };
    }
    const sizes = await pageSizes(document);
    const saved = await saveNoteSheetPdfToProject({
      threadRef,
      fileName: notePdfFileName(file.name, fnv1aHex(bytes)),
      bytes,
    });
    if (!saved.saved) {
      destroyPdf(document);
      return { ok: false, message: saved.message };
    }
    const opened = document;
    document = null;
    if (
      context?.environmentId === threadRef.environmentId &&
      context.threadId === threadRef.threadId
    ) {
      const key = `${scopeKey(threadRef)}\u0000${saved.path}`;
      failedAt.delete(key);
      documents.set(key, Promise.resolve(opened));
    } else {
      destroyPdf(opened);
    }
    return { ok: true, path: saved.path, pageCount: sizes.length, pageSizes: sizes };
  } catch {
    if (document !== null) destroyPdf(document);
    return { ok: false, message: "Couldn't add the PDF." };
  }
}
