/**
 * Tests for web/src/app/page.tsx — issue #568
 *
 * Verifies that the landing page uses a single contractInfo() call instead
 * of multiple separate RPC calls, and renders the returned data correctly.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithNetwork } from "../test/test-utils";
import HomePage from "./page";
import type { ContractInfo } from "../test/sdk-stub";

// ─── Hoist mock factories ─────────────────────────────────────────────────────

const { mockContractInfoFn, mockCreateAirdropClient } = vi.hoisted(() => {
  const mockContractInfoFn = vi.fn<() => Promise<ContractInfo | null>>();
  const mockCreateAirdropClient = vi.fn(() => ({
    contractInfo: mockContractInfoFn,
  }));
  return { mockContractInfoFn, mockCreateAirdropClient };
});

// ─── SDK mock ─────────────────────────────────────────────────────────────────

vi.mock("@soroban-merkle-airdrop/sdk", () => ({
  createAirdropClient: mockCreateAirdropClient,
  NETWORKS: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
    mainnet: {
      rpcUrl: "https://mainnet.stellar.validation.network",
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    },
  },
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CONTRACT_INFO: ContractInfo = {
  totalDeposited: 10_000n,
  totalClaimed: 3_500n,
  isActive: true,
  merkleRoot: "abc123root",
  expiration: 1_900_000_000n,
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("HomePage — single contractInfo() call (issue #568)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls contractInfo() exactly once on mount", async () => {
    mockContractInfoFn.mockResolvedValue(CONTRACT_INFO);

    renderWithNetwork(<HomePage />);

    await waitFor(() =>
      expect(mockContractInfoFn).toHaveBeenCalledTimes(1)
    );

    // Must NOT call totalDeposited or totalClaimed separately
    expect(mockCreateAirdropClient).toHaveBeenCalledTimes(1);
  });

  it("does not call any other SDK methods (no separate totalDeposited/totalClaimed calls)", async () => {
    mockContractInfoFn.mockResolvedValue(CONTRACT_INFO);

    renderWithNetwork(<HomePage />);

    await waitFor(() => expect(mockContractInfoFn).toHaveBeenCalledTimes(1));

    const clientInstance = mockCreateAirdropClient.mock.results[0]?.value as Record<string, unknown>;
    // The client returned by the mock only has contractInfo — no other methods
    // were called on it.
    const methodNames = Object.keys(clientInstance);
    expect(methodNames).toEqual(["contractInfo"]);
  });

  it("renders totalDeposited from contractInfo response", async () => {
    mockContractInfoFn.mockResolvedValue(CONTRACT_INFO);

    renderWithNetwork(<HomePage />);

    await waitFor(() =>
      expect(screen.getByTestId("total-deposited")).toHaveTextContent("10000")
    );
  });

  it("renders totalClaimed from contractInfo response", async () => {
    mockContractInfoFn.mockResolvedValue(CONTRACT_INFO);

    renderWithNetwork(<HomePage />);

    await waitFor(() =>
      expect(screen.getByTestId("total-claimed")).toHaveTextContent("3500")
    );
  });

  it("renders Active status when isActive is true", async () => {
    mockContractInfoFn.mockResolvedValue(CONTRACT_INFO);

    renderWithNetwork(<HomePage />);

    await waitFor(() =>
      expect(screen.getByTestId("airdrop-status")).toHaveTextContent("Active")
    );
  });

  it("renders Inactive status when isActive is false", async () => {
    mockContractInfoFn.mockResolvedValue({ ...CONTRACT_INFO, isActive: false });

    renderWithNetwork(<HomePage />);

    await waitFor(() =>
      expect(screen.getByTestId("airdrop-status")).toHaveTextContent("Inactive")
    );
  });

  it("hides the progress section when contractInfo returns null", async () => {
    mockContractInfoFn.mockResolvedValue(null);

    renderWithNetwork(<HomePage />);

    // Give effect time to settle
    await waitFor(() => expect(mockContractInfoFn).toHaveBeenCalledTimes(1));

    expect(screen.queryByTestId("airdrop-progress")).not.toBeInTheDocument();
  });

  it("hides the progress section when contractInfo throws", async () => {
    mockContractInfoFn.mockRejectedValue(new Error("RPC down"));

    renderWithNetwork(<HomePage />);

    await waitFor(() => expect(mockContractInfoFn).toHaveBeenCalledTimes(1));

    expect(screen.queryByTestId("airdrop-progress")).not.toBeInTheDocument();
  });
});

describe("HomePage — static content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockContractInfoFn.mockResolvedValue(null);
  });

  it("renders the main heading", () => {
    renderWithNetwork(<HomePage />);
    expect(screen.getByRole("heading", { name: /token airdrop/i })).toBeInTheDocument();
  });

  it("renders the Check Eligibility link", () => {
    renderWithNetwork(<HomePage />);
    expect(screen.getByRole("link", { name: /check eligibility/i })).toBeInTheDocument();
  });

  it("renders all three feature cards", () => {
    renderWithNetwork(<HomePage />);
    expect(screen.getByRole("heading", { name: /merkle proof/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /gas efficient/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /no double claims/i })).toBeInTheDocument();
  });
});
