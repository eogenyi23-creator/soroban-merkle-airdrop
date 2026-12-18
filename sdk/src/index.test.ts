/**
 * Public API surface tests for the SDK entry point (issue #564).
 *
 * The compile-time assertions guarantee that `AirdropClient` is exported from
 * the package root and is assignable from the value `createAirdropClient`
 * returns; the runtime assertions guarantee the documented runtime exports
 * exist. The stellar-sdk module is mocked so constructing a client never
 * validates the placeholder contract strkey or performs network I/O.
 */

import { describe, it, expect, vi } from "vitest";
import {
  createAirdropClient,
  buildMerkleTree,
  NETWORKS,
  type AirdropClient,
  type ClaimProof,
  type NetworkConfig,
} from "./index.js";

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();

  const MockServer = vi.fn().mockImplementation(function (this: unknown) {
    Object.assign(this as object, {
      sendTransaction: vi.fn(),
      getTransaction: vi.fn(),
      getAccount: vi.fn(),
      simulateTransaction: vi.fn(),
    });
  });

  const MockTransactionBuilder = vi.fn().mockImplementation(function (this: unknown) {
    Object.assign(this as object, {
      addOperation: vi.fn().mockReturnThis(),
      setTimeout: vi.fn().mockReturnThis(),
      build: vi.fn().mockReturnValue({ sign: vi.fn(), toXDR: vi.fn() }),
    });
  });
  (MockTransactionBuilder as unknown as { fromXDR: ReturnType<typeof vi.fn> }).fromXDR =
    vi.fn().mockReturnValue({});

  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Server: MockServer,
      assembleTransaction: vi.fn().mockReturnValue({
        build: vi.fn().mockReturnValue({ toXDR: vi.fn(), sign: vi.fn() }),
      }),
      Api: actual.rpc?.Api ?? {},
    },
    Contract: vi.fn().mockImplementation(function (this: unknown) {
      Object.assign(this as object, {
        call: vi.fn().mockReturnValue({}),
      });
    }),
    TransactionBuilder: MockTransactionBuilder,
    Address: vi.fn().mockImplementation(() => ({
      toScVal: vi.fn().mockReturnValue({}),
    })),
  };
});

const CONFIG: NetworkConfig = {
  network: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: "CTEST123456789",
};

describe("sdk public API surface (issue #564)", () => {
  it("exports the runtime helpers", () => {
    expect(typeof createAirdropClient).toBe("function");
    expect(typeof buildMerkleTree).toBe("function");
    expect(NETWORKS).toHaveProperty("testnet");
  });

  it("exposes the AirdropClient type assignable from createAirdropClient's return value", () => {
    // Compile-time only: fails `tsc` if AirdropClient is missing from the
    // package root or if its shape drifts from the client factory's return.
    const client: AirdropClient = createAirdropClient(CONFIG);
    const proof: ClaimProof | undefined = undefined;

    expect(client).toBeTypeOf("object");
    expect(proof).toBeUndefined();
  });
});
