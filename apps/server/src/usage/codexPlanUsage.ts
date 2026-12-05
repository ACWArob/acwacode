import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { codexRateLimitsToLimits } from "../provider/codexUsageLimits.ts";

const OptionalNumber = Schema.optional(Schema.NullOr(Schema.Number));
const RateLimitWindow = Schema.Struct({
  used_percent: Schema.Number,
  window_minutes: OptionalNumber,
  resets_at: OptionalNumber,
});
const OptionalWindow = Schema.optional(Schema.NullOr(RateLimitWindow));
const RateLimitLine = Schema.Struct({
  timestamp: Schema.String,
  payload: Schema.Struct({
    rate_limits: Schema.Struct({
      limit_id: Schema.optional(Schema.NullOr(Schema.String)),
      plan_type: Schema.optional(Schema.NullOr(Schema.String)),
      primary: OptionalWindow,
      secondary: OptionalWindow,
    }),
  }),
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(RateLimitLine));

function toWindow(window: typeof RateLimitWindow.Type | null | undefined) {
  if (!window) return null;
  return {
    usedPercent: window.used_percent,
    windowDurationMins: window.window_minutes ?? null,
    resetsAt: window.resets_at ?? null,
  };
}

/** The newest account-wide `rate_limits` event in a Codex session log, or in the tail of one. */
export function parseCodexRateLimits(log: string): ServerProviderUsageLimits | null {
  const lines = log.split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!;
    if (!line.includes('"rate_limits"')) continue;
    const decoded = decodeLine(line);
    if (Option.isNone(decoded)) continue;
    const { timestamp, payload } = decoded.value;
    const rateLimits = payload.rate_limits;
    const limits = codexRateLimitsToLimits({
      checkedAt: timestamp,
      snapshot: {
        limitId: rateLimits.limit_id ?? null,
        planType: rateLimits.plan_type ?? null,
        primary: toWindow(rateLimits.primary),
        secondary: toWindow(rateLimits.secondary),
      },
    });
    // Model-specific limits convert to no windows; keep looking for the account's own.
    if (limits.windows.length > 0) return limits;
  }
  return null;
}

// Session logs reach hundreds of megabytes, so only their ends are read.
const TAIL_BYTES = [256 * 1024, 4 * 1024 * 1024];
// A session that has only just started has no reading yet.
const MAX_FILES = 5;

/** Plan usage as of the last Codex run on this machine, read the way `codex-budget` reads it. */
export const readCodexPlanUsage = Effect.fn("CodexPlanUsage.read")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(yield* HostProcess.HomeDirectory, ".codex", "sessions");
  const names = yield* fileSystem
    .readDirectory(root, { recursive: true })
    .pipe(Effect.orElseSucceed((): Array<string> => []));
  const files = yield* Effect.forEach(
    names.filter((name) => name.endsWith(".jsonl")),
    (name) => {
      const file = path.join(root, name);
      return fileSystem.stat(file).pipe(
        Effect.map((info) => ({
          file,
          size: Number(info.size),
          modifiedAt: Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
        })),
        Effect.option,
      );
    },
    { concurrency: 16 },
  );
  const newest = files
    .flatMap(Option.toArray)
    .toSorted((left, right) => right.modifiedAt - left.modifiedAt)
    .slice(0, MAX_FILES);
  for (const { file, size } of newest) {
    for (const tail of TAIL_BYTES) {
      const text = yield* fileSystem.stream(file, { offset: Math.max(0, size - tail) }).pipe(
        Stream.decodeText(),
        Stream.mkString,
        Effect.orElseSucceed(() => ""),
      );
      const limits = parseCodexRateLimits(text);
      if (limits) return limits;
      if (size <= tail) break;
    }
  }
  return null;
});
