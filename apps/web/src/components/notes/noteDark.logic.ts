/**
 * Dark paper is display only: stored strokes and items keep their colours, and every export
 * (chat attachments, copies, the PDF) draws light paper with those original colours.
 */

/** The page and its rules on dark paper; light paper keeps the original greys. */
export const PAPER_COLORS = {
  light: { page: "#ffffff", rule: "#cbd5e1", grid: "#e2e8f0", margin: "#94a3b8" },
  dark: { page: "#16181d", rule: "#30353e", grid: "#262a31", margin: "#4b5361" },
} as const;

/** Ink this light or brighter is already readable on dark paper and is left alone. */
const MIN_DARK_LIGHTNESS = 0.66;

function hexToHsl(hex: string): readonly [h: number, s: number, l: number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  const r = ((value >> 16) & 0xff) / 255;
  const g = ((value >> 8) & 0xff) / 255;
  const b = (value & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const channel = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * The colour ink shows in on dark paper: lightness is mirrored around the middle so near-black
 * turns near-white and mid colours become their lighter tints, keeping the hue. Ink is never
 * darkened, and near-black ink loses most of its tint so it reads as plain white.
 */
export function darkInkColor(color: string): string {
  const hsl = hexToHsl(color);
  if (!hsl) return color;
  const [h, s, l] = hsl;
  const mirrored = MIN_DARK_LIGHTNESS + (1 - MIN_DARK_LIGHTNESS) * Math.abs(l - 0.5) * 2;
  const saturation = l < 0.2 ? s * 0.25 : s;
  return hslToHex(h, saturation, Math.max(l, Math.min(0.94, mirrored)));
}

const darkColors = new Map<string, string>();

/** The colour to draw `color` in; the same string on light paper. */
export function displayInkColor(color: string, dark: boolean): string {
  if (!dark) return color;
  let mapped = darkColors.get(color);
  if (mapped === undefined) {
    mapped = darkInkColor(color);
    if (darkColors.size >= 256) darkColors.clear();
    darkColors.set(color, mapped);
  }
  return mapped;
}
