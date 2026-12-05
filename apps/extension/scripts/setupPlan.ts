import { PAIRING_SCOPES } from "../src/pairingScopes.ts";

/** Whether `auth session list --json` shows a live session the extension paired. */
export const hasExtensionPairing = (sessionsJson: string) =>
  (JSON.parse(sessionsJson) as ReadonlyArray<{ readonly scopes: ReadonlyArray<string> }>).some(
    ({ scopes }) =>
      scopes.length === PAIRING_SCOPES.length &&
      PAIRING_SCOPES.every((scope) => scopes.includes(scope)),
  );

/** The link in `pair`'s output, pointed at this machine. The rest of that output holds the token. */
export const localhostPairingLink = (pairOutput: string) => {
  const found = /^Pairing URL: (\S+)$/m.exec(pairOutput)?.[1];
  if (found === undefined) return null;
  const link = new URL(found);
  link.hostname = "localhost";
  return link.href;
};

export const remainingSteps = (state: {
  /** The folder already held a build, so Chrome has most likely loaded it. */
  readonly installed: boolean;
  readonly paired: boolean;
  readonly linkCopied: boolean;
  readonly folder: string;
}) => {
  const load = `turn on Developer mode, click Load unpacked, press ⌘⇧G, type ${state.folder} and press Select`;
  const steps = [
    state.installed
      ? `In chrome://extensions, press reload on kotrai. Not listed? Then ${load}.`
      : `In chrome://extensions, ${load}.`,
  ];
  if (state.linkCopied) {
    const unpair = state.paired && state.installed ? "choose ⋯ → Unpair, " : "";
    steps.push(`Click the kotrai toolbar icon, ${unpair}paste the link (⌘V) and press Pair.`);
  }
  return steps;
};
