import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { noteSheetGetAgentPages } from "../../state/noteSheets";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { type NotePage, type NoteSheet, parseSheet } from "./NoteSheet.logic";
import type { AgentPagesViewRequest } from "./noteSheetAgentPages";

interface RenderedPage {
  readonly page: NotePage;
  readonly url: string;
}

/**
 * Pages an agent made for this thread, kept apart from the handwritten sheet. Only "Add to my
 * sheet", the user's own action, copies one onto it.
 */
export function NoteAgentPagesDialog(props: {
  readonly threadRef: ScopedThreadRef;
  /** Where to open, or null when closed; each new request reloads the pages. */
  readonly request: AgentPagesViewRequest | null;
  readonly onClose: () => void;
  readonly renderPage: (page: NotePage, paper: NoteSheet["paper"]) => Promise<Blob>;
  readonly onAddToSheet: (page: NotePage) => void;
}) {
  const { request } = props;
  const open = request !== null;
  const { environmentId, threadId } = props.threadRef;
  const [pages, setPages] = useState<ReadonlyArray<RenderedPage> | null>(null);
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const listRef = useRef<HTMLOListElement>(null);
  const { renderPage } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads and renders the server's agent pages for each open request, and frees the image URLs after
  useEffect(() => {
    if (request === null) return;
    let cancelled = false;
    const urls: string[] = [];
    void (async () => {
      const result = await runAtomCommand(appAtomRegistry, noteSheetGetAgentPages, {
        environmentId,
        input: { threadId },
      });
      const sheet = result._tag === "Success" ? parseSheet(result.value.document) : null;
      const rendered: RenderedPage[] = [];
      for (const page of sheet?.pages ?? []) {
        const url = URL.createObjectURL(await renderPage(page, sheet!.paper));
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        urls.push(url);
        rendered.push({ page, url });
      }
      if (cancelled) return;
      setFailed(result._tag !== "Success");
      setPages(rendered);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [request, environmentId, threadId, renderPage]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the rendered list to the requested page once it is in the DOM
  useEffect(() => {
    if (pages === null || request === null) return;
    listRef.current?.children[request.pageIndex]?.scrollIntoView({ block: "start" });
  }, [pages, request]);

  const close = () => {
    setPages(null);
    setFailed(false);
    setAdded(new Set());
    props.onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Agent pages</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {failed ? (
            <p className="text-sm text-muted-foreground">Could not load the agent pages.</p>
          ) : pages === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : pages.length === 0 ? (
            <p className="text-sm text-muted-foreground">No agent pages in this chat yet.</p>
          ) : (
            <ol ref={listRef} className="space-y-4" aria-label="Agent pages">
              {pages.map((entry, index) => (
                <li key={entry.url} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-sm font-medium">
                      {entry.page.title ?? `Page ${index + 1}`}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={added.has(index)}
                      onClick={() => {
                        props.onAddToSheet(entry.page);
                        setAdded((current) => new Set(current).add(index));
                      }}
                    >
                      {added.has(index) ? "Added" : "Add to my sheet"}
                    </Button>
                  </div>
                  <img
                    src={entry.url}
                    alt={entry.page.title ?? `Agent page ${index + 1}`}
                    className="w-full rounded-md border"
                  />
                </li>
              ))}
            </ol>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
