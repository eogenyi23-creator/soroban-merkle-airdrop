# CLI Reference — `merkle-airdrop`

Reference for every command in the `merkle-airdrop` CLI (`cli/` in this
repository). The CLI wraps the TypeScript SDK ([sdk-quickstart.md](sdk-quickstart.md))
so organisers can generate trees and deploy contracts, and recipients can check
eligibility and claim without writing code.

Build and run it from the repository:

```bash
cd cli
pnpm install && pnpm build
pnpm start <command> [options]     # local development, from the cli/ directory
```

When installed as a package, the binary is named `merkle-airdrop`:

```bash
merkle-airdrop <command> [options]
```

---

## Global options

These options belong to the program itself and are placed **before** the
subcommand:

| Option | Default | Description |
|---|---|---|
| `-n, --network <network>` | `testnet` | Target network: `testnet` or `mainnet` |
| `--contract-id <id>` | — | Deployed airdrop contract address (C...); falls back to `AIRDROP_CONTRACT_ID` |
| `--rpc-url <url>` | network preset | Override the Soroban RPC endpoint (testnet `https://soroban-testnet.stellar.org`, mainnet `https://mainnet.sorobanrpc.com`) |

### Environment variables

The CLI loads a `.env` file automatically (see `cli/.env.example`):

| Variable | Used by | Replaces |
|---|---|---|
| `STELLAR_SECRET_KEY` | `claim`, `deploy`, `reclaim` | `-k / --secret-key` |
| `AIRDROP_CONTRACT_ID` | `claim`, `status`, `reclaim` | `--contract-id` |

> Prefer environment variables over `-k/--secret-key` and `--admin-key` flags:
> values passed on the command line are visible in shell history and process
> listings. The CLI prints a warning whenever a secret key is passed as a flag.

### Typical workflow

```bash
merkle-airdrop generate --input airdrop.csv --output merkle-tree.json \
  --contract-id <CONTRACT_ID>
merkle-airdrop deploy --wasm soroban_merkle_airdrop.wasm --token <TOKEN> \
  --tree merkle-tree.json --expiration <UNIX_TS> -k <ADMIN_SECRET>
merkle-airdrop status --contract-id <CONTRACT_ID>
merkle-airdrop claim --tree merkle-tree.json --address G... --contract-id <CONTRACT_ID>
```

Full deployment instructions, including building the WASM and funding keys, are
in [deploying.md](deploying.md).

---

## `generate`

Build a Merkle tree from a CSV airdrop list and write the tree JSON containing
the root and every recipient's proof. Run off-chain by the organiser before
deployment.

**Usage**

```
merkle-airdrop generate -i <csv> -o <json> -c <contractId> [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-i, --input <file>` | yes | CSV file with `address,amount` rows, one per line |
| `-o, --output <file>` | yes | Destination JSON file for the Merkle tree and proofs |
| `-c, --contract-id <address>` | yes | Deployed airdrop contract address (C...); hashed into every leaf as a domain separator, binding proofs to that contract |
| `--has-header` | no | Force-skip the first data row as a CSV header |
| `--json` | no | Print the tree JSON to stdout instead of writing `--output` (suppresses the spinner) |
| `--decimals <n>` | no | Token decimal places, used to print a human-readable total (e.g. `7` for XLM-style tokens) |

The CSV may contain blank lines and `#` comment lines. A header row whose first
field is `address` (case-insensitive) is detected and skipped automatically; use
`--has-header` when your header is named differently. Each row is validated:
addresses must be valid `G...` or `C...` Stellar strkeys and amounts must be
positive integers. All invalid rows are reported together, with line numbers,
before the command aborts.

**Example — CSV to JSON**

`airdrop.csv`:

```csv
address,amount
# Comment lines are ignored
GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN,1000
GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA,500
GBVG2QOHHFBVHAEGNF4XRUCAPAGWDROONM2LC4BK4ECCQ5RTQOO64VBW,250
```

```bash
merkle-airdrop generate \
  --input airdrop.csv \
  --output merkle-tree.json \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --decimals 7
```

Output:

```
✔ Merkle tree generated!

  Root:    9eb3a56c027bd438aec9dae40882e2c83c7aaa291bc4c162e87ee8f61a29624f
  Entries: 3
  Total:   0.0001750 (1750 raw)
  Output:  merkle-tree.json
```

The written `merkle-tree.json` contains the root, entry/amount totals, a
generation timestamp, and a `proofs` map keyed by recipient address:

```json
{
  "root": "9eb3a56c027bd438aec9dae40882e2c83c7aaa291bc4c162e87ee8f61a29624f",
  "totalEntries": 3,
  "totalAmount": "1750",
  "generatedAt": "2025-01-01T00:00:00.000Z",
  "proofs": {
    "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN": {
      "address": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
      "amount": "1000",
      "proof": ["6b1f...hex sibling hashes, leaf → root..."]
    }
  }
}
```

Pass the printed root and `totalAmount` to `deploy` (or to `initialize` — see
[deploying.md](deploying.md)). Amounts are stored as decimal strings for JSON
compatibility; consumers convert them back with `BigInt(amount)`.

---

## `claim`

Submit a claim transaction for one address, using that recipient's proof from
the tree JSON. Also supports verifying a proof or simulating a claim without
submitting anything on-chain.

**Usage**

```
merkle-airdrop claim -t <tree.json> -a <address> [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-t, --tree <file>` | yes | Merkle tree JSON produced by `generate` |
| `-a, --address <address>` | yes | The claimant's Stellar address (G...) |
| `-k, --secret-key <key>` | for live claims | Claimant's secret key (S...); falls back to `STELLAR_SECRET_KEY` |
| `--verify-only` | no | Verify the proof locally and against the on-chain root, and report claim status, without submitting a transaction. No secret key needed |
| `--dry-run` | no | Simulate the claim transaction and print the estimated fee and Soroban resource usage without submitting it |

The contract ID comes from `--contract-id` / `AIRDROP_CONTRACT_ID` (see
[global options](#global-options)); it must match the contract the tree was
generated for, since the ID is hashed into every leaf.

The command always verifies the proof locally before doing anything else, and
checks on-chain whether the address has already claimed. A successful live claim
prints the transaction hash, address, and claimed amount. Contract failures are
translated to friendly messages (already claimed, airdrop paused, invalid
proof); network failures print the raw RPC error.

**Examples**

```bash
# Live claim (secret key from environment)
export STELLAR_SECRET_KEY=S...
merkle-airdrop claim \
  --tree merkle-tree.json \
  --address GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB

# Verify eligibility only — no key, no transaction
merkle-airdrop claim \
  --tree merkle-tree.json \
  --address GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --verify-only

# Simulate the claim and print the fee estimate
merkle-airdrop claim \
  --tree merkle-tree.json \
  --address GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --dry-run
```

`--dry-run` output:

```
✔ Dry-run simulation complete (no transaction submitted)

  Estimated fee: 100105 stroops

  Resource usage:
    Instructions: 2,198,539
    Read bytes:   41,208
    Write bytes:  10,240
    Read entries: 4
    Write entries:3

Tip: remove --dry-run to submit the transaction for real.
```

For browser recipients who should never expose a secret key, use the SDK wallet
flow described in [sdk-quickstart.md](sdk-quickstart.md) or the web UI in
`web/`.

---

## `status`

Query the on-chain state of a deployed airdrop contract, optionally also
checking whether a specific address has claimed.

**Usage**

```
merkle-airdrop status [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-a, --address <address>` | no | Also report whether this address has claimed |
| `--json` | no | Print structured JSON instead of the coloured human-readable report |

The contract ID comes from `--contract-id` / `AIRDROP_CONTRACT_ID`.

**Examples**

```bash
merkle-airdrop status --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB

# Include one address's claim status
merkle-airdrop status \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --address GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN

# Machine-readable output
merkle-airdrop status \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --address GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN \
  --json
```

`--json` output (amounts as decimal strings; `null` when unset or not yet
initialised):

```json
{
  "contractId": "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "network": "testnet",
  "active": true,
  "root": "9eb3a56c027bd438aec9dae40882e2c83c7aaa291bc4c162e87ee8f61a29624f",
  "deposited": "1750",
  "remaining": "1000",
  "expiration": "1767225600",
  "decimals": 7,
  "address": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
  "claimed": false
}
```

The `address`/`claimed` keys are present only when `--address` is given. In
human-readable mode, amounts are shown as `<formatted> (<raw> raw)` when the
token's `decimals()` can be read, and the expiration line is annotated
`(EXPIRED)` once the timestamp is in the past.

---

## `deploy`

Deploy and initialise the airdrop contract programmatically via the Stellar
SDK: upload the WASM, create the contract instance, then call `initialize` with
the Merkle root, token address, total amount, and expiration.

**Usage**

```
merkle-airdrop deploy -w <wasm> --token <address> -t <tree.json> -e <timestamp> [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-w, --wasm <file>` | yes | Path to the compiled contract WASM |
| `--token <address>` | yes | SEP-41 token contract address to distribute |
| `-t, --tree <file>` | yes | Merkle tree JSON (output of `generate`) — supplies the root and total amount |
| `-e, --expiration <timestamp>` | yes | Unix timestamp (seconds) after which unclaimed tokens can be reclaimed |
| `-k, --secret-key <key>` | for live deploy | Deployer/admin secret key (S...); falls back to `STELLAR_SECRET_KEY` |
| `--dry-run` | no | Print the equivalent Stellar CLI commands instead of executing anything |

The deployer key becomes the contract admin, which later controls `pause`,
`unpause`, and `reclaim`. The deployer must hold enough XLM for the three
transactions and must have approved the token contract for `totalAmount`.

**Examples**

```bash
# Live programmatic deploy
export STELLAR_SECRET_KEY=S...
EXPIRATION=$(date -d "+30 days" +%s)   # EXPIRATION=$(date -v+30d +%s) on macOS

merkle-airdrop deploy \
  --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm \
  --token CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCAAA \
  --tree merkle-tree.json \
  --expiration "$EXPIRATION" \
  --network testnet

# Print the equivalent Stellar CLI commands instead
merkle-airdrop deploy \
  --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm \
  --token CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCAAA \
  --tree merkle-tree.json \
  --expiration "$EXPIRATION" \
  --network testnet \
  --dry-run
```

Successful live deploy output:

```
✔ Deployment complete!

  Contract ID: CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB
  WASM hash:   9f2c4b1e...
  Network:     testnet

Save the contract ID — pass it as --contract-id to claim/status commands.
```

`--dry-run` prints the equivalent Stellar CLI sequence, substituting the root
and total amount read from the tree file:

```
🚀 Stellar CLI deployment commands

1. Build the WASM:
   cargo build --manifest-path contracts/airdrop/Cargo.toml --target wasm32v1-none --release

2. Upload WASM:
   stellar contract upload --network testnet --source deployer \
       --wasm target/wasm32v1-none/release/soroban_merkle_airdrop.wasm

3. Deploy contract:
   stellar contract deploy --network testnet --source deployer --wasm-hash <WASM_HASH>

4. Initialise contract:
   stellar contract invoke --network testnet --source deployer \
       --id <CONTRACT_ID> -- initialize \
       --admin $(stellar keys address deployer) \
       --token <TOKEN_ADDRESS> \
       --merkle_root 9eb3a56c027bd438aec9dae40882e2c83c7aaa291bc4c162e87ee8f61a29624f \
       --total_amount 1750 \
       --expiration 1767225600

See docs/deploying.md for full instructions.
```

For the full manual deployment path, including the mainnet checklist, see
[deploying.md](deploying.md).

---

## `pause`

Temporarily stop the airdrop from accepting claims (admin only). Existing
claimed balances are unaffected; claims resume after `unpause`.

**Usage**

```
merkle-airdrop pause -k <adminSecretKey> [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-k, --admin-key <secretKey>` | yes | Admin Stellar secret key (S...) |
| `-n, --network <network>` | no | `testnet` \| `mainnet` (default `testnet`) |
| `--contract-id <id>` | yes | Airdrop contract address to pause |
| `--rpc-url <url>` | no | Override the RPC URL |

**Example**

```bash
merkle-airdrop pause \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --admin-key S...
```

Output:

```
✔ Airdrop paused successfully.

  Tx hash: 4f1c...a9
```

---

## `unpause`

Resume a paused airdrop (admin only) — the inverse of `pause`.

**Usage**

```
merkle-airdrop unpause -k <adminSecretKey> [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-k, --admin-key <secretKey>` | yes | Admin Stellar secret key (S...) |
| `-n, --network <network>` | no | `testnet` \| `mainnet` (default `testnet`) |
| `--contract-id <id>` | yes | Airdrop contract address to unpause |
| `--rpc-url <url>` | no | Override the RPC URL |

**Example**

```bash
merkle-airdrop unpause \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --admin-key S...
```

Output:

```
✔ Airdrop unpaused successfully.

  Tx hash: 8d02...f3
```

Use `status` to confirm `Active: yes` afterwards.

---

## `reclaim`

Recover the tokens that were never claimed once the airdrop has expired
(admin only). The contract transfers its remaining token balance back to the
admin address and emits a `reclaimed` event.

**Usage**

```
merkle-airdrop reclaim [options]
```

**Options**

| Option | Required | Description |
|---|---|---|
| `-k, --secret-key <key>` | yes | Admin Stellar secret key (S...); falls back to `STELLAR_SECRET_KEY` |
| `--contract-id <id>` | via env/global | Airdrop contract address; falls back to `AIRDROP_CONTRACT_ID` |
| `-n, --network <network>` | no | `testnet` \| `mainnet` (default `testnet`) |
| `--rpc-url <url>` | no | Override the RPC URL |

Reclaiming fails with a contract error if the current ledger time is still
before the expiration set at initialisation — check `status` first.

**Example**

```bash
merkle-airdrop reclaim \
  --contract-id CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --network testnet \
  --secret-key S...
```

Output:

```
✔ Reclaim submitted!

  Tx hash:         c31b...77
  Amount reclaimed: 1000
```

---

## Related pages

- [sdk-quickstart.md](sdk-quickstart.md) — the TypeScript SDK the CLI is built on
- [deploying.md](deploying.md) — end-to-end deployment guide
- [events.md](events.md) — contract events emitted by `initialize`, `claim`, `reclaim`, and pause/unpause
- [contract-abi.md](contract-abi.md) — the on-chain entry points each command maps to
