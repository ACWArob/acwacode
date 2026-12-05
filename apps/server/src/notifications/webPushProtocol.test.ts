// @effect-diagnostics nodeBuiltinImport:off -- Verifies the signature with an independent key object.
import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";

import { encryptPushPayload, generateVapidKeys, vapidAuthorization } from "./webPushProtocol.ts";

const bytes = (value: string) => Buffer.from(value, "base64url");

// RFC 8291 section 5 and appendix A.
it("encrypts the RFC 8291 example byte for byte", () => {
  const body = encryptPushPayload(
    Buffer.from("When I grow up, I want to be a watermelon"),
    {
      p256dh:
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    },
    {
      salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"),
      senderPrivateKey: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    },
  );
  expect(body.toString("base64url")).toBe(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

it("signs a VAPID token the push service can verify", () => {
  const keys = generateVapidKeys();
  const header = vapidAuthorization("https://web.push.apple.com/abc?x=1", keys, 1_000);
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/u.exec(header)!;
  expect(key).toBe(keys.publicKey);
  const [head, claims, signature] = token!.split(".");
  expect(JSON.parse(bytes(claims!).toString())).toMatchObject({
    aud: "https://web.push.apple.com",
    exp: 1_000 + 12 * 60 * 60,
  });
  const point = bytes(keys.publicKey);
  const publicKey = NodeCrypto.createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
  expect(
    NodeCrypto.verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      bytes(signature!),
    ),
  ).toBe(true);
});
