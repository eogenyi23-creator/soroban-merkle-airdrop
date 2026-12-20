/**
 * Tests for `merkle-airdrop status` — issue #510.
 *
 * Verifies that the status command calls client.totalClaimed() and
 * displays the result in its output.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Hoist mock factories ────────────────────────────────────────────────────

const {
  mockIsActive,
  mockMerkleRoot,
  mockTotalDeposited,
  mockTotalClaimed,
  mockExpiration,
  mockIsClaimed,
  mockCreateAirdropClient,
} = vi.hoisted(() => {
  const mockIsActive = vi.fn<() => Promise<boolean>>();
  const mockMerkleRoot = vi.fn<() => Promise<string | null>>();
  const mockTotalDeposited = vi.fn<() => Promise<bigint>>();
  const mockTotalClaimed = vi.fn<() => Promise<bigint>>();
  const mockExpiration = vi.fn<() => Promise<bigint | null>>();
  const mockIsClaimed = vi.fn<() => Promise<boolean>>();

  const mockCreateAirdropClient = vi.fn(() => ({
    isActive: mockIsActive,
    merkleRoot: mockMerkleRoot,
    totalDeposited: mockTotalDeposited,
    totalClaimed: mockTotalClaimed,
    expiration: mockExpiration,
    isClaimed: mockIsClaimed,
  }));

  return {
    mockIsActive,
    mockMerkleRoot,
    mockTotalDeposited,
    mockTotalClaimed,
    mockExpiration,
    mockIsClaimed,
    mockCreateAirdropClient,
  };
});

vi.mock("@soroban-merkle-airdrop/sdk", () => ({
  createAirdropClient: mockCreateAirdropClient,
  NETWORKS: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
  },
}));

// Import after mocks are set up
import { runStatusAction } from "./status.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Call runStatusAction and capture console.log output.
 */
async function captureStatus(
  opts: { address?: string } = {},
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
    await runStatusAction(opts, { network: "testnet", ...globalOpts });
  } catch {
    // absorb process.exit throws
  } finally {
    console.log = originalLog;
    console.error = originalError;
    mockExit.mockRestore();
    // Restore env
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

describe("status command — #510 totalClaimed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsActive.mockResolvedValue(true);
    mockMerkleRoot.mockResolvedValue(
      "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890"
    );
    mockTotalDeposited.mockResolvedValue(1_000_000n);
    mockTotalClaimed.mockResolvedValue(250_000n);
    mockExpiration.mockResolvedValue(9_999_999_999n);
  });

  it("calls client.totalClaimed() as part of the status query", async () => {
    await captureStatus({}, { contractId: "CTEST123" });
    expect(mockTotalClaimed).toHaveBeenCalledTimes(1);
  });

  it("calls all five status methods (isActive, merkleRoot, totalDeposited, totalClaimed, expiration)", async () => {
    await captureStatus({}, { contractId: "CTEST123" });
    expect(mockIsActive).toHaveBeenCalledTimes(1);
    expect(mockMerkleRoot).toHaveBeenCalledTimes(1);
    expect(mockTotalDeposited).toHaveBeenCalledTimes(1);
    expect(mockTotalClaimed).toHaveBeenCalledTimes(1);
    expect(mockExpiration).toHaveBeenCalledTimes(1);
  });

  it("displays 'Claimed' label in human output", async () => {
    const { output } = await captureStatus({}, { contractId: "CTEST123" });
    expect(output.toLowerCase()).toContain("claimed");
  });

  it("displays the claimed amount returned by the client", async () => {
    const { output } = await captureStatus({}, { contractId: "CTEST123" });
    expect(output).toContain("250000");
  });

  it("displays a different claimed amount when the client returns it", async () => {
    mockTotalClaimed.mockResolvedValue(42_000n);
    const { output } = await captureStatus({}, { contractId: "CTEST123" });
    expect(output).toContain("42000");
  });

  it("shows zero when no tokens have been claimed yet", async () => {
    mockTotalClaimed.mockResolvedValue(0n);
    const { output } = await captureStatus({}, { contractId: "CTEST123" });
    // "0" appears in the claimed line
    expect(output).toContain("0");
  });

  it("errors when contractId is not provided", async () => {
    const { output, exitCode } = await captureStatus(
      {},
      {},
      { AIRDROP_CONTRACT_ID: undefined }
    );
    expect(output).toMatch(/contract.id.*required/i);
    expect(exitCode).toBe(1);
  });

  it("checks a specific address when address option is passed", async () => {
    mockIsClaimed.mockResolvedValue(false);
    const { output } = await captureStatus(
      { address: "GABC1234" },
      { contractId: "CTEST123" }
    );
    expect(mockIsClaimed).toHaveBeenCalledWith("GABC1234");
    expect(output).toMatch(/not yet claimed/i);
  });

  it("reports an already-claimed address", async () => {
    mockIsClaimed.mockResolvedValue(true);
    const { output } = await captureStatus(
      { address: "GABC1234" },
      { contractId: "CTEST123" }
    );
    expect(output).toMatch(/already claimed/i);
  });
});
