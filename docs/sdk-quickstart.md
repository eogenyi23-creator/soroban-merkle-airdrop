# SDK Quick Start

This guide walks through the TypeScript SDK (`@soroban-merkle-airdrop/sdk`) end
to end: installing it, building a Merkle tree, verifying proofs locally,
querying the deployed contract, submitting a claim from Node.js, and running a
browser claim flow with Freighter.

For the contract side of the workflow (building the WASM, deploying, and
calling `initialize`), see [deploying.md](deploying.md). For how the pieces fit
together, see [architecture.md](architecture.md). A runnable version of this
guide is in [`examples/full-workflow.ts`](../examples/full-workflow.ts).

---

## 1. Installation

The SDK is published as `@soroban-merkle-airdrop/sdk` and requires Node.js 20+
(amounts are handled as `bigint`, and Node 18+ `fetch` is used when fetching a
hosted tree file).

```bash
npm install @soroban-merkle-airdrop/sdk
# or
pnpm add @soroban-merkle-airdrop/sdk
```

Then import the pieces you need. Everything below is exported from the package
root:

```ts
import {
  buildMerkleTree,
  verifyProof,
  createAirdropClient,
  fetchMerkleTree,
  NETWORKS,
  AirdropError,
  AirdropContractError,
  RpcError,
} from "@soroban-merkle-airdrop/sdk";
```

A full TypeDoc reference can be generated locally:

```bash
cd sdk && pnpm docs   # generates sdk/docs/index.html
```

---

## 2. Building a Merkle tree

The organiser side of an airdrop starts with a list of
`{ address, amount }` entries. `buildMerkleTree` turns that list into a Merkle
root (which goes on-chain via `initialize`) plus one proof per recipient.

```ts
import { buildMerkleTree } from "@soroban-merkle-airdrop/sdk";

const contractId = "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

const entries = [
  { address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN", amount: 1000n },
  { address: "GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA", amount: 500n },
  { address: "GBVG2QOHHFBVHAEGNF4XRUCAPAGWDROONM2LC4BK4ECCQ5RTQOO64VBW", amount: 250n },
];

const { root, proofs } = buildMerkleTree(contractId, entries);

console.log(root);            // 64-character hex Merkle root → pass to initialize
console.log(proofs.size);     // 3

const alice = proofs.get(entries[0].address)!;
console.log(alice.amount);    // 1000n
console.log(alice.proof);     // sibling hashes (hex strings), leaf → root
```

Things to keep in mind:

- **The contract ID is part of every leaf hash.** It acts as a domain separator,
  so proofs from one deployment cannot be replayed against a second deployment
  that reuses the same root (see
  [replay-attack-analysis.md](replay-attack-analysis.md)). Pass the ID of the
  contract *you intend to deploy* — after deploying, rebuild the tree if the ID
  changed.
- **`amount` is a `bigint`** in base units (stroops-style raw amounts), not a
  JS number.
- The tree is order-independent: node hashing sorts the two children, so the
  same list produces the same root regardless of row order.
- `buildMerkleTree` throws on an empty list or duplicate addresses.

To produce the `merkle-tree.json` file that the CLI and the web UI consume,
serialise the result with amounts as decimal strings:

```ts
import { writeFile } from "fs/promises";

const treeFile = {
  root,
  totalEntries: entries.length,
  totalAmount: entries.reduce((sum, e) => sum + e.amount, 0n).toString(),
  generatedAt: new Date().toISOString(),
  proofs: Object.fromEntries(
    [...proofs.entries()].map(([address, p]) => [
      address,
      { address: p.address, amount: p.amount.toString(), proof: p.proof },
    ])
  ),
};

await writeFile("merkle-tree.json", JSON.stringify(treeFile, null, 2));
```

The CLI command `merkle-airdrop generate` produces exactly this file — see
[cli-reference.md](cli-reference.md) if you prefer not to write the loop
yourself.

---

## 3. Verifying a proof

`verifyProof` recomputes the leaf and walks the sibling hashes up to the root
entirely off-chain. Use it to sanity-check a tree file before submitting a
transaction — it costs nothing and catches corrupted files and trees built for
a different contract.

```ts
import { verifyProof } from "@soroban-merkle-airdrop/sdk";

const proof = proofs.get(entries[0].address)!;

// Signature: (root, contractId, address, amount, proof)
const valid = verifyProof(root, contractId, proof.address, proof.amount, proof.proof);
console.log(valid); // true

// Any tampering breaks the recomputed root:
verifyProof(root, contractId, proof.address, 9999n, proof.proof); // false
verifyProof(root, "CDIFFERENTCONTRACT...", proof.address, proof.amount, proof.proof); // false
```

Notes:

- `root` is the 64-character hex string (the one stored on-chain), and
  `proof` is the ordered array of sibling hashes, leaf → root.
- The second argument must be the same contract ID used when the tree was
  built. Because the contract ID is mixed into the leaf hash, a proof built for
  contract A will not verify against a root built for contract B.
- When you have a client connection (next section) you can also verify a proof
  against the **on-chain** root with `client.verifyClaimProof(proof)`, which
  returns `false` if the contract is not yet initialised.

Proofs loaded from `merkle-tree.json` arrive as plain JSON, so convert the
amount back to a `bigint` before verifying or claiming:

```ts
const entry = treeFile.proofs["GAAZI4..."];           // amount is a string here
const claimProof = {
  address: entry.address,
  amount: BigInt(entry.amount),
  proof: entry.proof,
};
```

---

## 4. Querying contract state

`createAirdropClient` returns a typed RPC client for a deployed airdrop
contract. Spread a `NETWORKS` preset and add your `contractId`:

```ts
import { createAirdropClient, NETWORKS } from "@soroban-merkle-airdrop/sdk";

const client = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  // pollTimeoutMs: 120_000,  // optional: ms to wait for tx confirmation (default 60_000)
});
```

`NETWORKS.testnet` and `NETWORKS.mainnet` provide `rpcUrl` and
`networkPassphrase`. Override `rpcUrl` if you run your own Soroban RPC node.

The read methods all simulate a read-only transaction against the RPC
endpoint — no key or signature is needed:

```ts
const [active, total, expires] = await Promise.all([
  client.isActive(),          // boolean — is the airdrop accepting claims?
  client.totalDeposited(),    // bigint — tokens deposited at initialize time
  client.expiration(),        // bigint | null — Unix seconds, null if unset
]);

if (!active) {
  console.log("Airdrop is paused or has ended.");
}
if (expires !== null) {
  console.log("Expires:", new Date(Number(expires) * 1000).toISOString());
}
```

Other queries on the same client:

| Method | Returns | Purpose |
|---|---|---|
| `client.merkleRoot()` | `string \| null` | On-chain root; compare against your tree file's `root` |
| `client.isClaimed(address)` | `boolean` | Has this address already claimed? |
| `client.remainingBalance()` | `bigint` | Current contract token balance |
| `client.tokenDecimals()` | `number \| null` | SEP-41 `decimals()` of the airdrop token, for display formatting |
| `client.verifyClaimProof(proof)` | `boolean` | Off-chain proof check against the on-chain root |

For human-readable amounts, combine `tokenDecimals()` with the exported
`formatAmount(raw, decimals)` helper (`1_000_000_0n` with 7 decimals formats
as `"1.0000000"`).

Read failures (RPC unreachable, contract not found) throw `RpcError`.

---

## 5. Submitting a claim

With a proof from `buildMerkleTree` and the claimant's secret key, one call
signs, simulates, submits, and polls the transaction:

```ts
import {
  createAirdropClient,
  NETWORKS,
  AirdropError,
  AirdropContractError,
  RpcError,
} from "@soroban-merkle-airdrop/sdk";

const client = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
});

const proof = proofs.get("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN")!;

try {
  const result = await client.claim(proof, "SCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"); // S... secret key
  console.log("Claimed", result.amount.toString(), "in tx", result.txHash);
} catch (err) {
  if (err instanceof AirdropContractError) {
    switch (err.code) {
      case AirdropError.AlreadyClaimed:
        console.error("This address has already claimed.");
        break;
      case AirdropError.InvalidProof:
        console.error("Proof rejected — tree may not match this contract.");
        break;
      case AirdropError.AirdropInactive:
        console.error("Airdrop is paused or expired.");
        break;
      case AirdropError.InsufficientFunds:
        console.error("Contract balance is too low.");
        break;
      default:
        console.error("Contract error:", err.code, err.message);
    }
  } else if (err instanceof RpcError) {
    console.error("Network error:", err.message, err.cause ?? "");
  } else {
    throw err;
  }
}
```

How to tell the two error classes apart:

- **`AirdropContractError`** — the contract itself rejected the claim during
  simulation. Its `code` matches the `AirdropError` enum (already claimed,
  invalid proof, inactive, insufficient funds). Retrying without changing
  something will not help.
- **`RpcError`** — network-level failures: RPC connection errors, submission
  failures, or the confirmation polling loop timing out (controlled by the
  optional `pollTimeoutMs` config field). Retrying later can help.

Only use the secret-key flow server-side or in scripts. In a browser, never
handle secret keys — use the wallet flow below.

---

## 6. Browser wallet flow (Freighter)

In a web app the user signs with their own wallet. The SDK splits the claim
into three steps so the secret key never leaves the wallet:

1. `client.buildClaimTransaction(proof)` — builds and simulates an unsigned
   claim transaction and returns its base64 XDR.
2. `signTransaction(xdr, { networkPassphrase })` — Freighter signs it with the
   connected account.
3. `client.submitSignedTransaction(signedXdr, proof)` — submits and polls for
   confirmation, returning the same `ClaimResult` as `claim()`.

Add the Freighter API alongside the SDK:

```bash
npm install @soroban-merkle-airdrop/sdk @stellar/freighter-api
```

A typical claim handler in a React component:

```tsx
"use client";

import { useState } from "react";
import {
  createAirdropClient,
  fetchMerkleTree,
  verifyProof,
  NETWORKS,
  RpcError,
} from "@soroban-merkle-airdrop/sdk";
import { getPublicKey, signTransaction } from "@stellar/freighter-api";

export function ClaimButton({ contractId, treeUrl }: { contractId: string; treeUrl: string }) {
  const [status, setStatus] = useState<"idle" | "claiming" | "done">("idle");

  async function handleClaim() {
    setStatus("claiming");
    try {
      // The connected wallet's public key identifies the claimant.
      const address = (await getPublicKey()).address ?? "";
      if (!address) throw new Error("Connect Freighter first.");

      // Download and validate the hosted merkle-tree.json.
      const tree = await fetchMerkleTree(treeUrl);
      const entry = tree.proofs[address];
      if (!entry) throw new Error("This address is not in the airdrop list.");

      // JSON stores amounts as strings — convert before use.
      const proof = { address, amount: BigInt(entry.amount), proof: entry.proof };

      // Verify locally before spending a fee.
      if (!verifyProof(tree.root, contractId, proof.address, proof.amount, proof.proof)) {
        throw new Error("Proof failed verification — tree may be for a different contract.");
      }

      const client = createAirdropClient({ ...NETWORKS.testnet, contractId });

      // 1. Build the unsigned transaction.
      const unsignedXdr = await client.buildClaimTransaction(proof);

      // 2. Let the user sign it with Freighter.
      const { signedTx } = await signTransaction(unsignedXdr, {
        networkPassphrase: NETWORKS.testnet.networkPassphrase,
      });

      // 3. Submit the signed transaction.
      const result = await client.submitSignedTransaction(signedTx, proof);
      console.log("Claimed", result.amount.toString(), "in tx", result.txHash);
      setStatus("done");
    } catch (err) {
      setStatus("idle");
      if (err instanceof RpcError) {
        console.error("Network error:", err.message);
      } else {
        console.error((err as Error).message);
      }
    }
  }

  return (
    <button onClick={handleClaim} disabled={status === "claiming"}>
      {status === "claiming" ? "Claiming…" : "Claim my tokens"}
    </button>
  );
}
```

Notes for the wallet flow:

- The passphrase passed to `signTransaction` must match the network the client
  was created with — use `NETWORKS.<network>.networkPassphrase` rather than a
  hard-coded string so the two can never drift apart.
- `buildClaimTransaction` uses the proof's own address as the transaction
  source account, so the connected wallet must be the address the proof was
  issued for.
- `fetchMerkleTree` validates the file's shape (`root`, `totalEntries`,
  `totalAmount`, `generatedAt`, `proofs`) but does not re-verify every proof —
  call `verifyProof` for the single address you are claiming, as above.
- Contract-level rejections (already claimed, invalid proof) still surface as
  `AirdropContractError` from `buildClaimTransaction`, and network problems as
  `RpcError` from either submit step — handle them as in section 5.

---

## Where to go next

- [cli-reference.md](cli-reference.md) — drive the same workflow from the
  `merkle-airdrop` CLI.
- [deploying.md](deploying.md) — build, deploy, and `initialize` the contract.
- [events.md](events.md) — the `init`, `claimed`, `reclaimed`, and `paused`
  events emitted by the contract.
- [`examples/full-workflow.ts`](../examples/full-workflow.ts) — runnable
  end-to-end script with a dry-run mode.
