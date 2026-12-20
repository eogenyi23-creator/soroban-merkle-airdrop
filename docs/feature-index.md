# Feature Index

A cross-reference of the most significant completed features in this repository. Each entry links to the closing issue and the primary files where the feature lives.

Use this as a navigation aid when you need to understand an existing feature or find where to add related code. For contribution guidelines see [contributing.md](./contributing.md).

---

## Contract features (`contracts/airdrop/`)

| Feature | Issue | Key files |
|---------|-------|-----------|
| Contract initialisation — sets Merkle root, token, admin, total supply, expiration | [#1](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/1) | `contracts/airdrop/src/lib.rs:initialize` |
| Single-address claim with Merkle proof verification | [#2](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/2) | `contracts/airdrop/src/lib.rs:claim`, `contracts/airdrop/src/merkle.rs:verify_proof` |
| Batch claim — all-or-nothing multi-recipient claim in one transaction | [#36](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/36) | `contracts/airdrop/src/lib.rs:batch_claim`, `contracts/airdrop/src/types.rs:AirdropEntry` |
| Operator-pays claim (`claim_for`) — third-party submits on behalf of recipient | [#37](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/37) | `contracts/airdrop/src/lib.rs:claim_for` |
| Domain separation in leaf hash — contract address prevents cross-deployment proof replay | [#50](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/50) | `contracts/airdrop/src/merkle.rs:leaf_hash`, `sdk/src/merkle.ts:leafHash` |
| Pause / unpause airdrop (`set_active`) | [#5](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/5) | `contracts/airdrop/src/lib.rs:set_active` |
| Admin reclaim of unclaimed tokens after expiration | [#7](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/7) | `contracts/airdrop/src/lib.rs:reclaim` |
| Expiration timestamp gate — reclaim only allowed after expiry | [#8](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/8) | `contracts/airdrop/src/lib.rs:reclaim`, `contracts/airdrop/src/types.rs:DataKey::Expiration` |
| Merkle root rotation with optional top-up (`update_merkle_root`) | [#45](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/45) | `contracts/airdrop/src/lib.rs:update_merkle_root` |
| Admin transfer (`transfer_admin`) | [#46](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/46) | `contracts/airdrop/src/lib.rs:transfer_admin` |
| Contract WASM upgrade (`upgrade`) | [#47](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/47) | `contracts/airdrop/src/lib.rs:upgrade` |
| Public `restore` — anyone can pay to un-archive an expired contract instance | [#48](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/48) | `contracts/airdrop/src/lib.rs:restore` |
| TTL extension on every read query — prevents instance storage archival | [#61](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/61) | `contracts/airdrop/src/lib.rs:merkle_root,is_claimed,is_active,token,admin,total_deposited,expiration` |
| Persistent `Claimed` entry TTL refresh in `is_claimed` — prevents double-claim after archival | [#43](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/43) | `contracts/airdrop/src/lib.rs:is_claimed` |
| Validation of negative and zero amounts | [#3](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/3) | `contracts/airdrop/src/lib.rs:initialize,claim_entry` |
| Non-admin authorisation guard on `set_active` and `reclaim` | [#4](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/4) | `contracts/airdrop/src/lib.rs:set_active,reclaim`, `contracts/airdrop/src/test.rs:test_non_admin_*` |
| No-claim-deadline behaviour documented and tested | [#38](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/38) | `contracts/airdrop/src/lib.rs:claim`, `contracts/airdrop/src/test.rs:test_claim_succeeds_after_expiration_before_reclaim` |
| Claim accounting — `claimed_count` / `total_claimed` counters maintained by the shared claim path | [#574](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/574) | `contracts/airdrop/src/lib.rs:claimed_count,total_claimed`, `contracts/airdrop/src/types.rs:DataKey` |

---

## SDK features (`sdk/src/`)

| Feature | Issue | Key files |
|---------|-------|-----------|
| Leaf hash algorithm — SHA-256(contract_hash ++ addr_hash ++ amount_be16) | [#50](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/50) | `sdk/src/merkle.ts:leafHash`, `contracts/airdrop/src/merkle.rs:leaf_hash` |
| Merkle tree builder — builds tree and per-address proofs from entry list | [#10](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/10) | `sdk/src/merkle.ts:buildMerkleTree` |
| Off-chain proof verification | [#11](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/11) | `sdk/src/merkle.ts:verifyProof` |
| Typed RPC client (`createAirdropClient`) with `isClaimed`, `isActive`, `merkleRoot`, `totalDeposited`, `expiration` | [#15](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/15) | `sdk/src/client.ts:createAirdropClient` |
| `claim` — sign and submit claim transaction programmatically | [#16](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/16) | `sdk/src/client.ts:claim` |
| `buildClaimTransaction` + `submitSignedTransaction` — Freighter / browser wallet flow | [#17](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/17) | `sdk/src/client.ts:buildClaimTransaction,submitSignedTransaction` |
| Cross-language leaf-hash test vectors (TypeScript ↔ Rust parity) | [#32](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/32) | `test-vectors/leaf-hash-vectors.json`, `contracts/airdrop/src/test.rs:test_leaf_hash_vectors`, `sdk/src/merkle.test.ts` |

---

## CLI features (`cli/src/`)

| Feature | Issue | Key files |
|---------|-------|-----------|
| `generate` — build Merkle tree JSON from a CSV airdrop list | [#20](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/20) | `cli/src/commands/generate.ts:makeGenerateCommand` |
| CSV address and amount validation with line-numbered errors | [#25](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/25) | `cli/src/commands/generate.ts:parseAndValidateLine` |
| Auto-detect and skip CSV header row (`--has-header`) | [#70](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/70) | `cli/src/commands/generate.ts:isHeaderRow,makeGenerateCommand` |
| `--format json` input flag on `generate` — accept JSON array instead of CSV | [#567](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/567) | `cli/src/commands/generate.ts:makeGenerateCommand` |
| `status` — query contract state with optional address claim check | [#29](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/29) | `cli/src/commands/status.ts:runStatusAction` |
| `status --format table` — Markdown table output for pasting into GitHub | [#571](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/571) | `cli/src/commands/status.ts:runStatusAction` |
| `claim` — load proof from tree JSON, verify locally, submit transaction | [#22](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/22) | `cli/src/commands/claim.ts:claimCommand` |
| `deploy` — programmatic WASM upload, contract deploy, and initialise | [#23](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/23) | `cli/src/commands/deploy.ts:programmaticDeploy` |
| `--json` output flag on `generate` and `status` — machine-readable stdout | [#67](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/67) | `cli/src/commands/generate.ts`, `cli/src/commands/status.ts` |
| `--rpc-url` forwarding on all commands | [#68](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/68) | `cli/src/commands/status.ts:runStatusAction`, `cli/src/commands/claim.ts`, `cli/src/index.ts` |
| CLI command reference — options and input formats for every command | [#567](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/567) | `docs/cli-reference.md` |

---

## Web features (`web/src/`)

| Feature | Issue | Key files |
|---------|-------|-----------|
| Claim page — user enters address and contract ID, sees claim status and submits via Freighter | [#30](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/30) | `web/src/app/claim/page.tsx` |
| Network context — switches between testnet and mainnet across all pages | [#31](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/31) | `web/src/app/context/NetworkContext.tsx`, `web/src/app/components/NavBar.tsx` |

---

## How to update this index

When a new feature is merged, add a row to the appropriate table:

1. Pick the right section (Contract / SDK / CLI / Web).
2. Fill in the feature name, the closing issue number as a link, and 1–2 key file references in the form `path/to/file.ext:functionOrSymbol`.
3. Keep the table sorted approximately by functional area within each section.

> This document was introduced in [#577](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/577). The [#567](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/567), [#571](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/571), and [#574](https://github.com/eogenyi23-creator/soroban-merkle-airdrop/issues/574) rows above describe work merged alongside this index.
