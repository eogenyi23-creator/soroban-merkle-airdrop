/**
 * @module types
 * @description
 * Shared types, interfaces, and error classes for the soroban-merkle-airdrop SDK.
 */

// ─── Core data types ─────────────────────────────────────────────────────────

/**
 * A single entry in the airdrop distribution list.
 *
 * @example
 * ```ts
 * const entry: AirdropEntry = {
 *   address: "GABC...",
 *   amount: 1000n,
 * };
 * ```
 */
export interface AirdropEntry {
  /** Stellar strkey address of the recipient (G... for accounts, C... for contracts). */
  address: string;
  /** Token amount allocated to this recipient, in base units (e.g. stroops). */
  amount: bigint;
}

/**
 * A claimant's proof package — everything needed to call `claim` or
 * `buildClaimTransaction`.
 *
 * Produced by {@link buildMerkleTree} and stored in `merkle-tree.json`.
 *
 * @example
 * ```ts
 * const proof: ClaimProof = proofs.get("GABC...")!;
 * await client.claim(proof, secretKey);
 * ```
 */
export interface ClaimProof {
  /** The claimant's Stellar strkey address. */
  address: string;
  /** The allocated token amount in base units. */
  amount: bigint;
  /**
   * Ordered list of sibling node hashes (hex strings) from leaf to root.
   * The contract verifies this path on-chain.
   */
  proof: string[];
}

/**
 * The full output of {@link buildMerkleTree}.
 *
 * @example
 * ```ts
 * const result: MerkleTreeResult = buildMerkleTree(entries);
 * console.log(result.root);            // hex Merkle root → store on-chain
 * console.log(result.proofs.size);     // number of eligible addresses
 * ```
 */
export interface MerkleTreeResult {
  /** 32-byte Merkle root encoded as a 64-character hex string. */
  root: string;
  /**
   * Map from Stellar strkey address → {@link ClaimProof} for every entry.
   * Serialise this map to JSON to produce the `merkle-tree.json` file that
   * recipients load in the web UI or CLI.
   */
  proofs: Map<string, ClaimProof>;
}

// ─── Network configuration ───────────────────────────────────────────────────

/**
 * Network configuration passed to {@link createAirdropClient}.
 *
 * @example
 * ```ts
 * const config: NetworkConfig = {
 *   ...NETWORKS.testnet,
 *   contractId: "CXXXXXXX...",
 * };
 * ```
 */
export interface NetworkConfig {
  /** Identifies the target network. */
  network: "testnet" | "mainnet";
  /** Soroban RPC endpoint URL (e.g. `https://soroban-testnet.stellar.org`). */
  rpcUrl: string;
  /** Stellar network passphrase used to sign transactions. */
  networkPassphrase: string;
  /** Deployed airdrop contract address (C...). */
  contractId: string;
  /**
   * Maximum time in milliseconds to wait for a submitted transaction to be
   * confirmed on-chain. The polling loop throws a {@link RpcError} if this
   * limit is exceeded.
   *
   * @default 60000
   */
  pollTimeoutMs?: number;
  /**
   * Maximum number of times to retry a transient RPC call before giving up.
   *
   * @default 3
   */
  maxRetries?: number;
  /**
   * Base back-off delay in milliseconds between retry attempts (doubles each attempt).
   * Intended for test overrides — leave unset in production.
   *
   * @default 1000
   * @internal
   */
  _backoffMs?: number;
}

/**
 * Well-known network presets for testnet and mainnet.
 *
 * Spread these into a {@link NetworkConfig} and add your `contractId`:
 *
 * @example
 * ```ts
 * import { NETWORKS, createAirdropClient } from '@soroban-merkle-airdrop/sdk';
 *
 * const client = createAirdropClient({
 *   ...NETWORKS.testnet,
 *   contractId: "CXXXXXXX...",
 * });
 * ```
 */
export const NETWORKS: Record<string, Omit<NetworkConfig, "contractId">> = {
  testnet: {
    network: "testnet",
    rpcUrl: "https://soroban-testnet.stellar.org",
    networkPassphrase: "Test SDF Network ; September 2015",
  },
  mainnet: {
    network: "mainnet",
    rpcUrl: "https://mainnet.sorobanrpc.com",
    networkPassphrase: "Public Global Stellar Network ; September 2015",
  },
};

// ─── Merkle tree file ────────────────────────────────────────────────────────

/**
 * The serialised form of a Merkle tree JSON file produced by
 * `merkle-airdrop generate` and consumed by {@link fetchMerkleTree}.
 *
 * @example
 * ```ts
 * import { fetchMerkleTree } from '@soroban-merkle-airdrop/sdk';
 *
 * const tree = await fetchMerkleTree('https://example.com/merkle-tree.json');
 * console.log(tree.root);          // 64-char hex Merkle root
 * console.log(tree.totalEntries);  // number of airdrop recipients
 * ```
 */
export interface MerkleTreeFile {
  /** 64-character hex Merkle root — store this on-chain via `initialize`. */
  root: string;
  /** Total number of eligible recipients. */
  totalEntries: number;
  /** Total token amount allocated across all recipients (decimal string). */
  totalAmount: string;
  /** ISO-8601 timestamp when the tree was generated. */
  generatedAt: string;
  /**
   * Map from Stellar strkey address → serialised {@link ClaimProof}.
   * Amounts are stored as decimal strings (not bigints) for JSON compatibility.
   */
  proofs: Record<
    string,
    {
      address: string;
      /** Amount as a decimal string — use `BigInt(proof.amount)` to convert. */
      amount: string;
      proof: string[];
    }
  >;
}

// ─── Simulate claim result ───────────────────────────────────────────────────

/**
 * Returned by {@link createAirdropClient.simulateClaim}.
 *
 * Contains the estimated fee (in stroops) and optional Soroban resource
 * consumption details for a claim transaction, without actually submitting it.
 */
export interface SimulateClaimResult {
  /** Estimated total fee in stroops (base fee + Soroban resource fee). */
  fee: string;
  /** Soroban resource consumption from the simulation. May be empty if unavailable. */
  resources: {
    instructions?: number;
    readBytes?: number;
    writeBytes?: number;
    readEntries?: number;
    writeEntries?: number;
  };
}

// ─── Claim result ────────────────────────────────────────────────────────────

/**
 * Returned by {@link createAirdropClient.claim} and
 * {@link createAirdropClient.submitSignedTransaction} on success.
 *
 * @example
 * ```ts
 * const result: ClaimResult = await client.claim(proof, secretKey);
 * console.log(`Claimed ${result.amount} tokens in tx ${result.txHash}`);
 * ```
 */
export interface ClaimResult {
  /** Always `true` for a successful claim. */
  success: boolean;
  /** On-chain transaction hash. */
  txHash: string;
  /** The claimant's address. */
  address: string;
  /** The amount of tokens claimed, in base units. */
  amount: bigint;
}

// ─── Amount formatting ───────────────────────────────────────────────────────

/**
 * Format a raw token amount into a human-readable decimal string using the
 * token's decimal precision.
 *
 * For example, with `decimals = 7`:
 * - `1_000_000_0n` → `"1.0000000"`
 * - `15000n`       → `"0.0015000"`
 *
 * @param raw      - Raw token amount in base units.
 * @param decimals - Number of decimal places (from SEP-41 `decimals()`).
 * @returns Formatted decimal string.
 *
 * @example
 * ```ts
 * import { formatAmount } from '@soroban-merkle-airdrop/sdk';
 *
 * const decimals = await client.tokenDecimals();
 * if (decimals !== null) {
 *   console.log(formatAmount(1_000_000_0n, decimals)); // "1.0000000"
 * }
 * ```
 */
export function formatAmount(raw: bigint, decimals: number): string {
  if (decimals === 0) return raw.toString();

  const factor = 10n ** BigInt(decimals);
  const whole = raw / factor;
  const fraction = raw % factor;

  // Pad fraction with leading zeros to fill `decimals` digits.
  const fracStr = fraction.toString().padStart(decimals, "0");
  return `${whole}.${fracStr}`;
}

// ─── Error types ─────────────────────────────────────────────────────────────

/**
 * Numeric error codes returned by the on-chain airdrop contract.
 *
 * These must stay in sync with the `AirdropError` enum in
 * `contracts/airdrop/src/types.rs`.
 *
 * @example
 * ```ts
 * import { AirdropError, AirdropContractError } from '@soroban-merkle-airdrop/sdk';
 *
 * try {
 *   await client.claim(proof, secretKey);
 * } catch (err) {
 *   if (err instanceof AirdropContractError) {
 *     if (err.code === AirdropError.AlreadyClaimed) {
 *       console.log("Already claimed!");
 *     }
 *   }
 * }
 * ```
 */
export enum AirdropError {
  /** Contract has already been initialised — `initialize()` may only be called once. */
  AlreadyInitialized = 1,
  /** The address has already submitted a successful claim. */
  AlreadyClaimed = 2,
  /** The supplied Merkle proof does not verify against the on-chain root. */
  InvalidProof = 3,
  /** The airdrop contract is not currently active (paused by admin). */
  NotActive = 4,
  /** Contract has not been initialised yet — `initialize()` has not been called. */
  NotInitialized = 5,
  /** Zero or negative amount supplied to `initialize()` or `claim()`. */
  ZeroAmount = 6,
  /** `reclaim()` called before the expiration timestamp has been reached. */
  NotYetExpired = 7,
  /** `initialize()` called with an expiration timestamp already in the past. */
  ExpirationInPast = 8,
  /** The supplied token address does not implement the SEP-41 interface. */
  InvalidToken = 9,
}

/**
 * Thrown when the airdrop contract returns a known error code.
 *
 * Allows callers to distinguish contract-level failures (e.g. already claimed,
 * invalid proof) from network-level failures ({@link RpcError}).
 *
 * @example
 * ```ts
 * import { AirdropContractError, AirdropError } from '@soroban-merkle-airdrop/sdk';
 *
 * try {
 *   await client.claim(proof, secretKey);
 * } catch (err) {
 *   if (err instanceof AirdropContractError && err.code === AirdropError.AlreadyClaimed) {
 *     console.log("This address has already claimed its tokens.");
 *   }
 * }
 * ```
 */
export class AirdropContractError extends Error {
  /**
   * The numeric error code from the contract.
   * Matches one of the values in {@link AirdropError}.
   */
  readonly code: number;

  /**
   * @param code - The numeric contract error code (see {@link AirdropError}).
   * @param message - Optional human-readable message. Defaults to a description
   *   derived from the error code.
   */
  constructor(code: number, message?: string) {
    super(message ?? AirdropContractError.defaultMessage(code));
    this.name = "AirdropContractError";
    this.code = code;
    // Maintain proper prototype chain in transpiled ES5 output.
    Object.setPrototypeOf(this, AirdropContractError.prototype);
  }

  private static defaultMessage(code: number): string {
    switch (code) {
      case AirdropError.AlreadyInitialized: return "Contract has already been initialised";
      case AirdropError.AlreadyClaimed:     return "Address has already claimed";
      case AirdropError.InvalidProof:       return "Invalid Merkle proof";
      case AirdropError.NotActive:          return "Airdrop is not active";
      case AirdropError.NotInitialized:     return "Contract has not been initialised";
      case AirdropError.ZeroAmount:         return "Amount must be greater than zero";
      case AirdropError.NotYetExpired:      return "Airdrop has not expired yet";
      case AirdropError.ExpirationInPast:   return "Expiration timestamp is in the past";
      case AirdropError.InvalidToken:       return "Token does not implement SEP-41";
      default:                              return `Contract error (code ${code})`;
    }
  }
}

/**
 * Thrown for network-level or RPC errors.
 *
 * Covers connection failures, simulation errors, transaction submission
 * failures, and polling timeouts.
 *
 * @example
 * ```ts
 * import { RpcError } from '@soroban-merkle-airdrop/sdk';
 *
 * try {
 *   await client.isActive();
 * } catch (err) {
 *   if (err instanceof RpcError) {
 *     console.error("Network error:", err.message);
 *   }
 * }
 * ```
 */
export class RpcError extends Error {
  /**
   * The underlying cause, if available (e.g. an XDR-encoded error result or
   * the original `Error` from `fetch`).
   */
  readonly cause?: unknown;

  /**
   * @param message - Human-readable description of the failure.
   * @param cause - Optional underlying cause for debugging.
   */
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "RpcError";
    this.cause = cause;
    Object.setPrototypeOf(this, RpcError.prototype);
  }
}

// ─── Contract event types ─────────────────────────────────────────────────

/**
 * Emitted by `initialize()` once the airdrop has been set up.
 *
 * Topic:  [Symbol("init"), admin: Address]
 * Data:   { merkleRoot: Buffer(32), totalAmount: bigint }
 */
export interface InitEvent {
  /** The admin address that initialized the airdrop. */
  admin: string;
  /** The 32-byte Merkle root as a hex string. */
  merkleRoot: string;
  /** Total tokens deposited into the contract (in base units). */
  totalAmount: bigint;
}

/**
 * Emitted by `claim()` each time a claimant successfully claims tokens.
 *
 * Topic:  [Symbol("claimed"), claimant: Address]
 * Data:   amount: i128
 */
export interface ClaimedEvent {
  /** The address that claimed tokens. */
  claimant: string;
  /** The amount of tokens claimed (in base units). */
  amount: bigint;
}

/**
 * Emitted by `reclaim()` after the admin recovers unclaimed tokens post-expiry.
 *
 * Topic:  [Symbol("reclaimed"), admin: Address]
 * Data:   balance: i128
 */
export interface ReclaimedEvent {
  /** The admin address that reclaimed the tokens. */
  admin: string;
  /** The token balance reclaimed (in base units). */
  balance: bigint;
}

/**
 * Emitted by `set_active()` whenever the airdrop is paused or unpaused.
 *
 * Note: the on-chain event symbol is `"paused"` (not `"set_active"`).
 *
 * Topic:  [Symbol("paused"), admin: Address]
 * Data:   active: bool
 */
export interface PausedEvent {
  /** The admin address that changed the active state. */
  admin: string;
  /** The new active state: `true` = active (unpaused), `false` = paused. */
  active: boolean;
}

/**
 * Emitted by `update_merkle_root()`.
 *
 * Topic:  [Symbol("root_upd"), admin: Address]
 * Data:   (new_root: BytesN<32>, new_total: i128)
 */
export interface RootUpdatedEvent {
  /** The admin address that updated the root. */
  admin: string;
  /** The new Merkle root (hex). */
  newRoot: string;
  /** The new total deposited amount (in base units). */
  newTotal: bigint;
}

/**
 * Emitted by `transfer_admin()`.
 *
 * Topic:  [Symbol("adm_xfer"), old_admin: Address]
 * Data:   new_admin: Address
 */
export interface AdminTransferredEvent {
  /** The previous admin address. */
  oldAdmin: string;
  /** The new admin address. */
  newAdmin: string;
}

/**
 * Emitted by `upgrade()`.
 *
 * Topic:  [Symbol("upgrade"), admin: Address]
 * Data:   new_wasm_hash: BytesN<32>
 */
export interface UpgradeEvent {
  /** The admin address that performed the upgrade. */
  admin: string;
  /** Hash of the new WASM (hex). */
  newWasmHash: string;
}

/**
 * Emitted by `extend_expiration()`.
 *
 * Topic:  [Symbol("exp_ext"), admin: Address]
 * Data:   new_expiration: u64
 */
export interface ExpirationExtendedEvent {
  /** The admin address that extended the window. */
  admin: string;
  /** The new expiration (unix seconds). */
  newExpiration: bigint;
}

/** Union of all events the airdrop contract can emit. */
export type AirdropEvent =
  | { type: "init";      data: InitEvent     }
  | { type: "claimed";   data: ClaimedEvent  }
  | { type: "reclaimed"; data: ReclaimedEvent }
  | { type: "paused";    data: PausedEvent   }
  | { type: "root_upd";  data: RootUpdatedEvent }
  | { type: "adm_xfer";  data: AdminTransferredEvent }
  | { type: "upgrade";   data: UpgradeEvent  }
  | { type: "exp_ext";   data: ExpirationExtendedEvent };
