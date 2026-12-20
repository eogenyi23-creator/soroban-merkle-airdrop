# Integration Guide

This guide is for developers building dApps that integrate the `soroban-merkle-airdrop` contract. It covers contract address discovery, SDK setup, the full eligibility-check and claim flows, event reading, error handling, and rate-limit management.

## Contract Address Discovery

The contract is deployed separately on testnet and mainnet. The canonical source for current contract IDs is the project's README and GitHub Releases page — always check there first, because testnet deployments are periodically reset when Stellar upgrades its testnet infrastructure, and a stale contract ID will produce RPC errors.

**Stellar Expert** (https://stellar.expert) provides a searchable block explorer for both networks. Navigate to the "Contracts" section and search by contract ID to verify a deployment is live and to inspect its transaction history.

**GitHub Releases** — each tagged release in this repository includes the deployed contract IDs for both networks in the release notes. Visit:

```
https://github.com/eogenyi23-creator/soroban-merkle-airdrop/releases
```

**Stellar CLI** — if you have the CLI installed and the contract has a named alias in your local config, you can retrieve the ID with:

```bash
stellar contract id --network testnet --alias soroban-merkle-airdrop
```

For a contract deployed directly by address (no alias), use `stellar contract info` to inspect a known ID:

```bash
stellar contract info --network testnet --id <CONTRACT_ID>
```

> **Testnet resets:** Stellar's testnet is occasionally reset, which wipes all contract state. After a reset, the contract must be redeployed and a new contract ID is issued. The mainnet contract ID is permanent. Always check the project README for the current IDs before hardcoding anything.

## SDK Setup

Install the TypeScript SDK with npm or pnpm:

```bash
npm install @soroban-merkle-airdrop/sdk
# or
pnpm add @soroban-merkle-airdrop/sdk
```

The SDK is published as ESM and ships TypeScript types. It works in Node.js 18+ and in modern browsers via any ESM-compatible bundler (Vite, Next.js, webpack 5+).

### Node.js (CommonJS or ESM)

```ts
import {
  createAirdropClient,
  NETWORKS,
  buildMerkleTree,
  verifyProof,
} from '@soroban-merkle-airdrop/sdk';

// Connect to testnet
const testnetClient = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: 'CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
});

// Connect to mainnet
const mainnetClient = createAirdropClient({
  ...NETWORKS.mainnet,
  contractId: 'CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
});
```

`NETWORKS.testnet` pre-configures `rpcUrl: 'https://soroban-testnet.stellar.org'` and `networkPassphrase: 'Test SDF Network ; September 2015'`. `NETWORKS.mainnet` uses `rpcUrl: 'https://mainnet.sorobanrpc.com'` and `networkPassphrase: 'Public Global Stellar Network ; September 2015'`. You can override either field when calling `createAirdropClient` — for example, to point at a dedicated RPC node.

### Browser (ESM via Vite or Next.js)

```ts
// Same import — the SDK is ESM-first
import { createAirdropClient, NETWORKS } from '@soroban-merkle-airdrop/sdk';

const client = createAirdropClient({
  ...NETWORKS.mainnet,
  contractId: import.meta.env.VITE_CONTRACT_ID,  // or process.env.NEXT_PUBLIC_CONTRACT_ID
});
```

The `NetworkConfig` type describes the full configuration object accepted by `createAirdropClient`:

```ts
import type { NetworkConfig } from '@soroban-merkle-airdrop/sdk';

const config: NetworkConfig = {
  rpcUrl: 'https://mainnet.sorobanrpc.com',
  networkPassphrase: 'Public Global Stellar Network ; September 2015',
  contractId: 'C...',
};
```

## Eligibility Check Flow

Before submitting a claim transaction, verify the address off-chain against the Merkle tree and confirm on-chain that the address has not already claimed. This two-step check gives users a fast, cheap eligibility answer without spending a transaction fee.

**Step 1 — Load the Merkle tree data.** The deployer publishes a `merkle-tree.json` file (produced by the CLI's `generate` command) alongside the contract deployment. Host it on IPFS, a CDN, or a public storage bucket and distribute the URL with your dApp.

**Step 2 — Look up the address in the proofs map.** If the address is absent, it is not in the airdrop.

**Step 3 — Verify the proof off-chain** using `verifyProof`. This costs nothing and catches corrupted or mismatched data before hitting the network.

**Step 4 — Check on-chain claim status** with `client.isClaimed(address)`. This is a read-only RPC call and confirms the address has not already claimed.

```ts
import { createAirdropClient, verifyProof, NETWORKS } from '@soroban-merkle-airdrop/sdk';
import type { ClaimProof, MerkleTreeResult } from '@soroban-merkle-airdrop/sdk';

// Load merkle-tree.json (Node.js: fs.readFile; browser: fetch)
const treeData: MerkleTreeResult = await fetch(
  'https://cdn.example.com/merkle-tree.json'
).then((r) => r.json());

const address = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN';
const proof: ClaimProof | undefined = treeData.proofs.get(address);

if (!proof) {
  console.log('Address is not in the airdrop.');
  process.exit(0);
}

// Off-chain proof verification — free and instant
const valid = verifyProof(treeData.root, address, proof.amount, proof.proof);
if (!valid) {
  throw new Error('Proof verification failed — tree data may be corrupted.');
}

// On-chain status check
const client = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: 'C...',
});

const alreadyClaimed = await client.isClaimed(address);
if (alreadyClaimed) {
  console.log('This address has already claimed its tokens.');
} else {
  console.log(`Eligible for ${proof.amount} tokens. Proceed to claim.`);
}
```

> **Note on proofs map serialisation:** `buildMerkleTree` returns `proofs` as a JavaScript `Map`. When serialising to JSON, convert to an object (`Object.fromEntries(proofs)`) and back (`new Map(Object.entries(data.proofs))`) since `JSON.stringify` does not natively handle `Map`.

## Claim Flow

There are two paths: a server-side or CLI claim that holds the signer's secret key directly, and a browser claim that delegates signing to the Freighter wallet extension.

### Server-side / CLI claim

Call `client.claim(proof, secretKey)` with the `ClaimProof` and the claimant's Stellar secret key. The SDK builds, signs, and submits the transaction in a single call and returns a `ClaimResult`.

```ts
import { createAirdropClient, NETWORKS } from '@soroban-merkle-airdrop/sdk';
import type { ClaimProof, ClaimResult } from '@soroban-merkle-airdrop/sdk';

const client = createAirdropClient({
  ...NETWORKS.testnet,
  contractId: 'C...',
});

const proof: ClaimProof = {
  address: 'GAAZI4...',
  amount: 1000n,
  proof: ['<sibling_hash_1_hex>', '<sibling_hash_2_hex>'],
};

const result: ClaimResult = await client.claim(proof, 'SXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX');
console.log('Claimed! Transaction hash:', result.transactionHash);
```

Never pass a secret key in a browser environment. Use the Freighter path below instead.

### Browser claim with Freighter

Freighter is the standard browser wallet for Stellar. The flow is:

1. Call `client.buildClaimTransaction(proof)` to get an unsigned transaction in XDR format.
2. Ask Freighter to sign it with `signTransaction` from `@stellar/freighter-api`.
3. Submit the signed XDR with `client.submitSignedTransaction(signedXdr, proof)`.

Install Freighter API:

```bash
npm install @stellar/freighter-api
# or
pnpm add @stellar/freighter-api
```

```ts
import { getPublicKey, signTransaction, isConnected } from '@stellar/freighter-api';
import { createAirdropClient, verifyProof, NETWORKS } from '@soroban-merkle-airdrop/sdk';
import type { ClaimProof } from '@soroban-merkle-airdrop/sdk';

const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015'; // or mainnet passphrase
const CONTRACT_ID = 'C...';

async function claimWithFreighter(proof: ClaimProof): Promise<string> {
  // 1. Confirm Freighter is available and connected
  const connected = await isConnected();
  if (!connected) {
    throw new Error('Freighter wallet is not installed or not connected.');
  }

  // 2. Retrieve the user's public key to validate it matches the proof
  const publicKey = await getPublicKey();
  if (publicKey !== proof.address) {
    throw new Error(
      `Connected wallet (${publicKey}) does not match the proof address (${proof.address}).`
    );
  }

  // 3. Build the unsigned transaction
  const client = createAirdropClient({
    ...NETWORKS.testnet,
    contractId: CONTRACT_ID,
  });

  const unsignedXdr = await client.buildClaimTransaction(proof);

  // 4. Ask Freighter to sign
  const signedXdr = await signTransaction(unsignedXdr, {
    networkPassphrase: NETWORK_PASSPHRASE,
  });

  // 5. Submit the signed transaction
  const result = await client.submitSignedTransaction(signedXdr, proof);
  console.log('Claim submitted! Transaction hash:', result.transactionHash);
  return result.transactionHash;
}
```

Handle the case where the user rejects the signing request — `signTransaction` throws when the user denies the popup, so wrap the call in try/catch (see Section 6 for the full error-handling pattern).

## Reading Events

The contract emits three Soroban events:

| Event name | When emitted | Key fields |
|---|---|---|
| `init` | On `initialize` | `admin`, `token`, `root`, `total_amount`, `expiration` |
| `claimed` | On each successful `claim` | `claimant`, `amount` |
| `reclaimed` | When admin reclaims unclaimed tokens | `admin`, `amount` |

Events are queryable via the Soroban RPC `getEvents` method. The `@stellar/stellar-sdk` exposes this through `rpc.Server.getEvents`.

```ts
import { rpc, xdr } from '@stellar/stellar-sdk';

const server = new rpc.Server('https://soroban-testnet.stellar.org', {
  allowHttp: false,
});

const CONTRACT_ID = 'C...';

// Query the last 1000 ledgers for 'claimed' events on this contract
const response = await server.getEvents({
  startLedger: (await server.getLatestLedger()).sequence - 1000,
  filters: [
    {
      type: 'contract',
      contractIds: [CONTRACT_ID],
      topics: [
        // First topic is the event name as a Symbol SCVal
        [xdr.ScVal.scvSymbol('claimed').toXDR('base64')],
      ],
    },
  ],
  limit: 100,
});

for (const event of response.events) {
  // event.topic is an array of base64-encoded XDR ScVal
  // event.value is the event body (also base64-encoded XDR ScVal)
  console.log('Claimed event at ledger', event.ledger, ':', event.value);
}
```

**Pagination:** `getEvents` accepts a `cursor` field for paginating through large result sets. Use the `pagingToken` from the last event in a response as the cursor for the next request.

**Horizon (alternative):** Horizon's `/transactions` and `/operations` endpoints expose Soroban event data under `result_meta_xdr`. For historical queries across a large ledger range, Horizon is often easier to work with than repeated `getEvents` calls, though parsing the XDR is more involved. Use the [js-stellar-sdk](https://github.com/stellar/js-stellar-sdk) `TransactionMeta` helpers to decode `result_meta_xdr`.

## Error Handling

The SDK surfaces two error classes. Import them alongside your other SDK types:

```ts
import { AirdropContractError, AirdropError, RpcError } from '@soroban-merkle-airdrop/sdk';
```

`AirdropContractError` wraps errors returned by the contract itself. Its `code` property maps to the `AirdropError` enum:

| Code | `AirdropError` variant | Meaning |
|---|---|---|
| 1 | `AlreadyClaimed` | The address has already claimed its allocation |
| 2 | `InvalidProof` | The submitted Merkle proof does not match the on-chain root |
| 3 | `AirdropInactive` | The contract has been paused by the admin |
| 4 | `InsufficientFunds` | The contract's token balance is too low to cover the claim |
| 5 | `Unauthorized` | The caller is not permitted to perform the requested action |

`RpcError` wraps network-level failures: timeouts, 429 rate-limit responses, and RPC node errors.

```ts
import {
  createAirdropClient,
  NETWORKS,
  AirdropContractError,
  AirdropError,
  RpcError,
} from '@soroban-merkle-airdrop/sdk';
import type { ClaimProof } from '@soroban-merkle-airdrop/sdk';

const client = createAirdropClient({ ...NETWORKS.testnet, contractId: 'C...' });

async function safeClaim(proof: ClaimProof, secretKey: string): Promise<void> {
  // Check contract is active before attempting the claim — better UX than
  // letting the transaction fail on-chain.
  const active = await client.isActive();
  if (!active) {
    console.error('The airdrop is currently paused. Try again later.');
    return;
  }

  try {
    const result = await client.claim(proof, secretKey);
    console.log('Claimed! Tx hash:', result.transactionHash);
  } catch (err) {
    if (err instanceof AirdropContractError) {
      switch (err.code) {
        case AirdropError.AlreadyClaimed:
          console.error('This address has already claimed its tokens.');
          break;
        case AirdropError.InvalidProof:
          console.error(
            'The Merkle proof is invalid. Make sure you are using the correct merkle-tree.json for this contract deployment.'
          );
          break;
        case AirdropError.AirdropInactive:
          // Can happen even after the isActive() check if the contract was
          // paused between the check and the transaction landing.
          console.error('The airdrop was paused. Please try again later.');
          break;
        case AirdropError.InsufficientFunds:
          console.error(
            'The contract has run out of tokens. Contact the airdrop administrator.'
          );
          break;
        case AirdropError.Unauthorized:
          console.error('This operation is restricted to the contract admin.');
          break;
        default:
          console.error('Unknown contract error, code:', err.code);
      }
    } else if (err instanceof RpcError) {
      console.error('RPC error communicating with the Stellar network:', err.message);
    } else {
      throw err; // re-throw unexpected errors
    }
  }
}
```

Always call `client.isActive()` before presenting a claim button in your UI. Showing "Claim" when the contract is paused causes a confusing failed transaction with an `AirdropInactive` error. Poll `isActive()` on page load and disable the button when it returns `false`.

## Rate Limits

The public Soroban RPC endpoints apply rate limits. Typical limits are around 100 requests per second per IP address, though the exact figures are not guaranteed and can change without notice. Under sustained load — for example, many users triggering eligibility checks simultaneously — your dApp can hit these limits.

When the RPC node returns an HTTP 429 (Too Many Requests), the SDK surfaces it as an `RpcError`. Catch it and back off before retrying:

```ts
import { RpcError } from '@soroban-merkle-airdrop/sdk';

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 5,
  baseDelayMs = 200
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const isRateLimit =
        err instanceof RpcError && err.message.includes('429');
      const isLastAttempt = attempt === maxAttempts;

      if (!isRateLimit || isLastAttempt) throw err;

      const delay = baseDelayMs * 2 ** (attempt - 1); // 200ms, 400ms, 800ms…
      console.warn(`Rate limited. Retrying in ${delay}ms (attempt ${attempt}/${maxAttempts})`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  // TypeScript requires a return here but the loop always returns or throws.
  throw new Error('Unreachable');
}

// Usage
const claimed = await withRetry(() => client.isClaimed(address));
```

**For production dApps**, avoid relying on the shared public endpoints. Instead, use a dedicated Soroban RPC provider:

- [Ankr](https://www.ankr.com/rpc/stellar/) — managed Soroban RPC with higher rate limits
- [QuickNode](https://www.quicknode.com/chains/xlm) — Stellar RPC nodes with SLA guarantees
- Self-hosted Soroban RPC node — full control, no shared rate limits; see the [Soroban RPC documentation](https://developers.stellar.org/network/soroban-rpc/admin-guide) for setup instructions

Pass your provider's RPC URL when creating the client:

```ts
const client = createAirdropClient({
  rpcUrl: 'https://your-dedicated-rpc.example.com',
  networkPassphrase: 'Public Global Stellar Network ; September 2015',
  contractId: 'C...',
});
```

Caching read-only results (such as `isClaimed` and `isActive`) in your application layer also reduces RPC call volume significantly. A short TTL of 15–30 seconds is appropriate for most airdrop UIs.
