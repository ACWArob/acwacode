import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const noteSheetGet = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:get",
  tag: WS_METHODS.noteSheetsGet,
});

export const noteSheetRecent = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:note-sheets:list-recent",
  tag: WS_METHODS.noteSheetsListRecent,
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});

export const noteSheetSearch = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:note-sheets:search",
  tag: WS_METHODS.noteSheetsSearch,
  staleTimeMs: 0,
  idleTtlMs: 10_000,
});

export const noteSheetSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:save",
  tag: WS_METHODS.noteSheetsSave,
});

export const noteSheetSavePdf = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:save-pdf",
  tag: WS_METHODS.noteSheetsSavePdf,
});

export const noteSheetHistory = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:note-sheets:list-history",
  tag: WS_METHODS.noteSheetsListHistory,
  staleTimeMs: 0,
  idleTtlMs: 10_000,
});

export const noteSheetKeepCopy = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:keep-copy",
  tag: WS_METHODS.noteSheetsKeepCopy,
});

export const noteSheetRestoreCopy = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:restore-copy",
  tag: WS_METHODS.noteSheetsRestoreCopy,
});

export const noteSheetRestore = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:restore",
  tag: WS_METHODS.noteSheetsRestore,
});

export const noteSheetGetAgentPages = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:get-agent-pages",
  tag: WS_METHODS.noteSheetsGetAgentPages,
});

export const noteSheetPutLiveSnapshot = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:put-live-snapshot",
  tag: WS_METHODS.noteSheetsPutLiveSnapshot,
});

export const noteSheetGetLiveSnapshot = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:note-sheets:get-live-snapshot",
  tag: WS_METHODS.noteSheetsGetLiveSnapshot,
});
