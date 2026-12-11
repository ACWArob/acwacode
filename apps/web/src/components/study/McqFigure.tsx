import { ExpandIcon } from "lucide-react";
import { useState } from "react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import type { VisualizationSpec } from "vega-embed";

import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTitle, DialogTrigger } from "../ui/dialog";
import { ChatMarkdownAssetImage } from "../chat/ChatMarkdownMedia";
import type { McqFigure } from "./mcq.logic";

export interface McqFigureWorkspace {
  readonly thread: ScopedThreadRef;
  readonly cwd: string | undefined;
}

const loadVegaEmbed = () => import("vega-embed");

const disableChartNetwork = async (): Promise<never> => {
  throw new Error("MCQ charts require inline data.");
};

function VegaFigure({
  figure,
  expanded,
}: {
  readonly figure: Extract<McqFigure, { type: "vega-lite" }>;
  readonly expanded: boolean;
}) {
  const [failedSpec, setFailedSpec] = useState<VisualizationSpec | null>(null);
  const spec = figure.spec as VisualizationSpec;
  const mountChart = (element: HTMLDivElement | null) => {
    if (!element) return;
    let disposed = false;
    const chart = document.createElement("div");
    element.append(chart);
    const result = loadVegaEmbed().then(({ default: embed }) => {
      if (disposed) return;
      const { usermeta: _usermeta, $schema: _schema, ...inlineSpec } = spec;
      return embed(chart, inlineSpec as VisualizationSpec, {
        mode: "vega-lite",
        renderer: "canvas",
        actions: false,
        ast: true,
        tooltip: false,
        loader: {
          load: disableChartNetwork,
          sanitize: disableChartNetwork,
          file: disableChartNetwork,
          http: disableChartNetwork,
        },
      });
    });
    void result.catch(() => {
      if (!disposed) setFailedSpec(spec);
    });
    return () => {
      disposed = true;
      chart.remove();
      void result.then(
        (view) => view?.finalize(),
        () => undefined,
      );
    };
  };

  return failedSpec === spec ? (
    <p>Chart unavailable</p>
  ) : (
    <div
      role="img"
      aria-label={figure.alt ?? "Chart"}
      ref={mountChart}
      className={expanded ? "[&_canvas]:h-auto! [&_canvas]:min-w-[min(85vw,65dvh)]" : undefined}
    />
  );
}

function FigureContent({
  figure,
  workspace,
  expanded = false,
}: {
  readonly figure: McqFigure;
  readonly workspace: McqFigureWorkspace | undefined;
  readonly expanded?: boolean;
}) {
  switch (figure.type) {
    case "image": {
      const alt = figure.alt ?? "Question figure";
      const src = figure.src.trim();
      if (/^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)(?:;[^,]*)?,/i.test(src)) {
        return (
          <img
            src={src}
            alt={alt}
            className={expanded ? "w-full object-contain" : "max-h-80 max-w-full object-contain"}
          />
        );
      }
      const source = classifyMarkdownImageSource(src, workspace?.cwd);
      if (workspace && source._tag === "WorkspaceFile") {
        return (
          <ChatMarkdownAssetImage
            environmentId={workspace.thread.environmentId}
            resource={{
              _tag: "media-file",
              threadId: workspace.thread.threadId,
              path: source.path,
              hostOnly: true,
            }}
            workspaceRoot={workspace.cwd}
            alt={alt}
            framed={false}
            style={
              expanded ? { width: "100%", maxHeight: "none", objectFit: "contain" } : undefined
            }
            maxHeightRem={20}
          />
        );
      }
      return (
        <p role="img" aria-label={alt}>
          Image unavailable
        </p>
      );
    }
    case "vega-lite":
      return <VegaFigure figure={figure} expanded={expanded} />;
    case "table":
      return (
        <table aria-label={figure.alt ?? "Question data"} className="border-collapse text-left">
          <tbody>
            {figure.rows.map((row, rowIndex) => (
              // oxlint-disable-next-line react/no-array-index-key -- figure rows have fixed positions
              <tr key={rowIndex}>
                {row.map((cell, columnIndex) => (
                  // oxlint-disable-next-line react/no-array-index-key -- cells have fixed positions
                  <td key={columnIndex} className="whitespace-pre-wrap border px-3 py-1">
                    {cell === null ? "" : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "code":
      return (
        <pre aria-label={figure.alt ?? "Question code"} className="whitespace-pre p-3">
          {figure.text}
        </pre>
      );
  }
}

export function McqFigureView({
  figure,
  workspace,
}: {
  readonly figure: McqFigure;
  readonly workspace: McqFigureWorkspace | undefined;
}) {
  return (
    <Dialog>
      <div className="relative min-w-0 rounded-lg border bg-background">
        <div className="pointer-events-none max-h-80 overflow-hidden">
          <FigureContent figure={figure} workspace={workspace} />
        </div>
        <DialogTrigger
          aria-label="Expand figure"
          onMouseDown={(event) => event.preventDefault()}
          render={
            <button
              type="button"
              className="absolute inset-0 flex w-full cursor-zoom-in touch-manipulation items-start justify-end rounded-lg p-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          <span className="rounded-md border bg-background p-2 shadow-sm">
            <ExpandIcon size={16} />
          </span>
        </DialogTrigger>
      </div>
      <DialogPopup variant="fullscreen" bottomStickOnMobile={false} showCloseButton={false}>
        <div className="flex min-h-0 w-full flex-col pt-status-bar">
          <div className="flex shrink-0 items-center justify-center border-b p-2 [-webkit-app-region:no-drag]">
            <DialogTitle className="sr-only">{figure.alt ?? "Question figure"}</DialogTitle>
            <DialogClose render={<Button variant="ghost" size="xl" />}>Close figure</DialogClose>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4 text-lg">
            <FigureContent figure={figure} workspace={workspace} expanded />
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
