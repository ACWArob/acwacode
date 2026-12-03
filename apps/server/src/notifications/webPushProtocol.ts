// @effect-diagnostics nodeBuiltinImport:off -- Web Push needs ECDH, HKDF and ES256, synchronously.
// Web Push on node:crypto: message encryption (RFC 8291, aes128gcm) and VAPID (RFC 8292).
import * as NodeCrypto from "node:crypto";

export interface VapidKeys {
  /** Uncompressed P-256 point, base64url: the browser's applicationServerKey. */
  readonly publicKey: string;
  readonly privateKey: string;
}

const RECORD_SIZE = 4096;
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;
// Push services require a contact URI; it names the project, never the person.
const VAPID_SUBJECT = "https://t3.codes";

export function generateVapidKeys(): VapidKeys {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  // Node drops leading zero bytes, and a JWK needs all 32.
  const privateKey = Buffer.alloc(32);
  const raw = ecdh.getPrivateKey();
  raw.copy(privateKey, 32 - raw.length);
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: privateKey.toString("base64url"),
  };
}

const derive = (salt: Buffer, secret: Buffer, info: Buffer, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", secret, salt, info, length));

/** The request body for a push message. `seed` is fixed only by tests. */
export function encryptPushPayload(
  plaintext: Buffer,
  subscription: { readonly p256dh: string; readonly auth: string },
  seed?: { readonly salt: Buffer; readonly senderPrivateKey: Buffer },
): Buffer {
  const receiver = Buffer.from(subscription.p256dh, "base64url");
  const ecdh = NodeCrypto.createECDH("prime256v1");
  if (seed) ecdh.setPrivateKey(seed.senderPrivateKey);
  else ecdh.generateKeys();
  const sender = ecdh.getPublicKey();
  const salt = seed?.salt ?? NodeCrypto.randomBytes(16);
  const ikm = derive(
    Buffer.from(subscription.auth, "base64url"),
    ecdh.computeSecret(receiver),
    Buffer.concat([Buffer.from("WebPush: info\0"), receiver, sender]),
    32,
  );
  const cipher = NodeCrypto.createCipheriv(
    "aes-128-gcm",
    derive(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    derive(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(sender.length, 20);
  return Buffer.concat([
    header,
    sender,
    // 0x02 marks the last record.
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export function vapidAuthorization(endpoint: string, keys: VapidKeys, nowSeconds: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: nowSeconds + TOKEN_LIFETIME_SECONDS,
    sub: VAPID_SUBJECT,
  })}`;
  const point = Buffer.from(keys.publicKey, "base64url");
  const key = NodeCrypto.createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
      d: keys.privateKey,
    },
  });
  const signature = NodeCrypto.sign("sha256", Buffer.from(unsigned), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}
