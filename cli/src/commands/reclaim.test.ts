/**
 * Tests for `merkle-airdrop reclaim` — issue #511.
 *
 * Covers:
 *   - Successful reclaim: output shows tx hash and amount.
 *   - Missing contract ID: error message, exit code 1.
 *   - Missing secret key: error message, exit code 1.
 *   - Contract error 7 (NotYetExpired): user-friendly message.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Hoist mock factories ────────────────────────────────────────────────────

const { mockReclaimFn, mockCreateAirdropClient } = vi.hoisted(() => {
  const mockReclaimFn = vi.fn<() => Promise<{ txHash: string; amount: bigint }>>();
  const mockCreateAirdropClient = vi.fn(() => ({
    reclaim: mockReclaimFn,
  }));
  return { mockReclaimFn, mockCreateAirdropClient };
});

vi.mock("@soroban-merkle-airdrop/sdk", () => ({
  createAirdropClient: mockCreateAirdropClient,
  NETWORKS: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
  },
  AirdropContractError: class AirdropContractError extends Error {
    code: number;
    constructor(code: number, message?: string) {
      super(message ?? `Contract error (code ${code})`);
      this.name = "AirdropContractError";
      this.code = code;
    }
  },
}));

import { runReclaimAction } from "./reclaim.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function captureReclaim(
  opts: { secretKey?: string } = {},
  globalOpts: { network?: string; contractId?: string } = {},
  envOverrides: Record<string, string | undefined> = {}
): Promise<{ output: string; exitCode: number | undefined }> {
  const lines: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;

  console.log = (...args: unknown[]) => lines.push(args.join(" "));
  console.error = (...args: unknown[]) => lines.push(args.join(" "));

  let exitCode: number | undefined;
  const mockExit = vi
    .spyOn(process, "exit")
    .mockImplementation((code?: number | string | null | undefined) => {
      exitCode = typeof code === "number" ? code : undefined;
      throw new Error(`process.exit(${code})`);
    });

  // Apply env overrides
  const savedEnv: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    savedEnv[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }

  try {
    await runReclaimAction(opts, { network: "testnet", ...globalOpts });
  } catch {
    // Absorb process.exit throws
  } finally {
    console.log = originalLog;
    console.error = originalError;
    mockExit.mockRestore();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }

  return { output: lines.join("\n"), exitCode };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("reclaim command — #511", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── test_reclaim_success ───────────────────────────────────────────────────

  it("test_reclaim_success: shows tx hash and amount on success", async () => {
    mockReclaimFn.mockResolvedValue({ txHash: "abc123txhash", amount: 500n });

    const { output, exitCode } = await captureReclaim(
      { secretKey: "SADMIN_SECRET_KEY" },
      { contractId: "CTEST123" }
    );

    expect(exitCode).toBeUndefined(); // no error exit
    expect(output).toContain("abc123txhash");
    expect(output).toContain("500");
    expect(mockReclaimFn).toHaveBeenCalledWith("SADMIN_SECRET_KEY");
  });

  it("test_reclaim_success: passes the contract id to createAirdropClient", async () => {
    mockReclaimFn.mockResolvedValue({ txHash: "txhash99", amount: 100n });

    await captureReclaim(
      { secretKey: "SADMIN" },
      { contractId: "CTEST_CONTRACT_456" }
    );

    expect(mockCreateAirdropClient).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: "CTEST_CONTRACT_456" })
    );
  });

  // ── test_reclaim_missing_contract_id ──────────────────────────────────────

  it("test_reclaim_missing_contract_id: errors when contract ID is absent", async () => {
    const { output, exitCode } = await captureReclaim(
      { secretKey: "SADMIN" },
      {},
      { AIRDROP_CONTRACT_ID: undefined }
    );

    expect(exitCode).toBe(1);
    expect(output).toMatch(/contract.id.*required/i);
    expect(mockReclaimFn).not.toHaveBeenCalled();
  });

  it("test_reclaim_missing_contract_id: picks up contract ID from env", async () => {
    mockReclaimFn.mockResolvedValue({ txHash: "envtxhash", amount: 999n });

    const { exitCode } = await captureReclaim(
      { secretKey: "SADMIN" },
      {},
      { AIRDROP_CONTRACT_ID: "CENV_CONTRACT" }
    );

    expect(exitCode).toBeUndefined();
    expect(mockCreateAirdropClient).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: "CENV_CONTRACT" })
    );
  });

  // ── test_reclaim_missing_secret_key ───────────────────────────────────────

  it("test_reclaim_missing_secret_key: errors when secret key is absent", async () => {
    const { output, exitCode } = await captureReclaim(
      {},
      { contractId: "CTEST123" },
      { STELLAR_SECRET_KEY: undefined }
    );

    expect(exitCode).toBe(1);
    expect(output).toMatch(/secret.key.*required/i);
    expect(mockReclaimFn).not.toHaveBeenCalled();
  });

  it("test_reclaim_missing_secret_key: picks up secret key from env", async () => {
    mockReclaimFn.mockResolvedValue({ txHash: "envkeyhash", amount: 77n });

    const { exitCode } = await captureReclaim(
      {},
      { contractId: "CTEST123" },
      { STELLAR_SECRET_KEY: "SENV_SECRET" }
    );

    expect(exitCode).toBeUndefined();
    expect(mockReclaimFn).toHaveBeenCalledWith("SENV_SECRET");
  });

  // ── test_reclaim_contract_error ───────────────────────────────────────────

  it("test_reclaim_contract_error: shows friendly message for NotYetExpired (code 7)", async () => {
    // Import AirdropContractError from the mock
    const { AirdropContractError } = await import("@soroban-merkle-airdrop/sdk");
    mockReclaimFn.mockRejectedValue(new AirdropContractError(7));

    const { output, exitCode } = await captureReclaim(
      { secretKey: "SADMIN" },
      { contractId: "CTEST123" }
    );

    expect(exitCode).toBe(1);
    expect(output).toMatch(/expiration|expired|not yet/i);
    // Should NOT be the raw error code
    expect(output).not.toContain("code 7");
  });

  it("test_reclaim_contract_error: propagates generic errors unchanged", async () => {
    mockReclaimFn.mockRejectedValue(new Error("RPC connection refused"));

    const { output, exitCode } = await captureReclaim(
      { secretKey: "SADMIN" },
      { contractId: "CTEST123" }
    );

    expect(exitCode).toBe(1);
    expect(output).toContain("RPC connection refused");
  });
});
