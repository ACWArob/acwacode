export const AUTO_ARCHIVE_IDLE_MS = 24 * 60 * 60 * 1000;

export function shouldAutoArchive(facts: {
  readonly moved: boolean;
  readonly turns: number;
  readonly finished: boolean;
  readonly idleMs: number;
  readonly blocked: boolean;
}): boolean {
  return (
    !facts.blocked &&
    (facts.moved || (facts.finished && facts.turns <= 2 && facts.idleMs >= AUTO_ARCHIVE_IDLE_MS))
  );
}
