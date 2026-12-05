import { describe, expect, it } from "vite-plus/test";

import {
  decideRemoteUiCommand,
  REMOTE_UI_COMMAND_MAX_AGE_MS,
  type RemoteUiCommandAction,
  type RemoteUiCommandSituation,
  remoteUiCommandFeedback,
} from "./remoteUiCommands.logic";

const base: RemoteUiCommandSituation = {
  origin: "spoken",
  command: "next-page",
  hasLocalSheet: false,
  isCallScreen: false,
  ageMs: 0,
  sameThreadVisible: true,
};

describe("decideRemoteUiCommand", () => {
  it.each<[string, Partial<RemoteUiCommandSituation>, RemoteUiCommandAction]>([
    ["spoken with the sheet here acts here only", { hasLocalSheet: true }, "run-locally"],
    ["spoken without a sheet goes to the other devices", {}, "send-remote"],
    ["a phone on a call sends page turns away", { isCallScreen: true }, "send-remote"],
    [
      "open notes without a sheet opens here too",
      { command: "open-notes" },
      "send-remote-and-open",
    ],
    [
      "open notes on the call screen opens nothing here",
      { command: "open-notes", isCallScreen: true },
      "send-remote",
    ],
    [
      "open notes with notes open stays here",
      { command: "open-notes", hasLocalSheet: true },
      "run-locally",
    ],
    [
      "close notes with notes open closes here",
      { command: "close-notes", hasLocalSheet: true },
      "run-locally",
    ],
    ["close notes without notes reaches the others", { command: "close-notes" }, "send-remote"],
    ["received with the sheet runs it", { origin: "remote", hasLocalSheet: true }, "run-locally"],
    ["received without a sheet is ignored", { origin: "remote" }, "ignore"],
    [
      "received page turn runs on an open sheet",
      { origin: "remote", command: "go-to-page", hasLocalSheet: true },
      "run-locally",
    ],
    [
      "received too late is ignored",
      { origin: "remote", hasLocalSheet: true, ageMs: REMOTE_UI_COMMAND_MAX_AGE_MS + 1 },
      "ignore",
    ],
    [
      "received from a clock slightly ahead still runs",
      { origin: "remote", hasLocalSheet: true, ageMs: -800 },
      "run-locally",
    ],
    [
      "received open notes on the same thread reveals",
      { origin: "remote", command: "open-notes" },
      "reveal",
    ],
    [
      "received open notes on another thread is ignored",
      { origin: "remote", command: "open-notes", sameThreadVisible: false },
      "ignore",
    ],
    [
      "received open notes under the call screen is ignored",
      { origin: "remote", command: "open-notes", isCallScreen: true },
      "ignore",
    ],
    [
      "received open notes with notes already open is ignored",
      { origin: "remote", command: "open-notes", hasLocalSheet: true },
      "ignore",
    ],
    [
      "received close notes on the same thread hides",
      { origin: "remote", command: "close-notes", hasLocalSheet: true },
      "hide",
    ],
    [
      "received close notes on another thread is ignored",
      { origin: "remote", command: "close-notes", hasLocalSheet: true, sameThreadVisible: false },
      "ignore",
    ],
  ])("%s", (_name, overrides, expected) => {
    expect(decideRemoteUiCommand({ ...base, ...overrides })).toBe(expected);
  });
});

describe("remoteUiCommandFeedback", () => {
  it("reuses the spoken command's feedback", () => {
    expect(remoteUiCommandFeedback("next-page")).toBe("Next page");
    expect(remoteUiCommandFeedback("close-notes")).toBe("Notes closed");
  });
});
