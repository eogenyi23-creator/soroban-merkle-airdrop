/**
 * Tests for `merkle-airdrop completion`.
 *
 * The generators build their scripts from a commander program, so the tests
 * assemble a program shaped like the real CLI (global flags plus the same
 * commands) and drive the `completion` command through `parseAsync`.
 */

import { describe, expect, it, vi, afterEach } from "vitest";
import { Command } from "commander";
import { bashCompletionScript, completionCommand, zshCompletionScript } from "./completion.js";
import { generateCommand } from "./generate.js";
import { claimCommand } from "./claim.js";
import { statusCommand } from "./status.js";
import { deployCommand } from "./deploy.js";

function buildProgram(): Command {
  const program = new Command();
  program
    .name("merkle-airdrop")
    .description("Create and manage Merkle tree airdrops on Stellar / Soroban")
    .version("0.1.0")
    .option("-n, --network <network>", 'Stellar network ("testnet" or "mainnet")', "testnet")
    .option("--contract-id <id>", "Airdrop contract address")
    .option("--rpc-url <url>", "Override RPC URL");
  program.addCommand(generateCommand);
  program.addCommand(claimCommand);
  program.addCommand(statusCommand);
  program.addCommand(deployCommand);
  program.addCommand(completionCommand);
  return program;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("completion script generators", () => {
  it("lists every CLI command and its flags in the bash script", () => {
    const script = bashCompletionScript(buildProgram());
    expect(script).toContain("complete -F _merkle_airdrop merkle-airdrop");
    for (const command of ["generate", "claim", "status", "deploy", "completion"]) {
      expect(script).toContain(command);
    }
    expect(script).toContain("--tree");
    expect(script).toContain("--network");
    expect(script).toContain("compgen -W");
  });

  it("lists every CLI command and its flags in the zsh script", () => {
    const script = zshCompletionScript(buildProgram());
    expect(script).toContain("#compdef merkle-airdrop");
    expect(script).toContain("compdef _merkle_airdrop merkle-airdrop");
    for (const command of ["generate", "claim", "status", "deploy", "completion"]) {
      expect(script).toContain(command);
    }
    expect(script).toContain("_describe 'command' subcmds");
    expect(script).toContain("--tree");
  });
});

describe("merkle-airdrop completion", () => {
  it("prints a bash completion script by default and on --shell bash", async () => {
    for (const argv of [
      ["node", "cli", "completion"],
      ["node", "cli", "completion", "--shell", "bash"],
    ]) {
      const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      await buildProgram().parseAsync(argv);
      const printed = stdout.mock.calls.map((c) => String(c[0])).join("");
      expect(printed).toContain("complete -F _merkle_airdrop merkle-airdrop");
      expect(printed).toContain("compgen -W");
    }
  });

  it("prints a zsh completion script for --shell zsh", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    await buildProgram().parseAsync(["node", "cli", "completion", "--shell", "zsh"]);
    const printed = stdout.mock.calls.map((c) => String(c[0])).join("");
    expect(printed).toContain("#compdef merkle-airdrop");
    expect(printed).toContain("compdef _merkle_airdrop merkle-airdrop");
  });
});
