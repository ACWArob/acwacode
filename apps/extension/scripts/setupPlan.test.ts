import { describe, expect, it } from "vite-plus/test";

import { hasExtensionPairing, localhostPairingLink, remainingSteps } from "./setupPlan.ts";

describe("extension setup", () => {
  it("recognizes a pairing by the extension's scopes, whatever the link was labelled", () => {
    const sessions = (...scopes: ReadonlyArray<ReadonlyArray<string>>) =>
      JSON.stringify(scopes.map((each) => ({ scopes: each, client: { label: "t3 pair" } })));
    const extension = ["preview:operate", "orchestration:read", "orchestration:operate"];
    const cli = ["orchestration:read", "orchestration:operate", "settings:write"];
    expect(hasExtensionPairing(sessions())).toBe(false);
    expect(hasExtensionPairing(sessions(cli, [...extension, "terminal:read"]))).toBe(false);
    expect(hasExtensionPairing(sessions(cli, extension))).toBe(true);
  });

  it("takes only the link from pair's output and points it at localhost", () => {
    const output = "QR\nPairing URL: http://192.168.1.20:3773/pair#token=ABC\nToken: ABC\n";
    expect(localhostPairingLink(output)).toBe("http://localhost:3773/pair#token=ABC");
    expect(localhostPairingLink("Token: ABC\n")).toBeNull();
  });

  it("asks for a load, a reload or a pairing only when each is needed", () => {
    const steps = (installed: boolean, paired: boolean, linkCopied: boolean) =>
      remainingSteps({ installed, paired, linkCopied, folder: "~/x" }).join("\n");
    expect(steps(false, false, true)).toMatch(/^In chrome:\/\/extensions, turn on[\s\S]*⌘V/);
    expect(steps(true, true, false)).toMatch(/press reload/);
    expect(steps(true, true, false)).not.toMatch(/Pair/);
    // --repair: the panel still holds the old pairing.
    expect(steps(true, true, true)).toMatch(/Unpair/);
    expect(steps(false, true, true)).not.toMatch(/Unpair/);
  });
});
