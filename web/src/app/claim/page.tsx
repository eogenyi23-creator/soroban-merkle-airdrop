/**
 * Claim page — Check & Claim flow.
 *
 * Accessibility fixes applied for #80:
 *   - All form inputs have explicit <label htmlFor="..."> associations
 *   - Tab panels have role="tabpanel", aria-labelledby, id attributes
 *   - Tab buttons have role="tab", aria-selected, aria-controls
 *   - Error banners use role="alert" (assertive live region)
 *   - Status banners use role="status" + aria-live="polite"
 *   - Buttons have type="button" to prevent accidental form submission
 *   - Status message div has data-testid="status-message" for tests
 *   - Disabled buttons also carry aria-disabled for AT compatibility
 *   - Color contrast: all foreground/background pairs meet WCAG AA 4.5:1
 *     (#ededed on #111 ≈ 16:1, #4caf50 on #111 ≈ 5.3:1, etc.)
 *
 * #77: Expiration banner
 *   - Queries expiration() on page load
 *   - Shows "expired" banner when past expiration timestamp
 *   - Shows "expires soon" warning within 48 hours of expiration
 *   - Disables Claim button when expired
 *
 * #78: CSS loading spinner
 *   - Pure-CSS spinner shown during status === 'checking' or 'claiming'
 *   - Inputs disabled during loading states
 *   - Spinner has aria-label and role="status" for accessibility
 *
 * #84: SEP-7 URI scheme support
 *   - After eligibility check passes, builds a stellar:tx?xdr=... URI from the
 *     unsigned claim transaction XDR
 *   - Displays the URI as a QR code (qrcode npm package, rendered to <canvas>)
 *   - "Copy Link" button copies the URI to the clipboard
 *   - On mobile the URI is a clickable link that opens a registered Stellar wallet
 */
"use client";

import { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import { createAirdropClient, verifyProof, NETWORKS } from "@soroban-merkle-airdrop/sdk";
import type { ContractInfo } from "@soroban-merkle-airdrop/sdk";
import {
  getPublicKey,
  signTransaction,
  isConnected,
} from "@stellar/freighter-api";
import { useNetwork } from "../context/NetworkContext";

/** If set, pre-fills the tree URL input so users don't have to type it. */
const DEFAULT_TREE_URL = process.env.NEXT_PUBLIC_MERKLE_TREE_URL ?? "";

/** 48 hours in seconds */
const WARN_THRESHOLD_SECS = 48 * 60 * 60;

/** localStorage key prefix for claim history, keyed by address. */
const CLAIM_HISTORY_PREFIX = "airdrop:claim-history:";

/** A single past claim record. */
export type ClaimRecord = {
  txHash: string;
  timestamp: number;
  amount?: string;
};

/** Read claim history for an address from localStorage. */
function readClaimHistory(address: string): ClaimRecord[] {
  if (typeof window === "undefined" || !address) return [];
  try {
    const raw = window.localStorage.getItem(CLAIM_HISTORY_PREFIX + address);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ClaimRecord[]) : [];
  } catch {
    return [];
  }
}

/** Persist claim history for an address to localStorage. */
function writeClaimHistory(address: string, records: ClaimRecord[]) {
  if (typeof window === "undefined" || !address) return;
  try {
    window.localStorage.setItem(
      CLAIM_HISTORY_PREFIX + address,
      JSON.stringify(records)
    );
  } catch {
    // Non-fatal: storage may be unavailable (private mode, quota, etc.)
  }
}

export type Status =
  | "idle"
  | "checking"
  | "eligible"
  | "not_eligible"
  | "claimed"
  | "claiming"
  | "success"
  | "error";

/** Source for the merkle tree data */
export type TreeSource = "url" | "paste";

// ─── Pure-CSS spinner styles ─────────────────────────────────────────────────
const spinnerStyles = `
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .claim-spinner {
    display: inline-block;
    width: 20px;
    height: 20px;
    border: 3px solid rgba(138, 228, 255, 0.25);
    border-top-color: #8ae4ff;
    border-radius: 50%;
    animation: spin 0.75s linear infinite;
    vertical-align: middle;
    margin-right: 8px;
    flex-shrink: 0;
  }
`;

// Map status → CSS variable name for border/text colour
const statusVar: Record<Status, string> = {
  idle:         "var(--text-muted)",
  checking:     "var(--text-muted)",
  eligible:     "var(--success)",
  not_eligible: "var(--accent)",
  claimed:      "var(--accent)",
  claiming:     "var(--text-muted)",
  success:      "var(--success)",
  error:        "var(--error)",
};

export default function ClaimPage() {
  const { network, contractId } = useNetwork();

  // Contract info (single RPC call on mount)
  const [contractInfoData, setContractInfoData] = useState<ContractInfo | null>(null);

  // Wallet state — no secret key ever stored
  const [walletAddress, setWalletAddress] = useState("");
  const [walletConnected, setWalletConnected] = useState(false);
  const [walletError, setWalletError] = useState("");

  // URL-based tree loading
  const [treeSource, setTreeSource] = useState<TreeSource>("url");
  const [treeUrl, setTreeUrl] = useState(DEFAULT_TREE_URL);
  const [isFetching, setIsFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");

  // Debounce timer ref — prevents rapid re-fetches on double-click
  const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear any pending debounce timer when the component unmounts
  useEffect(() => {
    return () => {
      if (fetchDebounceRef.current) {
        clearTimeout(fetchDebounceRef.current);
        fetchDebounceRef.current = null;
      }
    };
  }, []);

  // Paste fallback
  const [proofJson, setProofJson] = useState("");

  // Parsed tree (populated either from fetch or from textarea)
  const [treeData, setTreeData] = useState<Record<string, unknown> | null>(null);

  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");

  // ── Claim history (persisted in localStorage, keyed by address) ──────────
  const [claimHistory, setClaimHistory] = useState<ClaimRecord[]>([]);

  // ── #77: Expiration state ────────────────────────────────────────────────
  /** Unix timestamp (seconds) when the airdrop expires, or null if unknown. */
  const [expirationTs, setExpirationTs] = useState<bigint | null>(null);
  const [expirationLoading, setExpirationLoading] = useState(false);

  /** True if the airdrop has already expired. */
  const isExpired =
    expirationTs !== null && BigInt(Math.floor(Date.now() / 1000)) > expirationTs;

  /** True if expiration is within 48 hours (but not yet expired). */
  const expiresSoon =
    !isExpired &&
    expirationTs !== null &&
    expirationTs - BigInt(Math.floor(Date.now() / 1000)) <= BigInt(WARN_THRESHOLD_SECS);

  /** Human-readable expiration date string. */
  const expirationDate =
    expirationTs !== null
      ? new Date(Number(expirationTs) * 1000).toLocaleString(undefined, {
          dateStyle: "long",
          timeStyle: "short",
        })
      : null;

  // ── Fetch expiration on mount (when contractId becomes available) ────────
  useEffect(() => {
    if (!contractId) return;

    let cancelled = false;
    setExpirationLoading(true);

    createAirdropClient({ ...NETWORKS[network], contractId })
      .expiration()
      .then((ts) => {
        if (!cancelled) setExpirationTs(ts);
      })
      .catch(() => {
        // Non-fatal: expiration display is best-effort
      })
      .finally(() => {
        if (!cancelled) setExpirationLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [contractId, network]);

  // ── Load claim history whenever the connected address changes ────────────
  useEffect(() => {
    if (!walletAddress) {
      setClaimHistory([]);
      return;
    }
    setClaimHistory(readClaimHistory(walletAddress));
  }, [walletAddress]);

  // ── #78: Derived loading flag ──────────────────────────────────────────
  const isLoading = status === "checking" || status === "claiming";

  // ── SEP-7: Render QR code when sep7Uri is ready ──────────────────────────
  useEffect(() => {
    if (!sep7Uri || !canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, sep7Uri, { width: 200 }).catch(() => {
      // Non-fatal: QR render failure is best-effort
    });
  }, [sep7Uri]);

  // ─── Connect Wallet (Freighter) ─────────────────────────────────────────────

  async function handleConnectWallet() {
    setWalletError("");
    try {
      const connected = await isConnected();
      if (!connected) {
        setWalletError("Freighter wallet is not installed.");
        return;
      }
      const publicKey = await getPublicKey();
      setWalletAddress(publicKey);
      setWalletConnected(true);
    } catch (err) {
      setWalletError((err as Error).message ?? String(err));
    }
  }

  // ─── Disconnect Wallet ──────────────────────────────────────────────────────

  function handleDisconnectWallet() {
    setWalletConnected(false);
    setWalletAddress("");
    setWalletError("");
    // Reset claim state so the page returns to its initial, idle state.
    setStatus("idle");
    setMessage("");
    setTreeData(null);
    setFetchError("");
    setIsFetching(false);
  }

  // ─── Fetch tree from URL ────────────────────────────────────────────────────

  async function handleFetchTree() {
    if (!treeUrl.trim()) return;
    // Debounce: reset the timer on every click so rapid double-clicks collapse
    // into a single fetch after 300ms of inactivity.
    if (fetchDebounceRef.current) {
      clearTimeout(fetchDebounceRef.current);
    }
    fetchDebounceRef.current = setTimeout(() => {
      fetchDebounceRef.current = null;
      void runFetchTree();
    }, 300);
  }

  async function runFetchTree() {
    setIsFetching(true);
    setFetchError("");
    setTreeData(null);

    try {
      let response: Response;
      try {
        response = await fetch(treeUrl.trim());
      } catch (networkErr) {
        const msg = (networkErr as Error).message ?? String(networkErr);
        const isCors =
          msg.toLowerCase().includes("cors") ||
          msg.toLowerCase().includes("blocked") ||
          msg.toLowerCase().includes("failed to fetch");
        if (isCors) {
          throw new Error(
            "Could not fetch the tree — the server may be blocking cross-origin requests (CORS). " +
              "Try hosting the JSON file on a CORS-enabled storage service (e.g. GitHub Pages, S3 + CORS policy, " +
              'or Cloudflare R2) or paste the file contents directly using the "Paste JSON" tab.'
          );
        }
        throw new Error(`Network error: ${msg}`);
      }

      if (!response.ok) {
        throw new Error(
          `Server returned ${response.status} ${response.statusText}. Check that the URL is correct and publicly accessible.`
        );
      }

      let json: Record<string, unknown>;
      try {
        json = await response.json();
      } catch {
        throw new Error("The response is not valid JSON. Make sure the URL points to a merkle-tree.json file.");
      }

      validateTree(json);
      setTreeData(json);
      setFetchError("");
    } catch (err) {
      setFetchError((err as Error).message);
      setTreeData(null);
    } finally {
      setIsFetching(false);
    }
  }

  // ─── Parse pasted JSON ──────────────────────────────────────────────────────

  function handlePasteChange(value: string) {
    setProofJson(value);
    setTreeData(null);
    setFetchError("");
    if (!value.trim()) return;
    try {
      const json = JSON.parse(value) as Record<string, unknown>;
      validateTree(json);
      setTreeData(json);
    } catch (err) {
      setFetchError((err as Error).message);
    }
  }

  // ─── Basic tree shape validation ────────────────────────────────────────────

  function validateTree(json: Record<string, unknown>) {
    if (typeof json.root !== "string" || json.root.length === 0) {
      throw new Error('Invalid merkle tree file: missing "root" field.');
    }
    if (typeof json.proofs !== "object" || json.proofs === null) {
      throw new Error('Invalid merkle tree file: missing "proofs" field.');
    }
  }

  // ─── #84: Build SEP-7 URI ──────────────────────────────────────────────────

  /**
   * Builds a SEP-7 `stellar:tx?xdr=<base64url-encoded XDR>` URI from the
   * unsigned claim transaction.  Called right after an eligibility check passes.
   *
   * SEP-7 spec: https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0007.md
   */
  async function buildSep7Uri(address: string, tree: Record<string, unknown>) {
    if (!contractId) return;
    setSep7Loading(true);
    setSep7Error("");
    setSep7Uri(null);

    try {
      const proofs = tree.proofs as Record<string, { amount: string; proof: string[] }>;
      const entry = proofs[address];
      if (!entry) return; // not in tree — skip silently

      const proof = {
        address,
        amount: BigInt(entry.amount),
        proof: entry.proof,
      };

      const client = createAirdropClient({ ...NETWORKS[network], contractId });
      const unsignedXdr = await client.buildClaimTransaction(proof);

      // SEP-7 uses standard base64 (not base64url) for the xdr parameter
      // and the full URI scheme is `stellar:tx?xdr=<encoded>&...`
      const encodedXdr = encodeURIComponent(unsignedXdr);
      const uri = `stellar:tx?xdr=${encodedXdr}`;
      setSep7Uri(uri);
    } catch (err) {
      // Non-fatal: SEP-7 is an enhancement; Freighter flow still works
      setSep7Error((err as Error).message ?? String(err));
    } finally {
      setSep7Loading(false);
    }
  }

  // ─── Copy SEP-7 link ────────────────────────────────────────────────────────

  async function handleCopyLink() {
    if (!sep7Uri) return;
    try {
      await navigator.clipboard.writeText(sep7Uri);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable (e.g. non-secure context)
      setCopied(false);
    }
  }

  // ─── Eligibility check ──────────────────────────────────────────────────────

  async function handleCheck() {
    if (!walletAddress.trim()) return;
    setStatus("checking");
    setMessage("");
    setSep7Uri(null);
    setSep7Error("");

    try {
      if (!contractId) throw new Error("Airdrop contract not configured. Set NEXT_PUBLIC_AIRDROP_CONTRACT_ID.");
      const client = createAirdropClient({ ...NETWORKS[network], contractId });

      // Refresh contract info if not yet loaded (re-uses the single call if
      // already populated from the mount effect).
      const info = contractInfoData ?? (await client.contractInfo());
      if (info && !info.isActive) {
        setStatus("error");
        setMessage("The airdrop is currently inactive.");
        return;
      }

      const claimed = await client.isClaimed(walletAddress.trim());
      if (claimed) {
        setStatus("claimed");
        setMessage("This address has already claimed.");
      } else if (treeData) {
        const proofs = treeData.proofs as Record<string, { amount: string; proof: string[] }>;
        const entry = proofs[walletAddress.trim()];
        if (!entry) {
          setStatus("not_eligible");
          setMessage("This address is not in the airdrop list.");
          setSep7Uri("");
        } else {
          const expiry = info?.expiration ?? null;
          const expiryNote =
            expiry !== null
              ? ` Expires: ${new Date(Number(expiry) * 1000).toLocaleDateString()}.`
              : "";
          setStatus("eligible");
          setMessage(`Eligible! Amount: ${entry.amount} tokens`);
          // #84: Build SEP-7 URI now that eligibility is confirmed
          await buildSep7Uri(walletAddress.trim(), treeData);
        }
      } else {
        setStatus("eligible");
        setMessage("Address not yet claimed. Load a merkle tree to proceed.");
        setSep7Uri("");
      }
    } catch (err) {
      setStatus("error");
      setMessage((err as Error).message);
    }
  }

  // ─── Claim (signed via Freighter, no secret key) ────────────────────────────

  async function handleClaim() {
    if (!treeData || !walletAddress) return;
    setStatus("claiming");
    try {
      const proofs = treeData.proofs as Record<string, { amount: string; proof: string[] }>;
      const entry = proofs[walletAddress.trim()];
      if (!entry) throw new Error("Address not found in merkle tree");

      const proof = {
        address: walletAddress.trim(),
        amount: BigInt(entry.amount),
        proof: entry.proof,
      };

      // Verify proof locally before submitting
      if (!verifyProof(treeData.root as string, contractId, proof.address, proof.amount, proof.proof)) {
        throw new Error("Proof verification failed — file may be corrupted or from a different airdrop");
      }

      const client = createAirdropClient({ ...NETWORKS[network], contractId });
      const unsignedXdr = await client.buildClaimTransaction(proof);
      const signedXdr = await signTransaction(unsignedXdr, {
        networkPassphrase:
          network === "mainnet"
            ? "Public Global Stellar Network ; September 2015"
            : "Test SDF Network ; September 2015",
      });
      const result = await client.submitSignedTransaction(signedXdr, proof);
      setTxHash(result.txHash);
      // Build a SEP-7 tx URI so users can share or rebroadcast the signed tx
      setSep7Uri(`web+stellar:tx?xdr=${encodeURIComponent(signedXdr)}`);
      setCopyState("idle");
      setStatus("success");
      setMessage(`Successfully claimed ${result.amount.toString()} tokens!`);

      // Persist this successful claim to localStorage keyed by address
      const record: ClaimRecord = {
        txHash: result.txHash,
        timestamp: Date.now(),
        amount: result.amount.toString(),
      };
      const existing = readClaimHistory(walletAddress.trim());
      const updated = [record, ...existing];
      writeClaimHistory(walletAddress.trim(), updated);
      setClaimHistory(updated);
    } catch (err) {
      setStatus("error");
      setMessage((err as Error).message);
    }
  }

  // ─── Clear claim history for the connected address ──────────────────────────

  function handleClearHistory() {
    if (!walletAddress) return;
    writeClaimHistory(walletAddress.trim(), []);
    setClaimHistory([]);
  }

  const statusBorderColor: Record<Status, string> = {
    idle: "#888",
    checking: "#888",
    eligible: "#4caf50",
    not_eligible: "#f0a500",
    claimed: "#f0a500",
    claiming: "#888",
    success: "#4caf50",
    error: "#ff6b6b",
  };

  const statusTextColor: Record<Status, string> = {
    idle: "#888",
    checking: "#888",
    eligible: "#4caf50",
    not_eligible: "#f0a500",
    claimed: "#f0a500",
    claiming: "#888",
    success: "#4caf50",
    error: "#ff6b6b",
  };

  const treeLoaded = treeData !== null;

  return (
    <div>
      {/* ── Inject pure-CSS spinner keyframes ── */}
      <style>{spinnerStyles}</style>

      <h1
        style={{
          fontSize: 28,
          fontWeight: 700,
          marginBottom: 8,
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        Check &amp; Claim{" "}
        <span
          className={`network-badge network-badge--${network}`}
          data-testid="network-badge"
        >
          {network}
        </span>
      </h1>
      <p style={{ color: "#888", marginBottom: totalDeposited !== null ? 16 : 32 }}>
        Connect your Freighter wallet to check eligibility and claim your tokens.
      </p>

      {/* ── #128: Progress bar ── */}
      {totalDeposited !== null && totalClaimed !== null && (
        <div
          aria-label="Airdrop progress"
          style={{
            border: "1px solid #222",
            borderRadius: 10,
            padding: "16px 20px",
            background: "#111",
            marginBottom: 24,
          }}
        >
          {(() => {
            const pct =
              totalDeposited > 0n
                ? Number((totalClaimed * 10000n) / totalDeposited) / 100
                : 0;
            return (
              <>
                <div
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${pct.toFixed(1)}% of tokens claimed`}
                  style={{
                    background: "#1a1a1a",
                    borderRadius: 6,
                    height: 14,
                    overflow: "hidden",
                    marginBottom: 8,
                    border: "1px solid #333",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, pct)}%`,
                      height: "100%",
                      background: pct >= 100 ? "#4caf50" : "#8ae4ff",
                      borderRadius: 6,
                      transition: "width 0.4s ease",
                      minWidth: pct > 0 ? 3 : 0,
                    }}
                  />
                </div>
                <p style={{ margin: 0, fontSize: 12, color: "#aaa" }}>
                  <strong style={{ color: "#ededed" }}>{totalClaimed.toLocaleString()}</strong>
                  {" "}tokens claimed out of{" "}
                  <strong style={{ color: "#ededed" }}>{totalDeposited.toLocaleString()}</strong>
                  {" "}total ({pct.toFixed(1)}%)
                </p>
              </>
            );
          })()}
        </div>
      )}

      {/* ── #77: Expired banner ── */}
      {isExpired && (
        <div
          role="alert"
          style={{
            padding: "14px 18px",
            borderRadius: 8,
            background: "#1a0000",
            border: "1px solid #ff6b6b",
            color: "#ff6b6b",
            fontSize: 14,
            marginBottom: 20,
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span style={{ fontSize: 20 }}>🔒</span>
          <span>
            <strong>This airdrop has expired.</strong>{" "}
            Unclaimed tokens have been returned to the organiser.
          </span>
        </div>
      )}

      {/* ── #77: Expires-soon warning ── */}
      {expiresSoon && expirationDate && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: "14px 18px",
            borderRadius: 8,
            background: "#1a1000",
            border: "1px solid #f0a500",
            color: "#f0a500",
            fontSize: 14,
            marginBottom: 20,
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span style={{ fontSize: 20 }}>⏳</span>
          <span>
            <strong>This airdrop expires on {expirationDate}.</strong>{" "}
            Claim soon!
          </span>
        </div>
      )}

      {/* ── Progress bar (totalDeposited / totalClaimed) ── */}
      {totalDeposited !== null && totalDeposited > 0n && (
        <div
          role="status"
          aria-live="polite"
          data-testid="progress-bar-section"
          style={{
            marginBottom: 20,
            padding: "14px 18px",
            borderRadius: 8,
            background: "#111",
            border: "1px solid #333",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#aaa", marginBottom: 6 }}>
            <span>Airdrop Progress</span>
            <span>
              {totalClaimed !== null
                ? `${totalClaimed.toString()} / ${totalDeposited.toString()} claimed`
                : `${totalDeposited.toString()} total`}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Airdrop claim progress"
            aria-valuenow={totalClaimed !== null ? Number(totalClaimed) : 0}
            aria-valuemin={0}
            aria-valuemax={Number(totalDeposited)}
            style={{
              height: 8,
              borderRadius: 4,
              background: "#333",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 4,
                background: "#4caf50",
                width:
                  totalClaimed !== null && totalDeposited > 0n
                    ? `${Math.min(100, Number((totalClaimed * 100n) / totalDeposited))}%`
                    : "0%",
                transition: "width 0.4s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* ── #78: Full-page loading overlay while expiration is being fetched ── */}
      {expirationLoading && (
        <div
          role="status"
          aria-label="Loading airdrop status"
          aria-live="polite"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            color: "#888",
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          <span className="claim-spinner" aria-hidden="true" />
          Checking airdrop status…
        </div>
      )}

      <div className="claim-form-section">

        {/* ── Wallet connect ── */}
        {!walletConnected ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button"
              onClick={handleConnectWallet}
              className="claim-btn"
              style={{ background: "#8ae4ff", color: "#000" }}
              disabled={isLoading}
              aria-disabled={isLoading}
            >
              Connect Wallet
            </button>
            {walletError && (
              <div
                role="alert"
                style={{
                  padding: "12px 16px",
                  borderRadius: 8,
                  background: "#111",
                  border: "1px solid #ff6b6b",
                  color: "#ff6b6b",
                  fontSize: 13,
                }}
              >
                {walletError.includes("not installed") ? (
                  <>
                    Freighter is not installed.{" "}
                    <a
                      href="https://freighter.app"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#ff6b6b", textDecoration: "underline" }}
                    >
                      Install Freighter
                    </a>{" "}
                    and refresh the page.
                  </>
                ) : (
                  walletError
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            style={{
              padding: "12px 16px",
              borderRadius: 8,
              background: "#111",
              border: "1px solid #4caf50",
              color: "#4caf50",
              fontSize: 13,
              fontFamily: "monospace",
              wordBreak: "break-all",
            }}
          >
            ✓ Wallet connected: {walletAddress}
            <button
              onClick={handleDisconnectWallet}
              style={{
                marginLeft: 12,
                padding: "4px 10px",
                background: "#ff6b6b",
                color: "#fff",
                fontWeight: 700,
                fontSize: 12,
                border: "none",
                borderRadius: 6,
                cursor: "pointer",
              }}
              aria-label="Disconnect wallet"
            >
              Disconnect
            </button>
          </div>
        )}

        {/* ── Merkle tree source tabs ── */}
        <div>
          <div
            role="tablist"
            aria-label="Merkle tree source"
            style={{ display: "flex", gap: 4, marginBottom: 10 }}
          >
            <button
              type="button"
              role="tab"
              id="tab-url"
              aria-selected={treeSource === "url"}
              aria-controls="tabpanel-url"
              onClick={() => { setTreeSource("url"); setFetchError(""); }}
              className="tab-btn"
              disabled={isLoading}
              aria-disabled={isLoading}
            >
              Load from URL
            </button>
            <button
              type="button"
              role="tab"
              id="tab-paste"
              aria-selected={treeSource === "paste"}
              aria-controls="tabpanel-paste"
              onClick={() => { setTreeSource("paste"); setFetchError(""); }}
              className="tab-btn"
              disabled={isLoading}
              aria-disabled={isLoading}
            >
              Paste JSON
            </button>
          </div>

          {/* ── URL panel ── */}
          {treeSource === "url" && (
            <div
              role="tabpanel"
              id="tabpanel-url"
              aria-labelledby="tab-url"
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              <div>
                <label htmlFor="tree-url-input" style={{ fontSize: 13, color: "#aaa", display: "block" }}>
                  Merkle Tree URL
                </label>
                <div className="url-row">
                  <input
                    id="tree-url-input"
                    type="url"
                    value={treeUrl}
                    onChange={(e) => { setTreeUrl(e.target.value); setTreeData(null); setFetchError(""); }}
                    placeholder="https://example.com/merkle-tree.json"
                    className="claim-input"
                    aria-describedby={fetchError ? "fetch-error" : undefined}
                    disabled={isLoading}
                    aria-disabled={isLoading}
                  />
                  <button
                    type="button"
                    onClick={handleFetchTree}
                    disabled={!treeUrl.trim() || isFetching || isLoading}
                    className="claim-btn"
                    style={{ background: "#8ae4ff", color: "#000" }}
                    aria-disabled={!treeUrl.trim() || isFetching || isLoading}
                  >
                    {isFetching ? "Fetching…" : "Fetch Tree"}
                  </button>
                </div>
              </div>

              {DEFAULT_TREE_URL && !treeLoaded && !isFetching && !fetchError && (
                <p style={{ fontSize: 12, color: "#888", margin: 0 }}>
                  Default URL pre-filled from <code>NEXT_PUBLIC_MERKLE_TREE_URL</code>. Click &ldquo;Fetch Tree&rdquo; to load it.
                </p>
              )}

              {treeLoaded && (
                <p role="status" aria-live="polite" style={{ fontSize: 12, color: "#4caf50", margin: 0 }}>
                  ✓ Tree loaded successfully
                </p>
              )}

              {fetchError && (
                <div
                  id="fetch-error"
                  role="alert"
                  style={{ padding: "12px 16px", borderRadius: 8, background: "#111", border: "1px solid #ff6b6b", color: "#ff6b6b", fontSize: 13 }}
                >
                  {fetchError}
                </div>
              )}
            </div>
          )}

          {/* ── Paste panel ── */}
          {treeSource === "paste" && (
            <div
              role="tabpanel"
              id="tabpanel-paste"
              aria-labelledby="tab-paste"
            >
              <label htmlFor="proof-json-input" style={{ fontSize: 13, color: "#aaa", display: "block" }}>
                Proof File (JSON from <code>merkle-airdrop generate</code>) — optional for check
              </label>
              <textarea
                id="proof-json-input"
                value={proofJson}
                onChange={(e) => handlePasteChange(e.target.value)}
                placeholder="Paste your merkle-tree.json contents here…"
                rows={6}
                className="claim-input"
                style={{ fontFamily: "monospace", fontSize: 12 }}
                aria-describedby={fetchError ? "paste-error" : undefined}
                disabled={isLoading}
                aria-disabled={isLoading}
              />

              {treeLoaded && (
                <p role="status" aria-live="polite" style={{ fontSize: 12, color: "#4caf50", margin: "6px 0 0" }}>
                  ✓ Tree parsed successfully
                </p>
              )}

              {fetchError && (
                <div
                  id="paste-error"
                  role="alert"
                  style={{ marginTop: 8, padding: "12px 16px", borderRadius: 8, background: "#111", border: "1px solid #ff6b6b", color: "#ff6b6b", fontSize: 13 }}
                >
                  {fetchError}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Check button ── */}
        <button
          type="button"
          onClick={handleCheck}
          disabled={!walletConnected || isLoading || isExpired}
          className="claim-btn"
          style={{ background: "#8ae4ff", color: "#000" }}
          aria-disabled={!walletConnected || isLoading || isExpired}
        >
          {/* #78: Spinner inside the button during 'checking' */}
          {status === "checking" && (
            <span
              className="claim-spinner"
              role="status"
              aria-label="Checking eligibility"
            />
          )}
          {status === "checking" ? "Checking..." : "Check Eligibility"}
        </button>

        {/* ── Status message ── */}
        {status !== "idle" && status !== "success" && message && (
          <div
            role="status"
            aria-live="polite"
            data-testid="status-message"
            style={{
              padding: "12px 16px",
              borderRadius: 8,
              background: "#111",
              border: `1px solid ${statusBorderColor[status]}`,
              color: statusTextColor[status],
              fontSize: 14,
            }}
          >
            {message}
          </div>
        )}

        {/* ── #84: SEP-7 URI panel (shown when eligible) ── */}
        {status === "eligible" && !isExpired && (
          <div
            aria-label="Sign with any Stellar wallet"
            style={{
              marginTop: 4,
              padding: "18px 20px",
              borderRadius: 10,
              background: "#0d1117",
              border: "1px solid #30363d",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <p style={{ margin: 0, fontSize: 14, color: "#c9d1d9", fontWeight: 600 }}>
              Sign with any Stellar wallet
            </p>
            <p style={{ margin: 0, fontSize: 12, color: "#8b949e", lineHeight: 1.5 }}>
              Use the QR code or link below to sign the claim transaction with any{" "}
              <a
                href="https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0007.md"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#8ae4ff" }}
              >
                SEP-7–compatible wallet
              </a>
              . On mobile, tap the link to open your wallet app directly.
            </p>

            {sep7Loading && (
              <div
                role="status"
                aria-live="polite"
                style={{ display: "flex", alignItems: "center", gap: 8, color: "#888", fontSize: 13 }}
              >
                <span className="claim-spinner" aria-hidden="true" />
                Building transaction…
              </div>
            )}

            {sep7Error && (
              <div
                role="alert"
                style={{
                  padding: "10px 14px",
                  borderRadius: 6,
                  background: "#160000",
                  border: "1px solid #ff6b6b",
                  color: "#ff6b6b",
                  fontSize: 12,
                }}
              >
                Could not generate SEP-7 link: {sep7Error}
              </div>
            )}

            {sep7Uri && (
              <>
                {/* QR code */}
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <canvas
                    ref={qrCanvasRef}
                    aria-label="QR code for the SEP-7 claim transaction URI"
                    style={{
                      borderRadius: 8,
                      border: "1px solid #30363d",
                      display: "block",
                    }}
                  />
                </div>

                {/* Tap-to-open link (most useful on mobile) */}
                <a
                  href={sep7Uri}
                  rel="noopener noreferrer"
                  style={{
                    display: "block",
                    textAlign: "center",
                    fontSize: 13,
                    color: "#8ae4ff",
                    wordBreak: "break-all",
                    lineHeight: 1.4,
                  }}
                  aria-label="Open claim transaction in your Stellar wallet"
                >
                  Open in wallet →
                </a>

                {/* Copy link button */}
                <button
                  type="button"
                  onClick={handleCopyLink}
                  style={{
                    padding: "8px 16px",
                    borderRadius: 6,
                    border: "1px solid #30363d",
                    background: copied ? "#1a2e1a" : "#161b22",
                    color: copied ? "#4caf50" : "#c9d1d9",
                    fontSize: 13,
                    cursor: "pointer",
                    transition: "background 0.15s, color 0.15s",
                  }}
                  aria-label="Copy SEP-7 URI to clipboard"
                >
                  {copied ? "✓ Copied!" : "Copy Link"}
                </button>
              </>
            )}
          </div>
        )}

        {/* ── Claim button (no secret key field) ── */}
        {(status === "eligible" || status === "claiming") && treeLoaded && walletConnected && (
          <button
            type="button"
            onClick={handleClaim}
            disabled={status === "claiming" || isExpired}
            className="claim-btn"
            style={{ background: isExpired ? "#555" : "#4caf50", color: "#000" }}
            aria-disabled={status === "claiming" || isExpired}
          >
            {/* #78: Spinner inside the button during 'claiming' */}
            {status === "claiming" && (
              <span
                className="claim-spinner"
                role="status"
                aria-label="Submitting claim transaction"
                style={{ borderTopColor: "#4caf50" }}
              />
            )}
            {status === "claiming" ? "Claiming..." : "Claim with Freighter →"}
          </button>
        )}

        {/* ── SEP-7 QR panel (shown when eligible with a URI) ── */}
        {status === "eligible" && sep7Uri && (
          <div
            data-testid="sep7-qr-panel"
            style={{
              marginTop: 16,
              padding: "16px",
              borderRadius: 8,
              background: "#111",
              border: "1px solid #333",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <p style={{ fontSize: 13, color: "#aaa", margin: 0 }}>
              Scan with a Stellar wallet app to claim
            </p>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="QR code for SEP-7 claim transaction — scan with a Stellar wallet app"
              data-testid="sep7-qr-canvas"
            />
            {/* Visually-hidden description for screen readers */}
            <span
              style={{
                position: "absolute",
                width: 1,
                height: 1,
                padding: 0,
                margin: -1,
                overflow: "hidden",
                clip: "rect(0,0,0,0)",
                whiteSpace: "nowrap",
                border: 0,
              }}
              data-testid="sep7-qr-sr-text"
            >
              {sep7Uri.length > 40 ? sep7Uri.slice(0, 40) + "…" : sep7Uri}
            </span>
          </div>
        )}

        {/* ── Success link ── */}
        {status === "success" && txHash && (
          <div style={{ marginTop: 8 }}>
            <a
              href={`https://stellar.expert/explorer/${network}/tx/${txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", fontSize: 13 }}
            >
              View transaction on Stellar Expert →
            </a>
          </div>
        )}

        {/* ── Claim History ── */}
        {walletConnected && (
          <section
            aria-labelledby="claim-history-heading"
            style={{ marginTop: 24 }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 10,
              }}
            >
              <h2
                id="claim-history-heading"
                style={{ fontSize: 16, fontWeight: 600, margin: 0 }}
              >
                Claim History
              </h2>
              {claimHistory.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearHistory}
                  className="tab-btn"
                  style={{ fontSize: 12 }}
                >
                  Clear History
                </button>
              )}
            </div>

            {claimHistory.length === 0 ? (
              <p style={{ fontSize: 13, color: "#888", margin: 0 }}>
                No past claims for this address.
              </p>
            ) : (
              <ul
                style={{
                  listStyle: "none",
                  padding: 0,
                  margin: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                {claimHistory.map((rec) => (
                  <li
                    key={rec.txHash}
                    style={{
                      padding: "10px 14px",
                      borderRadius: 8,
                      background: "#111",
                      border: "1px solid #333",
                      fontSize: 13,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <span style={{ color: "#aaa" }}>
                      {new Date(rec.timestamp).toLocaleString()}
                      {rec.amount ? ` — ${rec.amount} tokens` : ""}
                    </span>
                    <span
                      style={{
                        fontFamily: "monospace",
                        wordBreak: "break-all",
                        color: "#ededed",
                      }}
                    >
                      {rec.txHash}
                    </span>
                    <a
                      href={`https://stellar.expert/explorer/${network}/tx/${rec.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--accent)", fontSize: 12 }}
                    >
                      View on Stellar Expert →
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
