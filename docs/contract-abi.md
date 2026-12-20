# Contract ABI Reference

Complete function reference for the `soroban-merkle-airdrop` contract.  
Source of truth: `contracts/airdrop/src/lib.rs` and `contracts/airdrop/src/types.rs`.

---

## Error Codes

All mutating functions return `Result<_, AirdropError>`. The numeric codes below
are what Soroban surfaces in simulation errors as `Error(Contract, #N)`.

| Code | Name               | Description                                              |
|------|--------------------|----------------------------------------------------------|
| 1    | `AlreadyInitialized` | `initialize` called on an already-initialised contract. |
| 2    | `AlreadyClaimed`   | The claimant has already claimed their allocation.       |
| 3    | `InvalidProof`     | The Merkle proof does not verify against the stored root.|
| 4    | `NotActive`        | The airdrop is currently paused.                         |
| 5    | `NotInitialized`   | A function requiring prior init was called too early.    |
| 6    | `ZeroAmount`       | A zero or negative token amount was supplied.            |
| 7    | `NotYetExpired`    | `reclaim` called before the expiration timestamp.        |

---

## Functions

### `initialize`

Initialise the airdrop. Must be called once before any claims. Transfers
`total_amount` tokens from the admin into the contract.

```rust
pub fn initialize(
    env: Env,
    admin: Address,
    token: Address,
    merkle_root: BytesN<32>,
    total_amount: i128,
    expiration: u64,
) -> Result<(), AirdropError>
```

**Parameters**

| Name           | Type          | Description                                                        |
|----------------|---------------|--------------------------------------------------------------------|
| `admin`        | `Address`     | Controls pause/reclaim. Must sign the transaction.                 |
| `token`        | `Address`     | SEP-41 token contract to distribute.                               |
| `merkle_root`  | `BytesN<32>`  | 32-byte Merkle root of the `(address, amount)` tree.               |
| `total_amount` | `i128`        | Total tokens to distribute; transferred from admin on this call.   |
| `expiration`   | `u64`         | Unix timestamp (seconds) after which `reclaim()` is permitted.     |

**Returns** `Ok(())` on success.

**Events emitted**

| Topic                  | Data                             |
|------------------------|----------------------------------|
| `("init", admin)`      | `(merkle_root, total_amount)`    |

**Errors**

| Code | Condition                                      |
|------|------------------------------------------------|
| 1    | `AlreadyInitialized` — contract already set up.|
| 6    | `ZeroAmount` — `total_amount ≤ 0`.             |

---

### `claim`

Claim tokens from the airdrop. The claimant proves their inclusion in the
distribution tree via a Merkle proof. Tokens are transferred immediately on
success.

```rust
pub fn claim(
    env: Env,
    claimant: Address,
    amount: i128,
    proof: Vec<BytesN<32>>,
) -> Result<(), AirdropError>
```

**Parameters**

| Name       | Type               | Description                                              |
|------------|--------------------|----------------------------------------------------------|
| `claimant` | `Address`          | Address claiming tokens. Must sign the transaction.      |
| `amount`   | `i128`             | Token amount allocated to this claimant in the tree.     |
| `proof`    | `Vec<BytesN<32>>`  | Ordered sibling hashes from leaf to root.                |

**Returns** `Ok(())` on success.

**Events emitted**

| Topic                   | Data     |
|-------------------------|----------|
| `("claimed", claimant)` | `amount` |

**Errors**

| Code | Condition                        |
|------|----------------------------------|
| 2    | `AlreadyClaimed`                 |
| 3    | `InvalidProof`                   |
| 4    | `NotActive` — airdrop is paused. |
| 5    | `NotInitialized`                 |
| 6    | `ZeroAmount` — `amount ≤ 0`.     |

---

### `batch_claim`

Claim on behalf of several recipients in a single transaction. `entries` and
`proofs` are parallel vectors: `proofs[i]` proves the inclusion of `entries[i]`.

The batch is **all-or-nothing**: the first failing entry rolls back every claim
in the batch, so a partially-paid batch cannot occur. Each claimant must
authorise the call, exactly as with `claim`. An empty batch is a no-op.

```rust
pub fn batch_claim(
    env: Env,
    entries: Vec<AirdropEntry>,
    proofs: Vec<Vec<BytesN<32>>>,
) -> Result<(), AirdropError>
```

**Parameters**

| Name      | Type                       | Description                                                   |
|-----------|----------------------------|---------------------------------------------------------------|
| `entries` | `Vec<AirdropEntry>`        | Parallel list of `{ claimant: Address, amount: i128 }` pairs. |
| `proofs`  | `Vec<Vec<BytesN<32>>>`     | Proof for each entry; `proofs[i]` belongs to `entries[i]`.    |

The `AirdropEntry` struct:

```rust
pub struct AirdropEntry {
    pub claimant: Address,  // address receiving tokens
    pub amount: i128,       // allocated token amount
}
```

**Returns** `Ok(())` on success.

**Events emitted**

One event per successfully processed entry (same shape as `claim`):

| Topic                   | Data     |
|-------------------------|----------|
| `("claimed", claimant)` | `amount` |

**Errors**

| Code | Condition                                               |
|------|---------------------------------------------------------|
| 3    | `InvalidProof` — vectors have different lengths, or a   |
|      | proof does not verify for its entry.                    |
| 2    | `AlreadyClaimed` — an entry's address has already claimed. |
| 4    | `NotActive` — airdrop is paused.                        |
| 5    | `NotInitialized`                                        |
| 6    | `ZeroAmount` — an entry's amount is ≤ 0.                |

---

### `claim_for`

> **Note:** `claim_for` is defined in the issue specification as a planned
> function. It is not yet present in `contracts/airdrop/src/lib.rs`. This
> section documents the intended interface for when it is implemented.

Claim on behalf of a single recipient without requiring that recipient's
signature (gasless claim, sponsored by a third-party caller). Useful for
onboarding flows where a relayer pays fees.

```rust
pub fn claim_for(
    env: Env,
    caller: Address,
    claimant: Address,
    amount: i128,
    proof: Vec<BytesN<32>>,
) -> Result<(), AirdropError>
```

**Parameters**

| Name       | Type               | Description                                              |
|------------|--------------------|----------------------------------------------------------|
| `caller`   | `Address`          | Transaction sponsor who pays the fee. Must sign.         |
| `claimant` | `Address`          | Recipient of the tokens (does not need to sign).         |
| `amount`   | `i128`             | Allocated token amount.                                  |
| `proof`    | `Vec<BytesN<32>>`  | Ordered sibling hashes from leaf to root.                |

**Returns** `Ok(())` on success.

**Events emitted**

| Topic                   | Data     |
|-------------------------|----------|
| `("claimed", claimant)` | `amount` |

**Errors**

Same error codes as `claim` (codes 2, 3, 4, 5, 6).

---

### `set_active`

Pause or unpause the airdrop. Admin-only. While paused, all `claim` and
`batch_claim` calls fail with `NotActive`.

```rust
pub fn set_active(env: Env, active: bool) -> Result<(), AirdropError>
```

**Parameters**

| Name     | Type   | Description                   |
|----------|--------|-------------------------------|
| `active` | `bool` | `true` to resume, `false` to pause. |

**Returns** `Ok(())` on success.

**Events emitted**

| Topic               | Data     |
|---------------------|----------|
| `("paused", admin)` | `active` |

**Errors**

| Code | Condition        |
|------|------------------|
| 5    | `NotInitialized` |

---

### `transfer_admin`

Transfer admin ownership to a new address. The current admin must authorise
this call. After transfer the new admin controls `set_active`, `reclaim`, and
future `transfer_admin` calls.

```rust
pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), AirdropError>
```

**Parameters**

| Name        | Type      | Description                        |
|-------------|-----------|------------------------------------|
| `new_admin` | `Address` | Address that will become the admin.|

**Returns** `Ok(())` on success.

**Events emitted**

| Topic                       | Data        |
|-----------------------------|-------------|
| `("adm_xfer", old_admin)`   | `new_admin` |

**Errors**

| Code | Condition        |
|------|------------------|
| 5    | `NotInitialized` |

---

### `reclaim`

Recover unclaimed tokens after the airdrop expires. Admin-only. Transfers
the contract's entire remaining token balance back to the admin.

```rust
pub fn reclaim(env: Env) -> Result<i128, AirdropError>
```

**Parameters** None (admin address is read from storage).

**Returns** The token amount transferred back to the admin.

**Events emitted**

| Topic                 | Data      |
|-----------------------|-----------|
| `("reclaimed", admin)` | `balance` |

**Errors**

| Code | Condition                                                  |
|------|------------------------------------------------------------|
| 5    | `NotInitialized`                                           |
| 7    | `NotYetExpired` — ledger timestamp is before `expiration`. |

---

### `update_merkle_root`

> **Note:** `update_merkle_root` is defined in the issue specification as a
> planned function. It is not yet present in `contracts/airdrop/src/lib.rs`.
> This section documents the intended interface for when it is implemented.

Replace the stored Merkle root with a new one. Admin-only. Use this to extend
an airdrop with additional recipients without redeploying the contract.

```rust
pub fn update_merkle_root(
    env: Env,
    new_root: BytesN<32>,
) -> Result<(), AirdropError>
```

**Parameters**

| Name       | Type         | Description              |
|------------|--------------|--------------------------|
| `new_root` | `BytesN<32>` | New 32-byte Merkle root. |

**Returns** `Ok(())` on success.

**Events emitted**

| Topic                   | Data       |
|-------------------------|------------|
| `("root_upd", admin)`   | `new_root` |

**Errors**

| Code | Condition        |
|------|------------------|
| 5    | `NotInitialized` |

---

### `upgrade`

> **Note:** `upgrade` is defined in the issue specification as a planned
> function. It is not yet present in `contracts/airdrop/src/lib.rs`. This
> section documents the intended interface for when it is implemented.

Upgrade the contract WASM to a new version. Admin-only. Uses Soroban's
built-in `update_current_contract_wasm` host function.

```rust
pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), AirdropError>
```

**Parameters**

| Name            | Type         | Description                                             |
|-----------------|--------------|---------------------------------------------------------|
| `new_wasm_hash` | `BytesN<32>` | SHA-256 hash of the new WASM uploaded to Soroban.       |

**Returns** `Ok(())` on success.

**Events emitted** None (the host-level contract update is itself observable).

**Errors**

| Code | Condition        |
|------|------------------|
| 5    | `NotInitialized` |

---

### `restore`

Restore the contract instance from archival. Soroban's state-archival
mechanism can archive instance storage once its TTL reaches zero. This
function lets **anyone** pay to restore the contract by extending instance TTL
back to `~2 years` worth of ledgers — no admin authentication required.

```rust
pub fn restore(env: Env)
```

**Parameters** None.

**Returns** Nothing (`()`).

**Events emitted** None.

**Errors** None — always succeeds if the contract is accessible.

---

### `contract_info`

> **Note:** `contract_info` is defined in the issue specification as a planned
> function. It is not yet present in `contracts/airdrop/src/lib.rs`. This
> section documents the intended interface for when it is implemented.

Return all instance-level contract state in one call. Clients use this to
reduce the number of RPC round-trips on page load instead of calling
`is_active`, `merkle_root`, `total_deposited`, `expiration`, etc. separately.

```rust
pub fn contract_info(env: Env) -> ContractInfo
```

**Parameters** None.

**Returns** A `ContractInfo` struct:

```rust
pub struct ContractInfo {
    pub admin: Address,
    pub token: Address,
    pub merkle_root: BytesN<32>,
    pub total_deposited: i128,
    pub total_claimed: i128,
    pub active: bool,
    pub expiration: u64,
}
```

| Field             | Type         | Description                                          |
|-------------------|--------------|------------------------------------------------------|
| `admin`           | `Address`    | Current admin address.                               |
| `token`           | `Address`    | SEP-41 token contract being distributed.             |
| `merkle_root`     | `BytesN<32>` | 32-byte Merkle root of the distribution tree.        |
| `total_deposited` | `i128`       | Total tokens deposited at initialisation.            |
| `total_claimed`   | `i128`       | Running total of tokens claimed so far.              |
| `active`          | `bool`       | Whether the airdrop is currently accepting claims.   |
| `expiration`      | `u64`        | Unix timestamp (seconds) after which reclaim is allowed. |

**Events emitted** None — read-only query.

**Errors** None — returns default/zero values if the contract is uninitialised.

---

### `claimed_count`

> **Note:** `claimed_count` is defined in the issue specification as a planned
> function. It is not yet present in `contracts/airdrop/src/lib.rs`. This
> section documents the intended interface for when it is implemented.

Return the number of distinct addresses that have claimed so far.

```rust
pub fn claimed_count(env: Env) -> u32
```

**Parameters** None.

**Returns** `u32` — number of addresses that have successfully claimed.

**Events emitted** None — read-only query.

**Errors** None.

---

### `total_claimed`

> **Note:** `total_claimed` is defined in the issue specification as a planned
> function. It is not yet present in `contracts/airdrop/src/lib.rs`. This
> section documents the intended interface for when it is implemented.

Return the cumulative token amount that has been claimed across all claimants.

```rust
pub fn total_claimed(env: Env) -> i128
```

**Parameters** None.

**Returns** `i128` — total tokens claimed so far; `0` if none have been claimed.

**Events emitted** None — read-only query.

**Errors** None.

---

## Existing Query Functions

These functions are present in the current contract implementation.

### `merkle_root`

```rust
pub fn merkle_root(env: Env) -> Option<BytesN<32>>
```

Returns the 32-byte Merkle root, or `None` if the contract has not been
initialised. Also extends instance storage TTL.

---

### `is_claimed`

```rust
pub fn is_claimed(env: Env, claimant: Address) -> bool
```

Returns `true` if `claimant` has already claimed. Also extends instance TTL.

---

### `is_active`

```rust
pub fn is_active(env: Env) -> bool
```

Returns `true` if the airdrop is currently accepting claims.

---

### `token`

```rust
pub fn token(env: Env) -> Option<Address>
```

Returns the SEP-41 token contract address.

---

### `admin`

```rust
pub fn admin(env: Env) -> Option<Address>
```

Returns the current admin address.

---

### `total_deposited`

```rust
pub fn total_deposited(env: Env) -> i128
```

Returns the total token amount deposited at initialisation.

---

### `expiration`

```rust
pub fn expiration(env: Env) -> Option<u64>
```

Returns the expiration timestamp in Unix seconds, or `None` if not set.
