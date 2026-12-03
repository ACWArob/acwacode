import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { parseCodexRateLimits, readCodexPlanUsage } from "./codexPlanUsage.ts";

const event = (primary: number, secondary: number, limitId = "codex") =>
  `{"timestamp":"2026-12-03T21:11:51.711Z","type":"event_msg","payload":{"type":"token_count","rate_limits":{"limit_id":"${limitId}","primary":{"used_percent":${primary},"window_minutes":300,"resets_at":1796348239},"secondary":{"used_percent":${secondary},"window_minutes":10080,"resets_at":1796916361},"plan_type":"plus"}}}`;

describe("parseCodexRateLimits", () => {
  it("takes the last account-wide reading and ignores other lines", () => {
    const log = [
      // A tail read starts mid-line.
      `ent":99,"rate_limits":{}}`,
      event(5, 2),
      event(21, 9),
      event(88, 88, "codex_other_model"),
      `{"timestamp":"2026-12-03T21:12:00.000Z","payload":{"text":"\\"rate_limits\\""}}`,
      "",
    ].join("\n");

    assert.deepStrictEqual(parseCodexRateLimits(log), {
      checkedAt: "2026-12-03T21:11:51.711Z",
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 21,
          windowDurationMins: 300,
          resetsAt: "2026-12-04T01:37:19.000Z",
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 9,
          windowDurationMins: 10080,
          resetsAt: "2026-12-10T15:26:01.000Z",
        },
      ],
    });
    assert.isNull(parseCodexRateLimits('{"payload":{"type":"message"}}'));
  });
});

it.layer(NodeServices.layer)("readCodexPlanUsage", (it) => {
  it.effect("reads the end of the newest session that has a reading", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped();
      const read = readCodexPlanUsage().pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      assert.isNull(yield* read);

      const day = path.join(home, ".codex", "sessions", "2026", "12", "03");
      yield* fileSystem.makeDirectory(day, { recursive: true });
      const write = (name: string, text: string, modifiedAt: number) =>
        fileSystem
          .writeFileString(path.join(day, name), text)
          .pipe(Effect.andThen(fileSystem.utimes(path.join(day, name), modifiedAt, modifiedAt)));
      yield* write("old.jsonl", event(70, 70), 1_000);
      // Longer than the first tail read, with the reading before the filler.
      yield* write("long.jsonl", `${event(30, 40)}\n${"x".repeat(600_000)}\n`, 2_000);
      yield* write("just-started.jsonl", "{}\n", 3_000);

      assert.deepStrictEqual(
        (yield* read)?.windows.map((window) => window.usedPercent),
        [30, 40],
      );
    }),
  );
});
