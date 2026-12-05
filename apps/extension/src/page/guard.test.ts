import { describe, expect, it } from "vite-plus/test";

import { type FieldDescriptor, redactCodes, sensitiveKind } from "./guard.ts";

const field = (overrides: Partial<FieldDescriptor>): FieldDescriptor => ({
  type: "text",
  autocomplete: "",
  inputMode: "",
  maxLength: -1,
  hints: [],
  digitBox: false,
  ...overrides,
});

describe("sensitiveKind", () => {
  it.each<[Partial<FieldDescriptor>, string]>([
    [{ type: "password" }, "password"],
    [{ autocomplete: "current-password" }, "password"],
    [{ autocomplete: "section-login new-password" }, "password"],
    [{ autocomplete: "one-time-code" }, "verification code"],
    [{ autocomplete: "cc-number" }, "card number"],
    // Many forms never say so in autocomplete.
    [{ hints: ["cardNumber"] }, "card number"],
    [{ hints: ["ccnumber", "Credit card number"] }, "card number"],
    [{ hints: ["card-no"] }, "card number"],
    // A "show password" toggle turns the field into text.
    [{ hints: ["userPassword"] }, "password"],
    [{ hints: ["Passcode"] }, "password"],
    [{ hints: ["otp"] }, "verification code"],
    [{ hints: ["otpInput"] }, "verification code"],
    [{ hints: ["login_otp"] }, "verification code"],
    [{ hints: ["2fa"] }, "verification code"],
    [{ hints: ["mfaCode"] }, "verification code"],
    [{ hints: ["two-factor"] }, "verification code"],
    [{ hints: ["", "Verification code"] }, "verification code"],
    [{ hints: ["verificationCode"] }, "verification code"],
    [{ hints: ["Enter the 6-digit code"] }, "verification code"],
    [{ hints: ["Authenticator code"] }, "verification code"],
    [{ hints: ["security_code"] }, "verification code"],
    [{ hints: ["PIN"] }, "verification code"],
    [{ hints: ["code"], inputMode: "numeric", maxLength: 6 }, "verification code"],
    [{ hints: ["Enter code"], inputMode: "numeric" }, "verification code"],
    [{ hints: ["Enter the code we sent you"] }, "verification code"],
    [{ hints: ["Enter your PIN"], inputMode: "numeric" }, "verification code"],
    [{ hints: ["Your PIN"], maxLength: 4 }, "verification code"],
    [{ inputMode: "numeric", digitBox: true, maxLength: 1 }, "verification code"],
  ])("keeps %j for the user", (overrides, kind) => {
    expect(sensitiveKind(field(overrides))).toBe(kind);
  });

  it.each<Partial<FieldDescriptor>>([
    { hints: ["email"] },
    { hints: ["First name", "firstName"] },
    { hints: ["promoCode"] },
    { hints: ["zip code"], inputMode: "numeric", maxLength: 5 },
    { hints: ["code"] },
    { hints: ["footprint"] },
    { hints: ["cardNotes", "Credit card type"] },
    { hints: ["Pin title"] },
    { hints: ["shipping address"] },
    { type: "search", hints: ["q"] },
    { autocomplete: "username" },
  ])("lets an agent fill %j", (overrides) => {
    expect(sensitiveKind(field(overrides))).toBeNull();
  });
});

describe("redactCodes", () => {
  it("hides a code written on or just under the line that announces it", () => {
    expect(redactCodes("Your verification code is 482913.")).toBe(
      "Your verification code is [code hidden].",
    );
    expect(redactCodes("Your verification code:482913")).toBe(
      "Your verification code:[code hidden]",
    );
    expect(redactCodes("Verification link http://localhost:8123/x")).toBe(
      "Verification link http://localhost:8123/x",
    );
    expect(redactCodes("One-time passcode\n\n 482 913 ")).toBe(
      "One-time passcode\n\n [code hidden] ",
    );
  });

  it("leaves other numbers alone", () => {
    const text = "Order 482913 shipped in 2026\nTotal 1999.00";
    expect(redactCodes(text)).toBe(text);
  });
});
