# Changelog

All notable changes to this project will be documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- `initialize` contract function: sets admin, token, Merkle root, total amount, and expiration
- `claim` contract function: verifies Merkle proof and transfers tokens to claimant
- `set_active` contract function: pauses or resumes claims (admin only)
- `reclaim` contract function: returns unclaimed tokens to admin after expiration
- `restore` contract function: re-extends TTL of instance and claimant storage entries
- Query functions: `merkle_root`, `is_claimed`, `is_active`, `token`, `admin`, `total_deposited`, `expiration`
- TypeScript SDK (`@soroban-merkle-airdrop/sdk`): `buildMerkleTree`, `verifyProof`, `leafHash`, `hashPair`
- SDK client: `createAirdropClient` with `isClaimed`, `isActive`, `merkleRoot`, `totalDeposited`, `claim`, `buildClaimTransaction`, `submitSignedTransaction`
- CLI tool (`merkle-airdrop`): `generate`, `claim`, `status`, `deploy` commands
- Next.js web claim frontend with eligibility check and claim UI
- SHA-256 Merkle algorithm with lexicographic node sorting for position-independent trees
- Double-hash leaf encoding: `SHA-256(SHA-256(address_strkey_utf8) ++ amount_be16)`
- `AirdropContractError` and `RpcError` typed error classes in SDK
- GitHub Actions CI workflow (`ci.yml`) and deploy workflow (`deploy.yml`)
- Freighter wallet integration in web frontend via `buildClaimTransaction` + `submitSignedTransaction`
- GitHub issue templates for bug reports and feature requests
- GitHub pull request template
- Architecture documentation (`docs/architecture.md`)
- Fee estimation documentation (`docs/fee-estimation.md`)
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`
