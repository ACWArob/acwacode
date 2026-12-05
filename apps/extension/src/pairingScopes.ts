/**
 * All the extension asks of a pairing link. Its session holds exactly these, whatever the link was
 * labelled, which is how the setup script recognizes an existing pairing.
 */
export const PAIRING_SCOPES = [
  "orchestration:read",
  "orchestration:operate",
  "preview:operate",
] as const;
