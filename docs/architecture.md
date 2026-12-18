# Architecture

This repository ships a gas-efficient Merkle tree airdrop for Stellar in four
parts that share one distribution format:

```
contracts/airdrop/   Soroban contract (Rust): initialize, claim, reclaim, queries
sdk/                 TypeScript SDK: tree building, proof verification, RPC client
cli/                 `merkle-airdrop` CLI: generate / claim / status / deploy
web/                 Next.js claim frontend
```

## How the pieces fit together

1. The organiser prepares a CSV of `(address, amount)` allocations.
2. `merkle-airdrop generate` (CLI) or the SDK builds the Merkle tree off-chain
   and writes a tree JSON containing the root plus a proof per address.
3. The organiser deploys the contract and calls `initialize()` with the root,
   the SEP-41 token, the total amount, and an expiration timestamp. The full
   total is transferred into the contract up-front.
4. Recipients claim through the CLI, the SDK, or the web UI by submitting their
   amount and Merkle proof. The contract verifies the proof against the stored
   root, writes a persistent `Claimed(addr)` marker, and transfers the tokens.
5. After expiration the admin may call `reclaim()` to recover whatever was
   never claimed.

## Where things live

- `contracts/airdrop/src/lib.rs` — entry points, storage layout, and events.
- `contracts/airdrop/src/merkle.rs` — leaf hashing and proof verification.
- `contracts/airdrop/src/types.rs` — storage keys (`DataKey`) and errors.
- `contracts/airdrop/src/test.rs` — contract test suite, including the
  cross-language leaf-hash test vector shared with the SDK.
- `sdk/src/merkle.ts` — the TypeScript tree builder/verifier; its leaf and node
  hashing must stay byte-compatible with `merkle.rs`.
- `sdk/src/client.ts` — RPC client for the contract's entry points.
- `cli/src/commands/` — one file per CLI command.

The leaf and node hash formats are documented in the repository README; the
Rust and TypeScript implementations are kept in lockstep by the shared test
vector.

## Why it is built this way

The rationale behind the structural choices — no claim deadline, re-entrancy
ordering, sorted node hashing, TTL policy, and the rest — is recorded in
[ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md). When you change a
decision that has an entry there, update the entry (or append a superseding
one) in the same pull request.
