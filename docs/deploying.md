# Deploying soroban-merkle-airdrop

This guide walks you through every step required to deploy the Merkle airdrop contract to Stellar testnet or mainnet — from building the WASM artifact to verifying the initialised contract on-chain.

---

## Prerequisites

Before you start, ensure you have the following installed:

| Tool | Version | Install |
|---|---|---|
| Rust | stable | `rustup install stable` |
| `wasm32v1-none` target | — | `rustup target add wasm32v1-none` |
| Stellar CLI | latest | See [Stellar docs](https://developers.stellar.org/docs/tools/cli) |
| Node.js | 20+ | [nodejs.org](https://nodejs.org) |
| pnpm | 8+ | `npm install -g pnpm` |

You also need:
* A Stellar **deployer** keypair with sufficient XLM to pay for contract deployment and token deposit fees.
* A funded SEP-41 **token contract** address on your target network.
* A completed Merkle tree JSON produced by `merkle-airdrop generate` (see below).

---

## Testnet Quickstart

The fastest path to a working testnet deployment.

### 1. Fund a testnet identity

```bash
stellar keys generate deployer --network testnet
stellar keys fund deployer --network testnet   # uses Friendbot
```

### 2. Build the WASM

```bash
cargo build \
  --manifest-path contracts/airdrop/Cargo.toml \
  --target wasm32v1-none \
  --release
```

The output is at `target/wasm32v1-none/release/soroban_merkle_airdrop.wasm`.

### 3. Generate a Merkle tree from your airdrop list

Create a CSV file (`airdrop.csv`) with one `address,amount` row per recipient:

```csv
GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN,1000
GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA,500
```

Then build the tree:

```bash
cd cli
pnpm install && pnpm build
pnpm start generate --input ../airdrop.csv --output ../merkle-tree.json
```

Note the **Merkle root** printed to stdout (e.g. `0xabc123...`). You will need it during initialisation.

### 4. Upload the WASM

```bash
WASM_HASH=$(stellar contract upload \
  --network testnet \
  --source deployer \
  --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm)

echo "WASM hash: $WASM_HASH"
```

### 5. Deploy the contract

```bash
CONTRACT_ID=$(stellar contract deploy \
  --network testnet \
  --source deployer \
  --wasm-hash "$WASM_HASH")

echo "Contract ID: $CONTRACT_ID"
```

### 6. Initialise the contract

The `initialize` call deposits tokens from the deployer account into the contract and sets the Merkle root. The `--expiration` parameter is a Unix timestamp (seconds since epoch) after which unclaimed tokens can be reclaimed.

```bash
# Example: set expiration 30 days from now
EXPIRATION=$(date -d "+30 days" +%s)   # Linux
# EXPIRATION=$(date -v+30d +%s)        # macOS

stellar contract invoke \
  --network testnet \
  --source deployer \
  --id "$CONTRACT_ID" \
  -- initialize \
  --admin $(stellar keys address deployer) \
  --token <TOKEN_CONTRACT_ADDRESS> \
  --merkle_root <ROOT_FROM_STEP_3> \
  --total_amount <TOTAL_TOKENS> \
  --expiration "$EXPIRATION"
```

> **Important:** `total_amount` must equal the exact sum of all allocations in your CSV. The deployer must have approved the token contract to transfer this amount.

### 7. Verify on-chain

```bash
# Check contract status using the CLI
merkle-airdrop status --network testnet --contract-id "$CONTRACT_ID"
```

Expected output:
```
  Contract:    C...
  Network:     testnet
  Active:      yes
  Root:        abc123...
  Deposited:   <total>
  Expiration:  Thu, 01 Jan 2026 00:00:00 GMT
```

You can also query individual fields directly:

```bash
# Is the contract active?
stellar contract invoke --network testnet --id "$CONTRACT_ID" \
  -- is_active

# What is the Merkle root?
stellar contract invoke --network testnet --id "$CONTRACT_ID" \
  -- merkle_root

# When does it expire?
stellar contract invoke --network testnet --id "$CONTRACT_ID" \
  -- expiration
```

---

## Claiming Tokens

Recipients claim tokens using the CLI. Use `--verify-only` to check proof validity without submitting a transaction, or `--dry-run` to simulate the transaction and inspect the estimated fee before committing.

```bash
# Verify proof locally and against the on-chain root (no transaction submitted)
merkle-airdrop claim \
  --network testnet \
  --contract-id "$CONTRACT_ID" \
  --tree merkle-tree.json \
  --address GABC... \
  --verify-only

# Simulate the claim transaction and show fee estimate (no transaction submitted)
merkle-airdrop claim \
  --network testnet \
  --contract-id "$CONTRACT_ID" \
  --tree merkle-tree.json \
  --address GABC... \
  --secret-key SABC... \
  --dry-run

# Submit the claim transaction
merkle-airdrop claim \
  --network testnet \
  --contract-id "$CONTRACT_ID" \
  --tree merkle-tree.json \
  --address GABC... \
  --secret-key SABC...
```

> **Tip:** pass `STELLAR_SECRET_KEY` as an environment variable instead of `--secret-key` to avoid the key appearing in shell history.

---

## Mainnet Checklist

Deploying to mainnet involves real funds. Work through each item before proceeding.

- [ ] **Audit your Merkle tree.** Re-run `merkle-airdrop generate` and verify the root matches your records.
- [ ] **Test on testnet first.** Run through the entire testnet quickstart with the same CSV.
- [ ] **Fund the deployer wallet.** Ensure it has enough XLM to cover contract deployment, storage rent, and the token deposit transaction.
- [ ] **Set a reasonable expiration.** A 90–180 day window is typical. Too short and legitimate claimants miss out; too long and capital is locked unnecessarily.
- [ ] **Double-check total_amount.** It must match the sum of all allocations exactly. Excess tokens are locked until `reclaim()` is called after expiration.
- [ ] **Secure the deployer keypair.** After `initialize`, the `admin` address controls `set_active`, `transfer_admin`, and `reclaim`. Store the key in a hardware wallet or multi-sig.
- [ ] **Verify the token address.** Confirm the SEP-41 token contract address is the correct asset on mainnet.

Once ready, follow the same steps as the testnet quickstart but with `--network mainnet`:

```bash
# Build (same as testnet)
cargo build \
  --manifest-path contracts/airdrop/Cargo.toml \
  --target wasm32v1-none \
  --release

# Upload
WASM_HASH=$(stellar contract upload \
  --network mainnet \
  --source deployer \
  --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm)

# Deploy
CONTRACT_ID=$(stellar contract deploy \
  --network mainnet \
  --source deployer \
  --wasm-hash "$WASM_HASH")

# Initialise (with expiration)
EXPIRATION=$(date -d "+90 days" +%s)

stellar contract invoke \
  --network mainnet \
  --source deployer \
  --id "$CONTRACT_ID" \
  -- initialize \
  --admin $(stellar keys address deployer) \
  --token <TOKEN_CONTRACT_ADDRESS> \
  --merkle_root <ROOT> \
  --total_amount <TOTAL> \
  --expiration "$EXPIRATION"
```

---

## GitHub Actions: `deploy.yml`

The repository ships a manual GitHub Actions workflow at `.github/workflows/deploy.yml` that automates the build-upload-deploy-initialise sequence.

### Inputs

| Input | Required | Description |
|---|---|---|
| `network` | Yes | `testnet` or `mainnet` |
| `merkle_root` | Yes | 32-byte hex root from `merkle-airdrop generate` |
| `total_amount` | Yes | Total tokens to deposit |
| `token_address` | Yes | SEP-41 token contract address |
| `expiration` | Yes | Unix timestamp after which reclaim is permitted |

### Secret required

Add your deployer secret key as a repository secret named `DEPLOYER_SECRET_KEY` (Settings → Secrets and variables → Actions).

### Environments and the mainnet approval gate

The workflow uses [GitHub Actions environments](https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment) to enforce a human-approval step before any mainnet deployment.

| Environment | Approval required | Purpose |
|---|---|---|
| `testnet` | No | Automated testnet deploys — runs immediately |
| `mainnet` | **Yes** | Requires at least one reviewer to approve before the job starts |

**One-time setup (do this before your first mainnet deploy):**

1. In your repository go to **Settings → Environments**.
2. Click **New environment** and name it exactly `mainnet`.
3. Under **Deployment protection rules**, enable **Required reviewers** and add
   one or more GitHub users or teams who are authorised to approve mainnet deploys.
4. Optionally set a **Wait timer** (e.g. 5 minutes) to give reviewers time to notice
   the pending deployment.
5. Repeat steps 2–4 to create a `testnet` environment — leave it with **no** required
   reviewers so testnet deploys continue to run automatically.

> If the `mainnet` environment does not exist the deploy job will still run, but
> without any approval gate. Always configure the environment before the first
> mainnet use.

### Running the workflow

1. Go to **Actions → Deploy Contract → Run workflow**.
2. Select the target network, fill in all inputs, and click **Run workflow**.
3. **Mainnet only:** the job will pause at the environment gate. An authorised
   reviewer must open the workflow run and click **Review deployments → Approve**.
4. The workflow prints the final `Contract ID` and `WASM hash` in the job summary.

### What the workflow does

1. Checks out the repository and installs the Rust toolchain with `wasm32v1-none`.
2. Builds the WASM artifact.
3. Installs the Stellar CLI.
4. Adds the deployer identity from `DEPLOYER_SECRET_KEY`.
5. Uploads the WASM and captures the hash.
6. Deploys the contract and captures the contract ID.
7. Calls `initialize` with all provided inputs including `--expiration`.

---

## Reclaiming Unclaimed Tokens

After the expiration timestamp has passed, the admin can recover any tokens that were never claimed:

```bash
stellar contract invoke \
  --network <testnet|mainnet> \
  --source deployer \
  --id "$CONTRACT_ID" \
  -- reclaim
```

This transfers the remaining contract balance back to the admin address and emits a `reclaimed` event.

---

## Transferring Admin Ownership

To rotate the admin key (e.g. after a key compromise or team change):

```bash
stellar contract invoke \
  --network <testnet|mainnet> \
  --source <current-admin-key> \
  --id "$CONTRACT_ID" \
  -- transfer_admin \
  --new_admin <NEW_ADMIN_ADDRESS>
```

The old admin must authorise this call. After it succeeds, only the new admin can call `set_active`, `reclaim`, and `transfer_admin`.

---

## State archival and TTL management

Soroban contracts run on a ledger where every piece of stored data has a finite lifetime. Understanding how that works prevents silent failures during a live airdrop.

### What state archival is

Soroban stores contract data as individual ledger entries, and each entry carries a **TTL (time-to-live)** measured in ledgers. When an entry's TTL counts down to zero, the entry is **archived**: it disappears from the active ledger state and the contract behaves as if it does not exist. No error is surfaced to callers — claims simply stop working.

TTL counts down in ledger sequences, not wall-clock time, though the two track closely. On Stellar mainnet one ledger closes approximately every 5 seconds, so ledger-based durations map predictably to calendar time.

### Default TTL (~2 years)

The contract uses a default TTL of **12,614,400 ledgers** for both instance storage and per-claimant `Claimed` entries. At ~5 seconds per ledger this is approximately **2 years** from the last time the entry was refreshed.

You can override both values at `initialize` time:

```bash
stellar contract invoke \
  --network <testnet|mainnet> \
  --source deployer \
  --id "$CONTRACT_ID" \
  -- initialize \
  --admin <ADMIN_ADDRESS> \
  --token <TOKEN_ADDRESS> \
  --merkle_root <ROOT> \
  --total_amount <TOTAL> \
  --expiration <EXPIRATION_TIMESTAMP> \
  --instance_ttl <LEDGERS> \
  --claimed_ttl <LEDGERS>
```

For a multi-year airdrop, set both values higher than the default at deploy time rather than relying on manual restores later.

### Automatic TTL refresh on queries

Every read query — `is_claimed`, `merkle_root`, `is_active`, `expiration`, and similar — extends the **instance TTL** back to its configured maximum. As long as users are actively querying the contract, archival of the instance entry is unlikely. No special maintenance transaction is required during normal operation.

### Recovering an archived contract

If the contract is archived, all claims stop working silently — the contract appears not to exist on-chain. Call `restore()` to recover it. No admin auth is required; anyone can call it:

```bash
stellar contract invoke \
  --network <testnet|mainnet> \
  --source anyone \
  --id "$CONTRACT_ID" \
  -- restore
```

`restore()` bumps the instance TTL back to the configured `instance_ttl` value. After it completes, the contract resumes normal operation and existing claims are unaffected.

### Per-claimant `Claimed` entries and double-claim risk

Each successful claim writes a persistent `Claimed(address)` ledger entry with its own TTL (controlled by `--claimed_ttl`). If this entry is archived, `is_claimed()` returns `false` for that address — which would allow the same address to claim a second time.

The contract mitigates this automatically: every `is_claimed` query refreshes the `Claimed` entry TTL for that address. For the vast majority of airdrops this is sufficient. For long-running airdrops that extend beyond the configured TTL window (default ~2 years), monitor `Claimed` entries and restore them if needed to prevent double-claims.

### Monitoring and production recommendations

- Monitor the instance TTL via [Stellar Expert](https://stellar.expert) and call `restore()` before it reaches zero.
- Set a longer `--instance_ttl` (and `--claimed_ttl`) at deploy time for multi-year airdrops rather than relying on reactive restores.
- After the airdrop ends and `reclaim()` has been called, state archival is no longer a concern — there is nothing left to protect.

---

## Troubleshooting

**`AlreadyInitialized` error on `initialize`**
The contract has already been initialised. Each deployed contract ID can only be initialised once. Deploy a new contract if you need to start over.

**`ZeroAmount` error on `initialize`**
`total_amount` must be greater than zero.

**`NotYetExpired` error on `reclaim`**
The current ledger timestamp is before the expiration you set. Wait until the expiration has passed.

**Contract not found / archived**
If the contract's storage TTL expired, call `restore` to bring it back:

```bash
stellar contract invoke --network testnet --id "$CONTRACT_ID" -- restore
```

Anyone can call `restore` — no admin auth required.
