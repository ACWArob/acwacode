// Words people really do say twice; repeats of anything else are taken as chunk-join echoes.
const INTENTIONAL_REPEATS = new Set([
  "that",
  "had",
  "is",
  "very",
  "so",
  "no",
  "yes",
  "bye",
  "ha",
  "really",
  "far",
  "many",
  "much",
  "more",
  "now",
  "well",
  "go",
  "ok",
  "okay",
  "knock",
]);

const wordKey = (token: string) => token.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

/** Drops a word or phrase (up to four words) repeated back to back, as chunked decoding can echo. */
function dropEchoes(line: string) {
  const tokens = line.split(" ");
  for (let size = 4; size >= 1; size -= 1) {
    for (let index = 0; index + size * 2 <= tokens.length;) {
      const first = tokens.slice(index, index + size);
      const second = tokens.slice(index + size, index + size * 2);
      const firstKeys = first.map(wordKey);
      const echoed =
        firstKeys.every(Boolean) &&
        firstKeys.every((key, offset) => key === wordKey(second[offset]!)) &&
        // A sentence end between the two copies means they were separate sentences.
        !/[.!?]$/.test(first.at(-1)!) &&
        (size > 1 || !INTENTIONAL_REPEATS.has(firstKeys[0]!));
      if (echoed) tokens.splice(index + size, size);
      else index += 1;
    }
  }
  return tokens.join(" ");
}

/**
 * Tidies a finished transcript before it reaches the draft: spoken "new line" and "new paragraph"
 * become line breaks, stray spaces before punctuation go, and chunk-join echoes are dropped.
 * Casing fixes run for English only.
 */
export function polishTranscript(transcript: string, language: string): string {
  const english = /^(en|auto)\b/i.test(language) && !/[^\p{ASCII}’‘“”]/u.test(transcript);
  let text = transcript.replace(/[ \t]+/g, " ").trim();
  if (!text) return text;
  // Only as its own clause, so "draw a new line through it" stays dictation.
  text = text.replace(
    /(^|[.!?,;:])\s*new (line|paragraph)\b[.!?,;:]?\s*/gi,
    (_match, before: string, kind: string) =>
      `${before}${kind.toLowerCase() === "line" ? "\n" : "\n\n"}`,
  );
  text = text
    .replace(/[,;:](?=\n)/g, "")
    .split("\n")
    .map((line) =>
      dropEchoes(
        line
          .trim()
          .replace(/ +([,.!?;:])(?=\s|$)/g, "$1")
          .replace(/^[,;:]\s*/, ""),
      ),
    )
    .join("\n")
    .trim();
  if (english) {
    text = text
      .replace(/(^|[^\p{L}\p{N}'])i(?!\.e\.)(?=$|[^\p{L}\p{N}]|'[a-z])/gu, "$1I")
      .replace(
        /((?<!\b[ei]\.[ge])[.!?]\s+|\n)([a-z])/g,
        (_match, before: string, letter: string) => before + letter.toUpperCase(),
      );
  }
  return text;
}
