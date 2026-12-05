/** The task box's text for "Send page / selection to agent". */

const MAX_SELECTION = 6_000;

export function pagePrefill(url: string, selection: string | undefined): string {
  const picked = selection?.trim() ?? "";
  if (picked === "") return `\n\nPage: ${url}`;
  const shortened = picked.length > MAX_SELECTION ? `${picked.slice(0, MAX_SELECTION)}…` : picked;
  const quoted = shortened
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\nPage: ${url}\nSelected text:\n${quoted}`;
}

/** Keeps what the user already typed above the page they sent. */
export const addPrefill = (task: string, prefill: string) => `${task.trimEnd()}${prefill}`;
