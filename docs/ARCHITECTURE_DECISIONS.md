# Architecture Decision Records

This document records the significant design decisions behind
`soroban-merkle-airdrop`, along with the reasoning and trade-offs accepted with
each one. It complements [architecture.md](architecture.md), which describes
*how* the repository is put together; this file explains *why* it is put
together that way.

Entries are numbered in the order they were made. New decisions should be
appended as new entries rather than rewriting old ones; a superseded decision
keeps its entry with an updated status.

## ADR-001: No claim deadline — expiration gates `reclaim()` only

**Decision.** The `expiration` timestamp passed to `initialize()` does not stop
`claim()`. After expiration a claimant can still claim as long as the admin has
not yet called `reclaim()`. Expiration is the earliest moment the *admin* is
allowed to recover the unclaimed remainder.

**Rationale.** Claimants have no on-chain obligation, so there is no need to
force them to act by a deadline. The only thing a deadline would protect is the
admin's ability to reclaim, and that is exactly what expiration protects. As long
as the deposit has not been reclaimed, the tokens still belong to the
distribution, and paying them out to a legitimate proof holder is never a loss
for the contract. A single time gate for one privileged function is also simpler
to reason about than two gates (one for claims, one for reclaim) that could race.

**Trade-offs.** An admin cannot know at expiration exactly how many tokens it
will recover — a last-minute claim reduces the reclaimable balance. Callers who
want a hard claim window must enforce it off-chain (stop accepting claims in the
UI/CLI) and accept that the contract itself remains claimable until `reclaim()`
succeeds.

## ADR-002: Mark claimed before transferring, not after

**Decision.** In `claim()`, the persistent `Claimed(claimant)` entry is written
before the token transfer is issued, and the transfer is the last effect of the
function.

**Rationale.** The token contract is external code invoked in the middle of our
claim flow. Whatever it does — revert, re-enter, or succeed — the contract state
must already record that this claimant consumed their allocation. Writing the
marker first makes double-claiming structurally impossible even under re-entry:
a nested `claim()` for the same address hits the `AlreadyClaimed` check before it
can reach the transfer a second time. Writing the marker after the transfer
would leave a window in which the same allocation could be paid out twice.

**Trade-offs.** If the transfer fails, the marker stays behind while no tokens
moved. The failure is contained: that address simply cannot claim again, and the
admin can recover the undelivered tokens via `reclaim()` after expiration. We
accept one possibly-burned allocation over any possibility of a double payout.

## ADR-003: Sort Merkle node children lexicographically

**Decision.** Internal node hashes are computed over the two child hashes in
lexicographic order — `SHA-256(min(left, right) ++ max(left, right))` — rather
than over an imposed (left sibling, right sibling) order. Duplicate leaves are
rejected by the off-chain builder.

**Rationale.** Sorting makes the tree position-independent: the same set of
`(address, amount)` allocations yields the same root regardless of the order the
organiser lists them in. That in turn makes roots reproducible (an organiser can
re-derive and verify a root before deploying), and it removes an entire class of
proof-building bugs where the TypeScript SDK and the Rust verifier disagree
about which side a sibling sits on. Rejecting duplicate leaves is required for
correctness, since two identical children would hash to a node that also matches
the single-child case.

**Trade-offs.** A sorted-pair construction is not the same as a
sorted-leaves construction; depth and shape still follow insertion order, and the
scheme does not by itself give an "append-only update" property that incremental
tree constructions offer. In exchange, the verifier logic stays tiny — compare
two 32-byte values — which keeps claim gas cost low.

## ADR-004: Proofs are bound to the claimant address, not to the contract

**Decision.** The leaf is `SHA-256(SHA-256(strkey(address)) ++ amount_be16)` —
it binds the claim to the *claimant's address and amount*, not to this airdrop
contract's address. Each contract instance verifies proofs against the single
root stored in its own instance storage.

**Rationale.** Address binding is the property that matters for safety: a proof
is only usable to pay the exact allocation to the exact claimant, so an
interceptor or operator cannot redirect funds. Cross-contract replay is bounded
by the root, not the leaf — a proof only verifies against a contract that
stores the same Merkle root, and submitting one's own proof to a second airdrop
still pays the submitter's own address. Folding the contract address into the
leaf hash (a domain separator) would additionally make roots unique per
deployment, but costs a leaf-hash format change on both the Rust and TypeScript
sides.

**Trade-offs.** Two deployments that intentionally distribute the same list
produce the same root and interchangeable proofs — convenient for redeploying
after a pause, but it means "same root" is not evidence of "same airdrop". If
per-deployment uniqueness is ever required, add the contract address to the leaf
input in `contracts/airdrop/src/merkle.rs` and `sdk/src/merkle.ts` together, and
update the cross-language test vector in `contracts/airdrop/src/test.rs`.

## ADR-005: All-or-nothing operations instead of partial batches

**Decision.** Effects are atomic and whole: `initialize()` transfers the entire
`total_amount` into the contract up-front or fails; `claim()` pays the claimant's
full allocation or returns an error and pays nothing; `reclaim()` sweeps the
whole remaining balance. There is no partial or retryable batch mode.

**Rationale.** Partial semantics multiply states to reason about — "half a batch
claimed", "batch failed after the third entry, retry the rest" — and each of
those states is a place where accounting can drift from token balances. Whole
effects align naturally with Soroban transaction semantics: a reverted
transaction leaves no partial storage writes, so the contract state and the
token balances cannot disagree. The Merkle design also removes the motivation
for batching — storage cost is one 32-byte root regardless of recipient count —
so a batch API would add surface area without saving anything on-chain.

**Trade-offs.** A claimant cannot split an allocation into several claims, and
an organiser cannot stage a deposit over multiple transactions. Both are easy
to do off-chain (split an allocation into separate tree leaves; fund the
deployer account before initializing). Transaction size limits are also not a
concern, because each claim carries a single O(log n) proof.

## ADR-006: Operator-pays claiming is safe because proofs are address-bound

**Decision.** The claim flow is designed so that whoever submits the claim
transaction — the claimant or an operator acting for them — cannot change who is
paid or how much. The proof fixes `(claimant, amount)`; the contract transfers to
the claimant address embedded in the verified leaf, and the `Claimed` marker is
keyed by that same address. Fees can therefore be paid by a party other than the
recipient without giving that party any discretion over the funds.

**Rationale.** In the current contract, `claim()` calls
`claimant.require_auth()`, so the claimant signs and pays for their own claim —
the safest default. The design deliberately keeps the door open to an
operator-pays variant (a `claim_for` entry point authorized by the operator,
relying on the proof's address binding instead of a claimant signature) for
airdrops where the organiser wants to absorb fees. Because the leaf hash binds
the payout address, letting someone else submit the transaction cannot redirect
the tokens; the only thing an operator gains is paying the fee.

**Trade-offs.** An operator-submitted variant concentrates fee liability in the
operator and needs its own authorization story (today `require_auth()` on the
claimant is the whole story, which is why the contract does not yet expose
`claim_for`). It also does not remove the per-claim storage write, so the cost
saving is limited to fees, not rent.

## ADR-007: Persistent entries carry a ~2-year TTL, refreshed on use

**Decision.** Per-claimant `Claimed(addr)` entries and the contract's instance
storage are written with a TTL of 12,614,400 ledgers (~2 years of 5-second
ledgers), with a refresh threshold at half that. `claim()` extends the instance
TTL on every call, and `is_claimed()` extends the claimant's `Claimed` TTL on
every read while the entry exists.

**Rationale.** Soroban archives persistent entries whose TTL reaches zero; an
archived `Claimed` entry reads as absent, which would resurrect a spent
allocation and allow a double claim. The TTL therefore has to comfortably
outlast any realistic airdrop lifetime, including long tails where the last
claimants show up months after launch. Refreshing on use (rather than requiring
a separate keeper process) means ordinary traffic — the UI and CLI polling
`is_claimed()` before submitting a claim — is what keeps live state alive.

**Trade-offs.** Rent is paid for a long TTL on every write and refresh, even for
airdrops that finish in a week; a shorter TTL would be cheaper but would put the
double-claim guard on a timer. Reads that merely check absence never extend
anything, and after `reclaim()` nobody needs to keep the entries alive — at that
point the tokens are gone and an archived marker no longer matters.
