# soroban-merkle-airdrop

> Gas-efficient Merkle tree airdrop for Stellar — distribute tokens to thousands of addresses using on-chain proof verification. Built with Soroban smart contracts.

[![CI](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/actions/workflows/ci.yml/badge.svg)](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## The Problem

Distributing tokens to thousands of addresses via batch transfers is expensive and slow. Every recipient costs a separate transaction.

## The Solution

Store only a **single 32-byte Merkle root** on-chain. Recipients prove their allocation by submitting a compact Merkle proof and claiming tokens themselves — one transaction per recipient, paid by the recipient.

```
Off-chain                          On-chain
─────────────────────────────      ──────────────────────────────
[ Alice: 1000 ]                    
[ Bob:    500 ]  → build tree →   MerkleRoot: 0xabc123...
[ Carol:  250 ]                    
[ ...10,000 more... ]              

Alice claims:
  proof = [sibling_hash_1, sibling_hash_2]  →  verify → transfer 1000 tokens ✓
```

This pattern is used by Uniswap, ENS, and many EVM protocols — now native to Stellar.

## Repository Structure

```
soroban-merkle-airdrop/
├── contracts/airdrop/          # Soroban contract (Rust)
│   └── src/
│       ├── lib.rs              # Contract: initialize, claim, reclaim, queries
│       ├── merkle.rs           # SHA-256 Merkle proof verification
│       ├── types.rs            # Storage keys, error types
│       └── test.rs             # Full contract test suite
├── sdk/                        # TypeScript SDK
│   └── src/
│       ├── merkle.ts           # Merkle tree builder + verifyProof
│       ├── client.ts           # Airdrop contract RPC client
│       ├── types.ts            # Shared types
│       └── merkle.test.ts      # SDK unit tests
├── cli/                        # merkle-airdrop CLI
│   └── src/
│       ├── commands/
│       │   ├── generate.ts     # Build tree from CSV → JSON
│       │   ├── claim.ts        # Submit claim transaction
│       │   ├── status.ts       # Query contract status
│       │   ├── deploy.ts       # Deploy + initialise via Stellar SDK
│       │   ├── pause.ts        # pause / unpause (admin)
│       │   └── reclaim.ts      # Reclaim unclaimed tokens (admin)
│       └── index.ts
├── web/                        # Next.js claim frontend
│   └── src/app/
│       ├── page.tsx            # Landing page
│       └── claim/page.tsx      # Check eligibility + claim UI
├── docs/
│   ├── architecture.md
│   ├── ARCHITECTURE_DECISIONS.md
│   ├── deploying.md
│   ├── faq.md
│   └── contributing.md
└── .github/workflows/
    ├── ci.yml                  # Build + test on every push
    └── deploy.yml              # Manual deploy to testnet/mainnet
```

## API Reference

Full TypeDoc-generated API reference for the TypeScript SDK:

```bash
cd sdk && pnpm docs   # generates sdk/docs/index.html
```

Or browse the source directly:
- [`sdk/src/merkle.ts`](sdk/src/merkle.ts) — `buildMerkleTree`, `verifyProof`, `leafHash`, `hashPair`
- [`sdk/src/client.ts`](sdk/src/client.ts) — `createAirdropClient` (RPC client)
- [`sdk/src/types.ts`](sdk/src/types.ts) — all types, interfaces, and error classes

## Example Scripts

### End-to-end claim workflow

[`examples/full-workflow.ts`](examples/full-workflow.ts) builds a 3-entry Merkle tree, verifies all proofs, and submits (or prints) a claim transaction:

```bash
# Dry-run — no keys required, prints the unsigned transaction XDR
DRY_RUN=1 npx ts-node examples/full-workflow.ts

# Live claim against testnet
CONTRACT_ID=C... SECRET_KEY=S... npx ts-node examples/full-workflow.ts
```

### Contract event streaming

[`examples/event-stream.ts`](examples/event-stream.ts) connects to the Soroban RPC server and polls for events emitted by the airdrop contract. It decodes `claimed`, `init`, `reclaimed`, and `paused` events and prints each one with a timestamp, address, and token amount — useful for building dashboards or notification systems.

```bash
# Stream events from testnet (polls every 5 s by default)
CONTRACT_ID=C... npx ts-node examples/event-stream.ts

# Stream from a specific ledger, on mainnet, with a custom poll interval
CONTRACT_ID=C... NETWORK=mainnet START_LEDGER=12345678 POLL_INTERVAL=3000 \
  npx ts-node examples/event-stream.ts
```

Available environment variables for the event streamer:

| Variable | Default | Description |
|---|---|---|
| `CONTRACT_ID` | — | Deployed airdrop contract address (required) |
| `NETWORK` | `testnet` | `testnet` or `mainnet` |
| `START_LEDGER` | latest − 1 | Ledger sequence to start streaming from |
| `POLL_INTERVAL` | `5000` | Polling interval in milliseconds |
| `MAX_PAGES` | unlimited | Stop after this many poll iterations |

## SDK Installation

Install the TypeScript SDK into your project:

```bash
npm install @soroban-merkle-airdrop/sdk
# or
pnpm add @soroban-merkle-airdrop/sdk
```

For a full walkthrough — building the tree, verifying proofs, querying contract
state, submitting claims with error handling, and the Freighter wallet flow —
see [docs/sdk-quickstart.md](docs/sdk-quickstart.md).

```ts
import { buildMerkleTree, createAirdropClient, NETWORKS } from '@soroban-merkle-airdrop/sdk';

// Build a Merkle tree from your airdrop list
// contractId is the deployed airdrop contract address (C...).
const { root, proofs } = buildMerkleTree("CCONTRACT...", [
  { address: "GABC...", amount: 1000n },
  { address: "GDEF...", amount: 500n },
]);

// Connect to the airdrop contract
const client = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: "C...",
});

const claimed = await client.isClaimed("GABC...");
```

## Quick Start

### Prerequisites

- [Rust](https://rustup.rs/) + `wasm32v1-none` target
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli)
- Node.js 20+ and [pnpm](https://pnpm.io/)

### 1. Build the contract

```bash
cargo build --manifest-path contracts/airdrop/Cargo.toml --target wasm32v1-none --release
cargo test --manifest-path contracts/airdrop/Cargo.toml
```

### 2. Generate a Merkle tree from your airdrop list

```bash
# Create a CSV: address,amount
echo "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN,1000
GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA,500" > airdrop.csv

cd cli && pnpm install && pnpm build
pnpm start generate --input ../airdrop.csv --output ../merkle-tree.json \
  --contract-id <CONTRACT_ID>
# → Merkle root: 0xabc123...
```

### 3. Deploy the contract

```bash
# Upload and deploy
stellar contract upload --network testnet --source deployer \
  --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm

stellar contract deploy --network testnet --source deployer --wasm-hash <HASH>

# Initialise with the Merkle root and deposit tokens
stellar contract invoke --network testnet --source deployer --id <CONTRACT_ID> \
  -- initialize \
  --admin $(stellar keys address deployer) \
  --token <TOKEN_CONTRACT> \
  --merkle_root <ROOT_FROM_GENERATE> \
  --total_amount <TOTAL>
```

### 4. Let recipients claim

```bash
# CLI
merkle-airdrop claim \
  --tree merkle-tree.json \
  --address GAAZI4... \
  --secret-key S... \
  --contract-id <CONTRACT_ID>

# Or use the web UI
cd web && pnpm install && pnpm dev
```

## CLI Reference

```
merkle-airdrop <command> [options]

Commands:
  generate     Build Merkle tree from CSV → JSON (run off-chain by organiser)
  claim        Submit claim transaction for an address
  status       Query on-chain contract status
  deploy       Deployment guide (uses Stellar CLI)
  update-root  Rotate the on-chain Merkle root to a new distribution tree (admin only)

Global options:
  -n, --network <network>      testnet | mainnet  [default: testnet]
  --contract-id <id>           Airdrop contract address
  --rpc-url <url>              Override the Soroban RPC endpoint
```

### update-root

Rotate the distribution tree for a live airdrop. Only the contract admin may call this.

```
merkle-airdrop update-root \
  --tree <new-merkle-tree.json> \
  --admin-key <S...> \
  --network testnet \
  --contract-id <C...>
```

| Option | Description |
| --- | --- |
| `-t, --tree <file>` | New Merkle tree JSON (output of `generate`) |
| `-k, --admin-key <key>` | Admin secret key (or set `STELLAR_SECRET_KEY`) |

## How the Merkle Proof Works

**Leaf hash:** `SHA-256( SHA-256(contract_strkey_utf8_bytes) ++ SHA-256(address_strkey_utf8_bytes) ++ amount_big_endian[16] )`

The contract address is SHA-256 hashed from its Stellar strkey string (`C...`) and
prepended to the leaf pre-image as a **domain separator**. This prevents a valid
proof from one contract deployment being replayed against a second deployment that
uses the same Merkle root (see [docs/replay-attack-analysis.md](docs/replay-attack-analysis.md)).

The claimant address is then SHA-256 hashed from its Stellar strkey string
(e.g. `GABC...` for accounts, `CABC...` for contracts). Both hashes are concatenated
with the 16-byte big-endian encoding of the amount and SHA-256'd again to produce
the leaf. The double-hash is necessary because Soroban's `Address` type does not
expose the raw public-key bytes directly in contract code.

**Node hash:** `SHA-256(min(left, right) ++ max(left, right))` — sorted so the tree is position-independent.

This means:
- The same distribution produces the same root regardless of list order
- Proofs are compact: O(log n) hashes for n recipients
- A proof is cryptographically bound to the specific contract it was built for
- The TypeScript builder and Rust verifier use identical algorithms

### Who pays the gas: `claim` vs `claim_for`

The contract exposes two claim entry points that use the same proof but differ in
who signs and pays fees:

| Function | Signer | Fee payer | Typical use case |
|---|---|---|---|
| `claim(claimant, amount, proof)` | the claimant | the claimant | normal case — the claimant has XLM and claims directly |
| `claim_for(claimant, amount, proof)` | *(none required)* | **any third party** | operator / relayer / sponsor pays fees on the claimant's behalf |

`claim_for` deliberately **omits `claimant.require_auth()`** — the Merkle proof is
the sole authorisation. An operator cannot redirect tokens to themselves by
substituting a different address, because the leaf hash binds the `(claimant,
amount)` pair to the on-chain root; tokens are always sent to the `claimant`
argument, never to the transaction submitter.

Use `claim_for` when:

- the claimant does not yet hold enough XLM to pay the Soroban fee,
- an event organiser wants to sponsor fees for all participants,
- a relayer batches claims on behalf of many users.

Keep `claim` for the common case where the claimant wallet can pay its own fees.

See [`contracts/airdrop/src/lib.rs`](contracts/airdrop/src/lib.rs) (`claim_for`)
and the [FAQ entry on operator-pays](docs/faq.md#can-someone-else-pay-the-gas-for-my-claim)
for the full rationale.

## Contributing

See the [Integration Guide](docs/integration-guide.md) if you are building a dApp that calls this contract.

See [docs/contributing.md](docs/contributing.md).

Please read our [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

## Troubleshooting

### `error[E0463]: can't find crate for 'wasm32v1-none'`

The `wasm32v1-none` Rust target is not installed. Add it with:

```bash
rustup target add wasm32v1-none
```

### `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`

pnpm cannot resolve workspace packages when run from a subdirectory. Run the install from the workspace root instead:

```bash
# from the repo root, not from cli/ or sdk/
pnpm install
```

### `stellar: command not found`

The Stellar CLI is not on your `PATH`. Install it by following the [Stellar CLI installation guide](https://developers.stellar.org/docs/tools/cli).

### `pnpm: command not found`

pnpm is not installed. Install it globally via npm:

```bash
npm install -g pnpm
```

### TypeScript `Module not found: Can't resolve '@soroban-merkle-airdrop/sdk'`

The SDK package has not been built yet, so its `dist/` output is missing. Build it first:

```bash
cd sdk && pnpm build
```

### `AIRDROP_CONTRACT_ID is not set`

The CLI and scripts require the contract address to be available as an environment variable. Set it before running the command:

```bash
export AIRDROP_CONTRACT_ID=C...
```

## License

MIT
