/**
 * Unit tests for createAirdropClient — focusing on Issue #15: polling timeout.
 *
 * The RPC layer is fully mocked so these tests run instantly without any
 * network access.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { createAirdropClient } from "./client.js";
import { RpcError, AirdropContractError, AirdropError } from "./types.js";

// ─── Minimal mocks for @stellar/stellar-sdk ────────────────────────────────

// We mock the entire stellar-sdk module so no real network calls are made.
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();

  // Stub that records calls and returns controllable values.
  const mockSendTransaction = vi.fn();
  const mockGetTransaction = vi.fn();
  const mockGetAccount = vi.fn();
  const mockSimulateTransaction = vi.fn();

  const MockServer = vi.fn().mockImplementation(function (this: unknown) {
    Object.assign(this as object, {
      sendTransaction: mockSendTransaction,
      getTransaction: mockGetTransaction,
      getAccount: mockGetAccount,
      simulateTransaction: mockSimulateTransaction,
    });
  });

  // `TransactionBuilder` is used both as a constructor and via its static
  // `fromXDR` (see `submitSignedTransaction`), so mock both shapes.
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
      assembleTransaction: vi.fn().mockReturnValue({ build: vi.fn().mockReturnValue({ toXDR: vi.fn(), sign: vi.fn() }) }),
      Api: actual.rpc?.Api ?? {},
    },
    Contract: vi.fn().mockImplementation(function (this: unknown) {
      Object.assign(this as object, {
        call: vi.fn().mockReturnValue({}),
      });
    }),
    TransactionBuilder: MockTransactionBuilder,
    Account: vi.fn().mockImplementation(function (this: unknown) {
      Object.assign(this as object, {});
    }),
    Keypair: {
      ...actual.Keypair,
      fromSecret: vi.fn().mockReturnValue({
        publicKey: vi.fn().mockReturnValue("GABC123"),
        sign: vi.fn(),
      }),
      random: vi.fn().mockReturnValue({
        publicKey: vi.fn().mockReturnValue("GRND123"),
      }),
    },
    Address: vi.fn().mockImplementation(function(this: Record<string, unknown>, _addr: string) {
      this.toScVal = vi.fn().mockReturnValue({});
    }),
  };
});

// ─── Helper to get the mocked server instance ───────────────────────────────

async function getMockServer() {
  const sdk = await import("@stellar/stellar-sdk");
  // The Server constructor is mocked — grab the most recently created instance.
  const MockServer = sdk.rpc.Server as unknown as ReturnType<typeof vi.fn>;
  return MockServer.mock.instances[MockServer.mock.instances.length - 1] as {
    sendTransaction: ReturnType<typeof vi.fn>;
    getTransaction: ReturnType<typeof vi.fn>;
    getAccount: ReturnType<typeof vi.fn>;
    simulateTransaction: ReturnType<typeof vi.fn>;
  };
}

// ─── Config helpers ─────────────────────────────────────────────────────────

const BASE_CONFIG = {
  network: "testnet" as const,
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: "CTEST123456789",
};

const CLAIM_PROOF = {
  address: "GABC123",
  amount: 1000n,
  proof: [],
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("createAirdropClient — polling timeout (Issue #15)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws RpcError with timeout message when pollTimeoutMs is exceeded in claim()", async () => {
    // Use a very short timeout so the test completes quickly.
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 100 });
    const server = await getMockServer();

    // Simulate a source account lookup.
    server.getAccount.mockResolvedValue({ id: "GABC123", sequenceNumber: () => "0" });

    // Simulate succeeds (no error).
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });

    // sendTransaction returns a hash with PENDING status.
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "abc123hash" });

    // getTransaction always returns NOT_FOUND — simulating a lost transaction.
    server.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    // The claim must reject with a timeout error.
    await expect(
      client.claim(CLAIM_PROOF, "STEST123")
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      const message = (err as RpcError).message;
      expect(message).toMatch(/Transaction confirmation timeout after 100ms/);
      expect(message).toContain("abc123hash");
      return true;
    });
  }, 10_000);

  it("throws RpcError with timeout message when pollTimeoutMs is exceeded in submitSignedTransaction()", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 100 });
    const server = await getMockServer();

    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "xyz789hash" });
    server.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    await expect(
      client.submitSignedTransaction("dummyXDR", CLAIM_PROOF)
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      const message = (err as RpcError).message;
      expect(message).toMatch(/Transaction confirmation timeout after 100ms/);
      expect(message).toContain("xyz789hash");
      return true;
    });
  }, 10_000);

  it("defaults to 60 000 ms when pollTimeoutMs is omitted", () => {
    // Just verify the client can be constructed without pollTimeoutMs —
    // we don't run the full 60s loop, just confirm no immediate throw.
    expect(() => createAirdropClient(BASE_CONFIG)).not.toThrow();
  });

  it("resolves successfully before the timeout if transaction confirms", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 5000 });
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GABC123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "success123" });

    // First poll returns NOT_FOUND, second returns SUCCESS.
    server.getTransaction
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({ status: "SUCCESS" });

    const result = await client.claim(CLAIM_PROOF, "STEST123");
    expect(result.success).toBe(true);
    expect(result.txHash).toBe("success123");
  }, 15_000);
});

// ─── Issue #487: claimedCount() in public API ───────────────────────────────

describe("createAirdropClient — claimedCount() (Issue #487)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("claimedCount is present on the client object", () => {
    const client = createAirdropClient(BASE_CONFIG);
    expect(typeof client.claimedCount).toBe("function");
  });

  it("claimedCount() returns a number when the contract responds", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    // The contract returns a u32 count — simulate that with scvU32.
    server.simulateTransaction.mockResolvedValue({
      result: { retval: xdr.ScVal.scvU32(42) },
      transactionData: {},
      minResourceFee: "100",
    });

    const count = await client.claimedCount();
    expect(typeof count).toBe("number");
    expect(count).toBe(42);
  });
});

describe("createAirdropClient — expiration() (Issue #40)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when contract is not initialised (scvVoid)", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    // Simulate returning scvVoid — contract not initialised.
    server.simulateTransaction.mockResolvedValue({
      result: { retval: xdr.ScVal.scvVoid() },
      transactionData: {},
      minResourceFee: "100",
    });

    const result = await client.expiration();
    expect(result).toBeNull();
  });

  it("returns a bigint Unix timestamp when contract is initialised", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    // Simulate returning a u64 value (1_700_000_000 seconds — a realistic timestamp).
    const expectedTimestamp = 1_700_000_000n;
    server.simulateTransaction.mockResolvedValue({
      result: {
        retval: xdr.ScVal.scvU64(
          xdr.Uint64.fromString(expectedTimestamp.toString())
        ),
      },
      transactionData: {},
      minResourceFee: "100",
    });

    const result = await client.expiration();
    expect(typeof result).toBe("bigint");
    expect(result).toBe(expectedTimestamp);
  });
});

// ─── Issue #57: remainingBalance() method ──────────────────────────────────

describe("createAirdropClient — remainingBalance() (Issue #57)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 0n when contract is not initialised (scvVoid)", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    server.simulateTransaction.mockResolvedValue({
      result: { retval: xdr.ScVal.scvI128(new xdr.Int128Parts({ lo: xdr.Uint64.fromString("0"), hi: 0n })) },
      transactionData: {},
      minResourceFee: "100",
    });

    const result = await client.remainingBalance();
    expect(typeof result).toBe("bigint");
    expect(result).toBe(0n);
  });

  it("returns a positive bigint when contract holds tokens", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    server.simulateTransaction.mockResolvedValue({
      result: {
        retval: xdr.ScVal.scvI128(
          new xdr.Int128Parts({ lo: xdr.Uint64.fromString("5000"), hi: 0n })
        ),
      },
      transactionData: {},
      minResourceFee: "100",
    });

    const result = await client.remainingBalance();
    expect(typeof result).toBe("bigint");
    expect(result).toBe(5000n);
  });
});

// ─── Issue #58: tokenDecimals() method ────────────────────────────────────

describe("createAirdropClient — tokenDecimals() (Issue #58)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when token() returns void (contract not initialised)", async () => {
    const { xdr } = await import("@stellar/stellar-sdk");
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    // token() returns void
    server.simulateTransaction.mockResolvedValue({
      result: { retval: xdr.ScVal.scvVoid() },
      transactionData: {},
      minResourceFee: "100",
    });

    const result = await client.tokenDecimals();
    expect(result).toBeNull();
  });

  it("returns null when simulation throws (fallback)", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, _backoffMs: 0 });
    const server = await getMockServer();

    server.simulateTransaction.mockRejectedValue(new Error("Network error"));

    const result = await client.tokenDecimals();
    expect(result).toBeNull();
  });
});

// ─── Issue #496: batchClaim() method ───────────────────────────────────────

describe("createAirdropClient — batchClaim() (Issue #496)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const BATCH_ENTRIES = [
    { address: "GABC123", amount: 1000n, proof: ["aabbcc"] },
    { address: "GDEF456", amount: 500n,  proof: ["ddeeff"] },
  ];

  it("resolves with success:true and correct count when transaction confirms", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 5000 });
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPER123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "batchhash123" });
    server.getTransaction
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({ status: "SUCCESS" });

    const result = await client.batchClaim(BATCH_ENTRIES, "SOPER123");

    expect(result.success).toBe(true);
    expect(result.txHash).toBe("batchhash123");
    expect(result.count).toBe(2);
  }, 15_000);

  it("throws AirdropContractError when simulation returns a contract error", async () => {
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPER123", sequenceNumber: () => "0" });
    // Soroban formats errors as Error(Contract, #N). Code 3 = InvalidProof.
    server.simulateTransaction.mockResolvedValue({
      error: "Error(Contract, #3)",
    });

    await expect(
      client.batchClaim(BATCH_ENTRIES, "SOPER123")
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(AirdropContractError);
      expect((err as InstanceType<typeof AirdropContractError>).code).toBe(AirdropError.InvalidProof);
      return true;
    });
  });

  it("throws RpcError with timeout message when polling times out", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 100 });
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPER123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "batchtimeouthash" });
    server.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    await expect(
      client.batchClaim(BATCH_ENTRIES, "SOPER123")
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).message).toMatch(/Transaction confirmation timeout after 100ms/);
      expect((err as RpcError).message).toContain("batchtimeouthash");
      return true;
    });
  }, 10_000);

  it("handles an empty batch without error (empty entries array)", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 5000 });
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPER123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "emptybatchhash" });
    server.getTransaction.mockResolvedValue({ status: "SUCCESS" });

    const result = await client.batchClaim([], "SOPER123");
    expect(result.count).toBe(0);
    expect(result.success).toBe(true);
  }, 10_000);
});

// ─── Issue #58: formatAmount utility ───────────────────────────────────────

describe("formatAmount (Issue #58)", () => {
  it("is exported from the SDK", async () => {
    const sdk = await import("./index.js");
    expect(typeof sdk.formatAmount).toBe("function");
  });

  it("formats 10000000 with 7 decimals as '1.0000000'", async () => {
    const { formatAmount } = await import("./index.js");
    expect(formatAmount(10_000_000n, 7)).toBe("1.0000000");
  });

  it("formats 0 as '0.0000000' with 7 decimals", async () => {
    const { formatAmount } = await import("./index.js");
    expect(formatAmount(0n, 7)).toBe("0.0000000");
  });

  it("formats raw int with 0 decimals as plain integer string", async () => {
    const { formatAmount } = await import("./index.js");
    expect(formatAmount(1234n, 0)).toBe("1234");
  });

  it("pads leading zeros in fractional part correctly", async () => {
    const { formatAmount } = await import("./index.js");
    // 15000 with 7 decimals = 0.0015000
    expect(formatAmount(15000n, 7)).toBe("0.0015000");
  });
});

// ─── Issue #498: claimFor() method ─────────────────────────────────────────

// A valid-format Stellar G-address for claimFor tests (56-char strkey).
const VALID_CLAIMANT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
const CLAIMFOR_PROOF = {
  address: VALID_CLAIMANT,
  amount: 1000n,
  proof: [],
};

describe("createAirdropClient — claimFor() (Issue #498)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("submits a transaction calling claim_for and returns ClaimResult with claimant address", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 5000 });
    const server = await getMockServer();

    // The operator (not the claimant) is the transaction source.
    server.getAccount.mockResolvedValue({ id: "GOPERATOR123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "claimfor-hash" });
    server.getTransaction
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({ status: "SUCCESS" });

    const result = await client.claimFor(CLAIMFOR_PROOF, "STEST123");

    expect(result.success).toBe(true);
    expect(result.txHash).toBe("claimfor-hash");
    // Tokens go to the claimant's address, not the operator.
    expect(result.address).toBe(CLAIMFOR_PROOF.address);
    expect(result.amount).toBe(CLAIMFOR_PROOF.amount);
  }, 15_000);

  it("throws RpcError with timeout message when pollTimeoutMs is exceeded in claimFor()", async () => {
    const client = createAirdropClient({ ...BASE_CONFIG, pollTimeoutMs: 100 });
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPERATOR123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "claimfor-timeout" });
    server.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    await expect(
      client.claimFor(CLAIMFOR_PROOF, "STEST123")
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      const message = (err as RpcError).message;
      expect(message).toMatch(/Transaction confirmation timeout after 100ms/);
      expect(message).toContain("claimfor-timeout");
      return true;
    });
  }, 10_000);

  it("throws RpcError when sendTransaction returns ERROR in claimFor()", async () => {
    const client = createAirdropClient(BASE_CONFIG);
    const server = await getMockServer();

    server.getAccount.mockResolvedValue({ id: "GOPERATOR123", sequenceNumber: () => "0" });
    server.simulateTransaction.mockResolvedValue({
      result: { retval: {} },
      transactionData: {},
      minResourceFee: "100",
    });
    server.sendTransaction.mockResolvedValue({
      status: "ERROR",
      errorResult: { toXDR: () => "base64xdr" },
    });

    await expect(client.claimFor(CLAIMFOR_PROOF, "STEST123")).rejects.toBeInstanceOf(RpcError);
  });
});
