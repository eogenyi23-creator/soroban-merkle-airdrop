# Vesting Schedule Design

This document explores how time-locked or vesting token releases can be implemented on top of the soroban-merkle-airdrop contract. It covers three implementation options, their trade-offs, and a recommendation.

## Use Cases

Vesting schedules are used when token recipients should not receive their full allocation immediately. The three common patterns are:

**Cliff vesting** — the entire allocation unlocks at a single point in time. For example, a team allocation might be locked for 12 months after the Token Generation Event (TGE); no tokens are claimable before that date, and the full amount becomes claimable the moment the cliff is reached. This is common for investor and contributor agreements where an initial lock-up period discourages early dumping.

**Linear vesting** — tokens drip continuously (or in discrete periodic increments) over a fixed duration. For example, an employee allocation of 48,000 tokens might release 1,000 tokens (1/48th) each month over four years. At any point during the vesting window the recipient can claim the pro-rata share that has accrued since the vesting start. This pattern is standard for long-term contributor incentives.

**Milestone-based vesting** — tokens unlock when a specific condition is met rather than at a fixed calendar time. Examples include releasing 25% of an allocation at the end of each quarter only after a governance vote confirms the milestone was achieved, or unlocking a tranche when total protocol TVL crosses a threshold. The condition may be verified on-chain (a governance contract records the vote) or off-chain (the operator publishes a new Merkle tree once satisfied).

## Option A — Off-chain Enforcement

The operator constructs a fresh Merkle tree for each vesting tranche and deploys a new airdrop contract (or reuses the existing contract with a new `initialize` call if the previous airdrop has expired and been reclaimed). No changes to the existing contract are required.

**Mechanics:**

1. The operator defines a vesting schedule off-chain (e.g., four equal tranches released quarterly).
2. At each release date, the operator generates a Merkle tree whose leaves contain only the addresses eligible for that tranche and the tranche amount. The leaf hash is the existing `SHA-256(SHA-256(address_strkey_utf8) ++ amount_be16)`.
3. The operator deploys a new airdrop contract (or calls `initialize` on an existing one after the previous expiration), supplying the new Merkle root, total deposit, and an expiration timestamp for the new tranche.
4. Recipients claim from the tranche-specific contract using the same CLI/SDK/web flow they already know.

**Cliff vesting** maps naturally: deploy one contract, set the activation date so `set_active` is not called until the cliff date, or simply communicate the claim window to recipients.

**Milestone-based vesting** maps equally naturally: the operator withholds the `initialize` / `set_active` call until the milestone is verified, then releases the tranche.

**Linear vesting** requires more tranches (e.g., 48 monthly deployments for a 4-year monthly schedule), which increases operational overhead but requires no new code.

**Pros:**
- Zero contract changes — fully operational today.
- Each tranche is independently auditable; root and total can be verified on-chain.
- Full flexibility: amounts and eligible addresses can differ per tranche.
- Simple mental model for recipients (each claim is a discrete event).

**Cons:**
- The operator must be trusted to release each tranche on time and with the correct amounts; recipients cannot verify the future schedule on-chain.
- Recipients must interact with a different contract address per tranche, increasing UX friction.
- Gas (fee) cost and storage footprint scale linearly with the number of tranches.
- For fine-grained linear vesting (e.g., daily), the operational overhead becomes prohibitive.

## Option B — On-chain Vesting

Extend the Merkle leaf to include two Unix timestamps — `vestingStartTs` and `vestingEndTs` — and enforce them inside the `claim` function using `env.ledger().timestamp()`. This requires a contract upgrade and SDK changes but makes the vesting schedule fully trustless and verifiable on-chain.

**Leaf hash extension:**

The existing leaf hash is:
```
SHA-256( SHA-256(address_strkey_utf8) ++ amount_be16 )
```

The new leaf hash becomes:
```
SHA-256( SHA-256(address_strkey_utf8) ++ amount_be16 ++ vesting_start_be8 ++ vesting_end_be8 )
```

where `vesting_start_be8` and `vesting_end_be8` are the 8-byte big-endian encoding of the respective `u64` Unix timestamps. This ensures vesting parameters are committed to in the Merkle root and cannot be altered after deployment.

**`LeafData` struct changes (Rust):**

```rust
pub struct LeafData {
    pub address: Address,
    pub amount: i128,
    pub vesting_start_ts: u64,   // new
    pub vesting_end_ts: u64,     // new
}
```

**Cliff vesting** is represented by setting `vesting_start_ts == vesting_end_ts` (or `vesting_end_ts == vesting_start_ts + 1`). The contract releases the full amount once `env.ledger().timestamp() >= vesting_start_ts`.

**Linear vesting** requires the contract to compute the pro-rata claimable amount at claim time T:

```
claimable = amount * min(T - vesting_start_ts, vesting_end_ts - vesting_start_ts)
                   / (vesting_end_ts - vesting_start_ts)
```

Because a recipient may claim multiple times as more tokens vest, the boolean `Claimed(addr)` storage key must be replaced by `ClaimedAmount(addr): i128` to record the cumulative amount already transferred. Each claim transfers `claimable - already_claimed` and updates the stored value.

**Updated `claim` function logic (pseudocode):**

```
fn claim(env, address, amount, vesting_start_ts, vesting_end_ts, proof):
    assert active
    assert not expired
    verify_merkle_proof(leaf_hash(address, amount, vesting_start_ts, vesting_end_ts), proof)
    now = env.ledger().timestamp()
    assert now >= vesting_start_ts, "vesting has not started"
    if vesting_end_ts > vesting_start_ts:
        elapsed = min(now - vesting_start_ts, vesting_end_ts - vesting_start_ts)
        claimable = amount * elapsed / (vesting_end_ts - vesting_start_ts)
    else:
        claimable = amount   # cliff: full amount
    already_claimed = storage.get(ClaimedAmount(address)).unwrap_or(0)
    transfer = claimable - already_claimed
    assert transfer > 0, "nothing to claim yet"
    token.transfer(env.current_contract_address(), address, transfer)
    storage.set(ClaimedAmount(address), claimable)
```

**TypeScript SDK changes:** The `buildLeaf` function in `sdk/src/merkle.ts` must be updated to accept and encode `vestingStartTs` and `vestingEndTs` as `BigInt` values serialised as 8-byte big-endian buffers before computing the outer SHA-256.

**Pros:**
- Fully trustless: the vesting schedule is committed to in the Merkle root; neither the operator nor anyone else can alter it after deployment.
- Single contract deployment for any vesting shape.
- Recipients can verify their vesting parameters by inspecting the proof and the on-chain root.
- Continuous linear vesting without operational overhead per period.

**Cons:**
- Breaks the existing leaf hash: all existing Merkle trees are incompatible; a contract upgrade (WASM redeploy) is required.
- Proof size increases by 16 bytes per leaf (two 8-byte timestamp fields).
- Partial-claim tracking (`ClaimedAmount`) writes one `i128` storage entry per claimant, increasing per-claimant storage cost relative to the current boolean flag.
- Contract logic is materially more complex, increasing audit surface area.
- Integer division for linear amounts may leave a dust remainder for certain period lengths; the final claim should transfer `amount - already_claimed` rather than recomputing the formula to avoid rounding loss.

## Option C — Separate Vesting Contract

Rather than transferring tokens directly to the claimant, the airdrop contract calls a dedicated vesting contract at claim time, depositing the full allocation on behalf of the claimant. The claimant subsequently withdraws vested portions from the vesting contract over time.

**Mechanics:**

1. A reusable vesting contract is deployed once (or per campaign) and its address is supplied to the airdrop contract at `initialize` time.
2. When a claimant submits a valid Merkle proof, the airdrop contract executes:
   ```
   vesting_contract.deposit(claimant_address, amount, start_ts, end_ts)
   ```
   instead of `token.transfer(contract → claimant, amount)`.
3. The vesting contract holds the tokens in a per-claimant escrow and exposes a `withdraw()` entry point that the claimant calls to pull out their accrued balance at any time.
4. The vesting contract can implement any schedule (cliff, linear, stepped) independently of the airdrop contract.

**Contract interaction at claim time:**

```
Claimant → AirdropContract.claim(proof, ...)
  → VestingContract.deposit(claimant, amount, start_ts, end_ts)
      (token.transfer: AirdropContract → VestingContract)

Later:
Claimant → VestingContract.withdraw()
  → token.transfer: VestingContract → Claimant
```

**Pros:**
- Clean separation of concerns: airdrop distribution logic and vesting enforcement are independently maintained and auditable.
- The vesting contract can be upgraded (via Soroban contract upgrade) without touching the airdrop contract.
- A single vesting contract can serve multiple airdrop campaigns, amortising audit and deployment cost.
- Composable: the vesting contract could integrate with governance or staking protocols.

**Cons:**
- Each claim incurs two contract calls (airdrop → vesting contract), increasing resource consumption and transaction fees relative to a direct transfer.
- Claimants must interact with two separate contract addresses (one to claim, one to withdraw), increasing UX complexity.
- The vesting contract is a new on-chain dependency that must be separately audited and maintained; any vulnerability in it affects all campaigns using it.
- More deployment complexity: the airdrop initialisation must reference a live vesting contract address.
- Soroban's cross-contract call depth limits and resource budgets must be considered; two contract calls may saturate the budget for resource-heavy claim proofs.

## Trade-offs

| Dimension | Option A | Option B | Option C |
|-----------|----------|----------|----------|
| Contract changes | None | Leaf hash + claim logic | Claim transfer target |
| Gas per claim | Low (1 contract) | Medium (extra storage writes) | High (2 contract calls) |
| Trust model | Operator-trusted for schedule | Trustless | Trustless |
| Upgradeability | No upgrade needed | Requires contract migration | Vesting contract upgradeable independently |
| Complexity | Low | Medium | High |
| Partial claims | Not supported | Supported (linear) | Supported (vesting contract) |

Option A imposes the lowest technical cost but shifts trust onto the operator: recipients must believe the operator will generate and publish each tranche on time and with the correct amounts. This is acceptable when the organiser is a public entity with reputational stake, or when the schedule is locked in a legal agreement. Option B eliminates that trust requirement by encoding the schedule in the Merkle root, but it requires a contract upgrade that invalidates all existing trees and adds moderate complexity to both the contract and the SDK. Option C achieves the same trustlessness as Option B with better architectural separation, but at the highest fee and deployment cost; it is most attractive in ecosystems where a standard vesting contract already exists and can be reused without additional audit effort.

## Recommendation

**Prefer Option A** for most use cases. It requires no contract changes, is fully operational today, and covers cliff and milestone vesting naturally with one contract deployment per tranche. The operational overhead of periodic Merkle tree generation and deployment is manageable for typical quarterly or annual schedules. The operator trust requirement is acceptable when the organiser is a known entity or the schedule is announced publicly in advance and can be independently monitored.

**Use Option B** when trustless on-chain enforcement is a hard requirement and recipients must be able to verify their vesting schedule without trusting the organiser. This is the appropriate choice for high-value team or investor allocations where on-chain auditability is non-negotiable. Before adopting Option B, plan for a contract upgrade (WASM redeploy preserving existing storage where possible) and update the TypeScript SDK (`sdk/src/merkle.ts`) to include `vestingStartTs` and `vestingEndTs` in the leaf hash computation. Coordinate a migration window so that any active airdrops using the old leaf format are completed or reclaimed before the new contract is activated.

Option C is not recommended for new implementations due to its deployment complexity, double-contract-call overhead, and the additional audit burden of a new on-chain dependency. It is worth revisiting if Soroban introduces native vesting primitives or if a battle-tested community vesting contract becomes available on Stellar Mainnet.
