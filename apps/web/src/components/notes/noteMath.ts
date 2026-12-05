import type { MathOp } from "@t3tools/shared/noteMath";

/** Draws laid-out text and math ops with their origin at (x, y), in one colour. */
export function drawMathOps(
  ctx: CanvasRenderingContext2D,
  ops: ReadonlyArray<MathOp>,
  x: number,
  y: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.textBaseline = "alphabetic";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  let font = "";
  for (const op of ops) {
    if (op.k === "text") {
      if (op.font !== font) {
        font = op.font;
        ctx.font = font;
      }
      ctx.fillText(op.text, x + op.x, y + op.y);
    } else if (op.k === "rule") {
      ctx.fillRect(x + op.x, y + op.y, op.w, op.h);
    } else {
      ctx.lineWidth = op.lw;
      ctx.beginPath();
      ctx.moveTo(x + op.pts[0]!, y + op.pts[1]!);
      for (let index = 2; index < op.pts.length; index += 2) {
        ctx.lineTo(x + op.pts[index]!, y + op.pts[index + 1]!);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

const FONT_FACES = [
  "italic 32px KaTeX_Math",
  "32px KaTeX_Main",
  "bold 32px KaTeX_Main",
  "32px KaTeX_Size1",
  "32px KaTeX_Size2",
  "32px KaTeX_AMS",
  "32px KaTeX_Caligraphic",
];
const FONT_TIMEOUT_MS = 4000;

let fontsLoad: Promise<void> | null = null;
let fontsSettled = false;

/** Whether KaTeX's faces have loaded, or given up on; until then math draws in fallback fonts. */
export const noteMathFontsSettled = (): boolean => fontsSettled;

/**
 * Loads KaTeX's font faces once (their @font-face rules come with its stylesheet, fetched only
 * when a sheet first shows math). Resolves when they are ready or after a timeout, never rejects.
 */
export function loadNoteMathFonts(): Promise<void> {
  fontsLoad ??= (async () => {
    try {
      await import("katex/dist/katex.min.css");
      const loads = Promise.all(FONT_FACES.map((face) => document.fonts.load(face, "x∑")));
      await Promise.race([
        loads,
        new Promise((resolve) => window.setTimeout(resolve, FONT_TIMEOUT_MS)),
      ]);
    } catch {
      // Offline or blocked: the serif fallbacks in each font string take over.
    }
    fontsSettled = true;
  })();
  return fontsLoad;
}
