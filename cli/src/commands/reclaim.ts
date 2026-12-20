/**
 * `merkle-airdrop reclaim`
 *
 * Reclaim unclaimed tokens from an expired airdrop. Admin only.
 *
 * The contract requires that the current ledger timestamp is at or past the
 * expiration set during initialisation. If called too early the contract
 * returns error code 7 (NotYetExpired).
 */

import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";
import { createAirdropClient, NETWORKS, AirdropContractError } from "@soroban-merkle-airdrop/sdk";

export interface ReclaimOpts {
  secretKey?: string;
}

export interface ReclaimGlobalOpts {
  network?: string;
  contractId?: string;
}

/**
 * Core reclaim logic, extracted for testability.
 * Reads `AIRDROP_CONTRACT_ID` and `STELLAR_SECRET_KEY` from env as fallbacks.
 */
export async function runReclaimAction(
  opts: ReclaimOpts,
  globalOpts: ReclaimGlobalOpts
): Promise<void> {
  const network = globalOpts.network ?? "testnet";
  const contractId = globalOpts.contractId ?? process.env.AIRDROP_CONTRACT_ID;
  const secretKey = opts.secretKey ?? process.env.STELLAR_SECRET_KEY;

  if (!contractId) {
    console.error(chalk.red("Error: --contract-id or AIRDROP_CONTRACT_ID required"));
    process.exit(1);
  }

  if (!secretKey) {
    console.error(chalk.red("Error: --secret-key or STELLAR_SECRET_KEY required"));
    process.exit(1);
  }

  const spinner = ora(`Reclaiming tokens on ${chalk.cyan(network)}...`).start();
  try {
    const preset = NETWORKS[network];
    const client = createAirdropClient({ ...preset, contractId });

    const result = await client.reclaim(secretKey);

    spinner.succeed(chalk.green("Tokens reclaimed!"));
    console.log(`\n  ${chalk.bold("Tx hash:")}  ${chalk.cyan(result.txHash)}`);
    console.log(`  ${chalk.bold("Amount:")}   ${result.amount.toString()}\n`);
  } catch (err) {
    if (err instanceof AirdropContractError && err.code === 7) {
      spinner.fail(
        chalk.red(
          "Cannot reclaim yet — the airdrop expiration timestamp has not been reached."
        )
      );
      console.error(
        chalk.red(
          "Cannot reclaim yet — the airdrop expiration timestamp has not been reached."
        )
      );
    } else {
      spinner.fail(`Error: ${(err as Error).message}`);
      console.error(`Error: ${(err as Error).message}`);
    }
    process.exit(1);
  }
}

export const reclaimCommand = new Command("reclaim")
  .description("Reclaim unclaimed tokens after airdrop expiry (admin only)")
  .option("-k, --secret-key <key>", "Admin Stellar secret key (or set STELLAR_SECRET_KEY)")
  .action(async (opts, cmd) => {
    const globalOpts = cmd.parent?.opts() ?? {};
    await runReclaimAction(opts, globalOpts);
  });
