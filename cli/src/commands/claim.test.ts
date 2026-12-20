/**
 * Unit tests for translateContractError (issue #66).
 *
 * The function must map well-known Soroban contract error strings to
 * human-readable messages and pass unknown errors through unchanged.
 */

import { describe, it, expect } from "vitest";
import { translateContractError, validateSecretKey } from "../errors.js";

describe("translateContractError", () => {
  // ── AlreadyClaimed ──────────────────────────────────────────────────────

  it("translates 'Error(Contract, #1)' to AlreadyClaimed message", () => {
    const result = translateContractError("Error(Contract, #1)");
    expect(result).toBe("This address has already claimed their allocation.");
  });

  it("translates string containing 'AlreadyClaimed'", () => {
    const result = translateContractError("contract error: AlreadyClaimed");
    expect(result).toBe("This address has already claimed their allocation.");
  });

  it("translates AlreadyClaimed case-insensitively", () => {
    const result = translateContractError("HostError: alreadyclaimed");
    expect(result).toBe("This address has already claimed their allocation.");
  });

  // ── NotActive ───────────────────────────────────────────────────────────

  it("translates 'Error(Contract, #2)' to NotActive message", () => {
    const result = translateContractError("Error(Contract, #2)");
    expect(result).toBe("The airdrop is currently paused. Please try again later.");
  });

  it("translates string containing 'NotActive'", () => {
    const result = translateContractError("contract error: NotActive");
    expect(result).toBe("The airdrop is currently paused. Please try again later.");
  });

  it("translates NotActive case-insensitively", () => {
    const result = translateContractError("HostError: notactive");
    expect(result).toBe("The airdrop is currently paused. Please try again later.");
  });

  // ── InvalidProof ────────────────────────────────────────────────────────

  it("translates 'Error(Contract, #3)' to InvalidProof message", () => {
    const result = translateContractError("Error(Contract, #3)");
    expect(result).toBe("Invalid Merkle proof. Your proof file may be outdated.");
  });

  it("translates string containing 'InvalidProof'", () => {
    const result = translateContractError("contract error: InvalidProof");
    expect(result).toBe("Invalid Merkle proof. Your proof file may be outdated.");
  });

  it("translates InvalidProof case-insensitively", () => {
    const result = translateContractError("HostError: invalidproof");
    expect(result).toBe("Invalid Merkle proof. Your proof file may be outdated.");
  });

  // ── Unknown errors — pass through unchanged ─────────────────────────────

  it("returns raw message for unknown error codes", () => {
    const raw = "Error(Contract, #99)";
    expect(translateContractError(raw)).toBe(raw);
  });

  it("returns raw message for network errors", () => {
    const raw = "Network request failed: ECONNREFUSED";
    expect(translateContractError(raw)).toBe(raw);
  });

  it("returns raw message for empty string", () => {
    expect(translateContractError("")).toBe("");
  });

  it("returns raw message for unrelated error text", () => {
    const raw = "TypeError: Cannot read properties of undefined";
    expect(translateContractError(raw)).toBe(raw);
  });
});

// ─── Issue #512: validateSecretKey ───────────────────────────────────────────

// A real valid Stellar testnet secret key (public key-pair used in tests).
// Generated offline — does not hold real funds.
const VALID_SECRET_KEY = "SDFX3HR54FKWVRC3L4DQBC4SQLVXHXNCJOXQAROW5BIQHBVU6CQVHYTS";

describe("validateSecretKey", () => {
  // ── Valid key ────────────────────────────────────────────────────────────

  it("returns the key unchanged when it is a valid Ed25519 secret seed", () => {
    expect(validateSecretKey(VALID_SECRET_KEY, "claim")).toBe(VALID_SECRET_KEY);
  });

  // ── Missing key ──────────────────────────────────────────────────────────

  it("throws when key is undefined", () => {
    expect(() => validateSecretKey(undefined, "claim")).toThrow(
      "claim: secret key is required"
    );
  });

  it("throws when key is an empty string", () => {
    expect(() => validateSecretKey("", "claim")).toThrow(
      "claim: secret key is required"
    );
  });

  // ── Invalid format ───────────────────────────────────────────────────────

  it("throws a user-friendly message when key starts with wrong letter", () => {
    expect(() => validateSecretKey("GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", "claim")).toThrow(
      /invalid Stellar secret key/i
    );
  });

  it("throws when key is too short", () => {
    expect(() => validateSecretKey("SABC123", "deploy")).toThrow(
      /invalid Stellar secret key/i
    );
  });

  it("throws when key is not a valid strkey (random junk)", () => {
    expect(() => validateSecretKey("not-a-stellar-key-at-all", "deploy")).toThrow(
      /invalid Stellar secret key/i
    );
  });

  it("includes the context name in the error message", () => {
    expect(() => validateSecretKey("bad-key", "reclaim")).toThrow(/reclaim:/);
  });

  it("works for context 'deploy'", () => {
    expect(() => validateSecretKey(undefined, "deploy")).toThrow("deploy: secret key is required");
  });
});
