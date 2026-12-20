/**
 * `merkle-airdrop status`
 *
 * Query the on-chain airdrop contract status and optionally check
 * whether specific addresses have claimed.
 */

import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";
import { createAirdropClient, NETWORKS, formatAmount } from "@soroban-merkle-airdrop/sdk";

export interface StatusOptions {
  address?: string;
  /** URL to merkle tree file for checking if address is in the list. */
  treeUrl?: string;
  /** When true, output structured JSON instead of coloured text. */
  json?: boolean;
  /** Output format: "text" (default), "json", or "table" (Markdown). */
  format?: string;
}

export interface StatusGlobalOptions {
  network?: string;
  contractId?: string;
  /** Override the preset RPC URL (Issue #68). */
  rpcUrl?: string;
}

/**
 * Core logic for the status command, extracted so it can be unit-tested
 * without Commander's state machine. The CLI wires this into the Command.
 */
export async function runStatusAction(
  opts: StatusOptions,
  globalOpts: StatusGlobalOptions
): Promise<void> {
  const network = globalOpts.network ?? "testnet";
  const contractId = globalOpts.contractId ?? process.env.AIRDROP_CONTRACT_ID;

  // Resolve effective output format.
  // --json is a legacy shortcut that maps to format "json".
  const format = opts.json ? "json" : (opts.format ?? "text").toLowerCase();

  const jsonMode = format === "json";
  const tableMode = format === "table";

  if (!contractId) {
    console.error(chalk.red("Error: --contract-id or AIRDROP_CONTRACT_ID required"));
    process.exit(1);
  }

  // In JSON / table mode suppress the spinner so stdout stays clean.
  const spinner = (jsonMode || tableMode)
    ? { start: () => spinner, succeed: () => {}, fail: (msg: string) => { console.error(msg); }, text: "" }
    : ora(`Querying contract on ${chalk.cyan(network)}...`).start();

  try {
    const preset = NETWORKS[network];
    const client = createAirdropClient({
      ...preset,
      // Override rpcUrl if --rpc-url was provided on the global options (Issue #68).
      ...(globalOpts.rpcUrl ? { rpcUrl: globalOpts.rpcUrl } : {}),
      contractId,
    });

    const [active, root, total, exp] = await Promise.all([
      client.isActive(),
      client.merkleRoot(),
      client.totalDeposited(),
      client.expiration(),
    ]);

    // Issue #57: query remaining balance.
    let remaining: bigint = 0n;
    try {
      remaining = await client.remainingBalance();
    } catch {
      // Non-fatal: contract may not have this function in older deployments.
    }

    // Issue #58: try to get token decimals for human-readable formatting.
    let decimals: number | null = null;
    try {
      decimals = await client.tokenDecimals();
    } catch {
      // Non-fatal: fall back to raw display.
    }

    let claimed: boolean | undefined;
    let inTree: boolean | undefined;
    if (opts.address) {
      claimed = await client.isClaimed(opts.address);
      if (opts.treeUrl) {
        try {
          const tree = await fetchMerkleTree(opts.treeUrl);
          inTree = isAddressInTree(opts.address, tree);
        } catch {
          // Non-fatal: tree URL may not be available
        }
      }
    }

    // ── JSON output (Issue #67) ───────────────────────────────────────────
    if (jsonMode) {
      const output: Record<string, unknown> = {
        contractId,
        network,
        active,
        root: root ?? null,
        deposited: total.toString(),
        remaining: remaining.toString(),
        expiration: exp !== null ? exp.toString() : null,
        decimals: decimals ?? null,
      };
      if (opts.address !== undefined) {
        output["address"] = opts.address;
        output["claimed"] = claimed;
        if (inTree !== undefined) output["inTree"] = inTree;
      }
      console.log(JSON.stringify(output));
      return;
    }

    // ── Markdown table output (Issue #571) ───────────────────────────────
    if (tableMode) {
      // Format expiration for the table cell.
      let expirationCell: string;
      if (exp === null) {
        expirationCell = "not set";
      } else {
        const expMs = Number(exp) * 1000;
        const expDate = new Date(expMs).toUTCString();
        expirationCell = Date.now() > expMs ? `${expDate} (EXPIRED)` : expDate;
      }

      console.log("| Field | Value |");
      console.log("|-------|-------|");
      console.log(`| Contract | ${contractId} |`);
      console.log(`| Network | ${network} |`);
      console.log(`| Active | ${active ? "yes" : "no"} |`);
      console.log(`| Root | ${root ?? "not initialized"} |`);
      console.log(`| Deposited | ${total.toString()} |`);
      console.log(`| Expiration | ${expirationCell} |`);
      if (opts.address !== undefined) {
        console.log(`| Address | ${opts.address} |`);
        console.log(`| Claimed | ${claimed ? "yes" : "no"} |`);
      }
      return;
    }

    // ── Human-readable output ─────────────────────────────────────────────

    /**
     * Format an amount for display, using decimals when available.
     * Shows: "100.0000000 (1000000000 raw)" when decimals are known.
     * Falls back to raw amount string when decimals are unavailable.
     */
    function displayAmount(raw: bigint): string {
      if (decimals !== null) {
        return `${formatAmount(raw, decimals)} (${raw.toString()} raw)`;
      }
      return raw.toString();
    }

    // Format expiration for display.
    let expirationLine: string;
    if (exp === null) {
      expirationLine = chalk.gray("not set");
    } else {
      const expMs = Number(exp) * 1000;
      const expDate = new Date(expMs).toUTCString();
      const nowMs = Date.now();
      if (nowMs > expMs) {
        expirationLine = `${expDate}  ${chalk.red("(EXPIRED)")}`;
      } else {
        expirationLine = expDate;
      }
    }

    (spinner as ReturnType<typeof ora>).succeed("Contract status:");
    console.log(`\n  ${chalk.bold("Contract:")}    ${chalk.cyan(contractId)}`);
    console.log(`  ${chalk.bold("Network:")}     ${network}`);
    console.log(`  ${chalk.bold("Active:")}      ${active ? chalk.green("yes") : chalk.red("no")}`);
    console.log(`  ${chalk.bold("Root:")}        ${chalk.cyan(root ?? "not initialized")}`);
    console.log(`  ${chalk.bold("Deposited:")}   ${displayAmount(total)}`);
    console.log(`  ${chalk.bold("Remaining:")}   ${displayAmount(remaining)}`);
    console.log(`  ${chalk.bold("Expiration:")}  ${expirationLine}`);

    if (opts.address) {
      let statusLabel: string;
      if (claimed) {
        statusLabel = chalk.yellow("already claimed");
      } else if (inTree === false) {
        statusLabel = chalk.red("not in airdrop list");
      } else {
        statusLabel = chalk.green("not yet claimed");
      }
      console.log(`\n  ${chalk.bold(opts.address)}: ${statusLabel}`);
    }
    console.log();
  } catch (err) {
    (spinner as { fail: (msg: string) => void }).fail(`Error: ${(err as Error).message}`);
    process.exit(1);
  }
}

export interface StatusOpts {
  address?: string;
}

export interface StatusGlobalOpts {
  network?: string;
  contractId?: string;
}

/**
 * Core status logic, extracted for testability.
 * Reads `AIRDROP_CONTRACT_ID` from env when `globalOpts.contractId` is absent.
 */
export async function runStatusAction(
  opts: StatusOpts,
  globalOpts: StatusGlobalOpts
): Promise<void> {
  const network = globalOpts.network ?? "testnet";
  const contractId = globalOpts.contractId ?? process.env.AIRDROP_CONTRACT_ID;

  if (!contractId) {
    console.error(chalk.red("Error: --contract-id or AIRDROP_CONTRACT_ID required"));
    process.exit(1);
  }

  const spinner = ora(`Querying contract on ${chalk.cyan(network)}...`).start();
  try {
    const preset = NETWORKS[network];
    const client = createAirdropClient({ ...preset, contractId });

    const [active, root, total, claimed, exp] = await Promise.all([
      client.isActive(),
      client.merkleRoot(),
      client.totalDeposited(),
      client.totalClaimed(),
      client.expiration(),
    ]);

    // Format expiration for display.
    let expirationLine: string;
    if (exp === null) {
      expirationLine = chalk.gray("not set");
    } else {
      const expMs = Number(exp) * 1000;
      const expDate = new Date(expMs).toUTCString();
      const nowMs = Date.now();
      if (nowMs > expMs) {
        expirationLine = `${expDate}  ${chalk.red("(EXPIRED)")}`;
      } else {
        expirationLine = expDate;
      }
    }

    spinner.succeed("Contract status:");
    console.log(`\n  ${chalk.bold("Contract:")}    ${chalk.cyan(contractId)}`);
    console.log(`  ${chalk.bold("Network:")}     ${network}`);
    console.log(`  ${chalk.bold("Active:")}      ${active ? chalk.green("yes") : chalk.red("no")}`);
    console.log(`  ${chalk.bold("Root:")}        ${chalk.cyan(root ?? "not initialized")}`);
    console.log(`  ${chalk.bold("Deposited:")}   ${total.toString()}`);
    console.log(`  ${chalk.bold("Claimed:")}     ${claimed.toString()}`);
    console.log(`  ${chalk.bold("Expiration:")}  ${expirationLine}`);

    if (opts.address) {
      const addressClaimed = await client.isClaimed(opts.address);
      console.log(
        `\n  ${chalk.bold(opts.address)}: ${
          addressClaimed ? chalk.yellow("already claimed") : chalk.green("not yet claimed")
        }`
      );
    }
    console.log();
  } catch (err) {
    spinner.fail(`Error: ${(err as Error).message}`);
    process.exit(1);
  }
}

export const statusCommand = new Command("status")
  .description("Query on-chain airdrop contract status")
  .option("-a, --address <address>", "Check if a specific address has claimed")
  .option("--tree-url <url>", "Merkle tree JSON URL — distinguishes 'not in list' from 'not yet claimed'")
  .option("--json", "Output structured JSON instead of coloured text")
  .option("--watch <interval>", "Re-poll every N seconds (0 = single run)", "0")
  .action(async (opts, cmd) => {
    const globalOpts = cmd.parent?.opts() ?? {};
    const interval = parseInt(opts.watch ?? "0", 10);

    if (interval <= 0) {
      await runStatusAction(opts, globalOpts);
      return;
    }

    // Watch mode: loop until SIGINT.
    const run = async () => {
      process.stdout.write("\x1Bc");
      await runStatusAction(opts, globalOpts);
    };

    // Run once immediately, then repeat every `interval` seconds.
    await run();
    const timer = setInterval(run, interval * 1000);

    // Stop cleanly on Ctrl+C.
    process.on("SIGINT", () => {
      clearInterval(timer);
      console.log(chalk.gray("\nWatch stopped."));
      process.exit(0);
    });
  });
