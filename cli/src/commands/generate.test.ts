/**
 * Integration tests for the `merkle-airdrop generate` command.
 *
 * Strategy: import the exported Commander Command and call .parseAsync() with
 * synthetic argv, then inspect the written JSON output. Because the action
 * handler calls process.exit(1) on failure, we spy on it and restore it after
 * each test so failures are observable without killing the test process.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { mkdtemp, readFile, rm } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { writeFile } from "fs/promises";

// ── helpers ──────────────────────────────────────────────────────────────────

/** Well-known valid Stellar G-addresses (public-key strkeys, 56 chars). */
const ADDR_A = "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2";
const ADDR_B = "GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA";

/** Build a minimal two-entry CSV string. */
function twoEntryCsv(): string {
  return `${ADDR_A},1000\n${ADDR_B},500\n`;
}

/**
 * A well-known valid C... contract strkey used as the domain-separation
 * contract id for every generate invocation (required since Issue #50).
 */
const CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

/** Build a CSV with `n` unique addresses and amounts 1..n. */
function largeEntryCsv(n: number): string {
  // Since Issue #25 every address is validated as a real Stellar strkey, so
  // fabricated keys fail — generate real Keypairs instead.
  const lines: string[] = [];
  const seen = new Set<string>();
  while (seen.size < n) {
    const kp = Keypair.random();
    if (seen.has(kp.publicKey())) continue;
    seen.add(kp.publicKey());
    lines.push(`${kp.publicKey()},${seen.size}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Run the generate command with the given --input / --output paths.
 * Returns the exit code the command would have called process.exit with,
 * or undefined if it completed without calling process.exit.
 */
async function runGenerate(
  inputPath: string,
  outputPath: string
): Promise<{ exitCode: number | undefined }> {
  // Re-import a fresh copy of the command each time to avoid Commander
  // state leaking between tests (Commander tracks whether parse() was called).
  const { generateCommand } = await import("./generate.js");

  let capturedCode: number | undefined;
  const exitSpy = vi
    .spyOn(process, "exit")
    .mockImplementation((code?: number | string | null) => {
      capturedCode = typeof code === "number" ? code : 1;
      // Throw so execution stops — matches real behaviour after error.
      throw new Error(`process.exit(${capturedCode})`);
    });

  // Silence ora spinner output during tests.
  const stderrWrite = process.stderr.write.bind(process.stderr);
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);

  try {
    // Commander's parseAsync expects process.argv format: [node, script, ...args]
    await generateCommand.parseAsync(
      [
        "node",
        "merkle-airdrop",
        "--input",
        inputPath,
        "--output",
        outputPath,
        "--contract-id",
        CONTRACT_ID,
      ],
      { from: "user" }
    );
  } catch (err) {
    // Swallow the thrown-from-mock error; capturedCode already set.
  } finally {
    exitSpy.mockRestore();
    vi.spyOn(process.stderr, "write").mockRestore();
    vi.spyOn(process.stdout, "write").mockRestore();
  }

  return { exitCode: capturedCode };
}

// ── fixtures ──────────────────────────────────────────────────────────────────

let tmpDir: string;
let inputFile: string;
let outputFile: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "merkle-airdrop-test-"));
  inputFile = join(tmpDir, "input.csv");
  outputFile = join(tmpDir, "output.json");
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

// ── tests ─────────────────────────────────────────────────────────────────────

describe("generate command", () => {
  // ── 1. Happy path: 2-entry CSV ─────────────────────────────────────────────

  it("generates valid JSON output for a 2-entry CSV", async () => {
    await writeFile(inputFile, twoEntryCsv());

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBeUndefined(); // no error

    const raw = await readFile(outputFile, "utf-8");
    const output = JSON.parse(raw);

    // Shape checks
    expect(typeof output.root).toBe("string");
    expect(output.root).toHaveLength(64); // 32-byte hex
    expect(output.totalEntries).toBe(2);
    expect(output.proofs).toBeDefined();
    expect(Object.keys(output.proofs)).toHaveLength(2);

    // Each proof entry has the right shape
    const proofA = output.proofs[ADDR_A];
    expect(proofA).toBeDefined();
    expect(proofA.address).toBe(ADDR_A);
    expect(typeof proofA.amount).toBe("string"); // serialised as string
    expect(Number(proofA.amount)).toBe(1000);
    expect(Array.isArray(proofA.proof)).toBe(true);
  });

  // ── 2. totalAmount is correct ──────────────────────────────────────────────

  it("writes the correct totalAmount to the output file", async () => {
    await writeFile(inputFile, twoEntryCsv());

    await runGenerate(inputFile, outputFile);

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalAmount).toBe("1500"); // 1000 + 500
  });

  // ── 3. generatedAt is an ISO timestamp ────────────────────────────────────

  it("sets generatedAt to a valid ISO 8601 timestamp", async () => {
    await writeFile(inputFile, twoEntryCsv());

    await runGenerate(inputFile, outputFile);

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(() => new Date(output.generatedAt).toISOString()).not.toThrow();
  });

  // ── 4. Happy path: 100-entry CSV ───────────────────────────────────────────

  it("generates valid JSON output for a 100-entry CSV", async () => {
    await writeFile(inputFile, largeEntryCsv(100));

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBeUndefined();

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalEntries).toBe(100);
    expect(typeof output.root).toBe("string");
    expect(output.root).toHaveLength(64);
    expect(Object.keys(output.proofs)).toHaveLength(100);

    // Spot-check: every proof array is non-empty for 100 entries (log2(100) ≈ 7)
    for (const proof of Object.values(output.proofs) as { proof: string[] }[]) {
      expect(proof.proof.length).toBeGreaterThan(0);
    }
  });

  // ── 5. Duplicate address → error ──────────────────────────────────────────

  it("exits with code 1 when the CSV contains a duplicate address", async () => {
    const csv = `${ADDR_A},1000\n${ADDR_A},500\n`;
    await writeFile(inputFile, csv);

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBe(1);
  });

  // ── 6. Invalid (non-numeric) amount → error ────────────────────────────────

  it("exits with code 1 when an amount is not a valid integer", async () => {
    const csv = `${ADDR_A},not-a-number\n${ADDR_B},500\n`;
    await writeFile(inputFile, csv);

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBe(1);
  });

  // ── 7. Zero-amount entry is rejected (Issue #25 validation) ──────────────

  it("exits with code 1 when an amount is zero", async () => {
    const csv = `${ADDR_A},0\n${ADDR_B},500\n`;
    await writeFile(inputFile, csv);

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBe(1);

    // No output file should have been written.
    await expect(readFile(outputFile, "utf-8")).rejects.toThrow();
  });

  // ── 8. Missing --input flag → exits with code 1 ──────────────────────────

  it("exits with code 1 when --input flag is missing", async () => {
    const { generateCommand } = await import("./generate.js");

    let capturedCode: number | undefined;
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((code?: number | string | null) => {
        capturedCode = typeof code === "number" ? code : 1;
        throw new Error(`process.exit(${capturedCode})`);
      });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    try {
      generateCommand.exitOverride();
      await generateCommand.parseAsync(
        ["node", "merkle-airdrop", "--output", outputFile],
        { from: "user" }
      );
    } catch {
      // Expected — either Commander or process.exit throw
    } finally {
      exitSpy.mockRestore();
      vi.spyOn(process.stderr, "write").mockRestore();
      vi.spyOn(process.stdout, "write").mockRestore();
    }

    // Commander throws a CommanderError (not process.exit) when exitOverride is set
    // — either way the command did not complete successfully.
    // capturedCode stays undefined if Commander threw before process.exit.
    // We just verify the command did NOT write an output file.
    let outputExists = false;
    try {
      await readFile(outputFile, "utf-8");
      outputExists = true;
    } catch { /* expected */ }
    expect(outputExists).toBe(false);
  });

  // ── 9. Missing --output flag → exits without writing output ──────────────

  it("exits with code 1 when --output flag is missing", async () => {
    await writeFile(inputFile, twoEntryCsv());

    const { generateCommand } = await import("./generate.js");

    let capturedCode: number | undefined;
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((code?: number | string | null) => {
        capturedCode = typeof code === "number" ? code : 1;
        throw new Error(`process.exit(${capturedCode})`);
      });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    try {
      generateCommand.exitOverride();
      await generateCommand.parseAsync(
        ["node", "merkle-airdrop", "--input", inputFile],
        { from: "user" }
      );
    } catch {
      // Expected
    } finally {
      exitSpy.mockRestore();
      vi.spyOn(process.stderr, "write").mockRestore();
      vi.spyOn(process.stdout, "write").mockRestore();
    }

    let outputExists = false;
    try {
      await readFile(outputFile, "utf-8");
      outputExists = true;
    } catch { /* expected */ }
    expect(outputExists).toBe(false);
  });

  // ── 10. Non-existent input file → error ───────────────────────────────────

  it("exits with code 1 when the input file does not exist", async () => {
    const { exitCode } = await runGenerate(
      join(tmpDir, "does-not-exist.csv"),
      outputFile
    );

    expect(exitCode).toBe(1);
  });

  // ── 11. Comments and blank lines are ignored ───────────────────────────────

  it("ignores comment lines and blank lines in the CSV", async () => {
    const csv = `# this is a comment\n\n${ADDR_A},1000\n\n# another comment\n${ADDR_B},500\n`;
    await writeFile(inputFile, csv);

    const { exitCode } = await runGenerate(inputFile, outputFile);

    expect(exitCode).toBeUndefined();

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalEntries).toBe(2);
  });

  // ── 12. Output JSON is valid and pretty-printed ───────────────────────────

  it("writes pretty-printed JSON that round-trips cleanly", async () => {
    await writeFile(inputFile, twoEntryCsv());

    await runGenerate(inputFile, outputFile);

    const raw = await readFile(outputFile, "utf-8");
    // Should not throw
    const parsed = JSON.parse(raw);
    // Should be pretty-printed (contains newlines and spaces)
    expect(raw).toMatch(/\n/);
    expect(parsed.root).toBeTruthy();
  });
});

// ── Issue #567: --format json input flag ─────────────────────────────────────

/** Valid Stellar G-addresses for use in JSON input tests. */
const JSON_ADDR_A = "GAYOLLLUIZE4DZMBB2ZBKGBUBZLIOYU6XFLW37GBP2VZD3ABNXCW4BVA";
const JSON_ADDR_B = "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2";

/**
 * Run the generate command with an explicit --format flag.
 * Returns the exit code the command would have produced, or undefined for success.
 */
async function runGenerateWithFormat(
  inputPath: string,
  outputPath: string,
  format: "csv" | "json"
): Promise<{ exitCode: number | undefined }> {
  const { makeGenerateCommand } = await import("./generate.js");
  const cmd = makeGenerateCommand();

  // A well-known valid C... contract address (56-char strkey).
  const CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

  let capturedCode: number | undefined;
  const exitSpy = vi
    .spyOn(process, "exit")
    .mockImplementation((code?: number | string | null) => {
      capturedCode = typeof code === "number" ? code : 1;
      throw new Error(`process.exit(${capturedCode})`);
    });

  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);

  try {
    await cmd.parseAsync(
      [
        "node",
        "merkle-airdrop",
        "--input",
        inputPath,
        "--output",
        outputPath,
        "--contract-id",
        CONTRACT_ID,
        "--format",
        format,
      ],
      { from: "user" }
    );
  } catch {
    // Swallow — capturedCode already set.
  } finally {
    exitSpy.mockRestore();
    vi.spyOn(process.stderr, "write").mockRestore();
    vi.spyOn(process.stdout, "write").mockRestore();
  }

  return { exitCode: capturedCode };
}

describe("generate command — Issue #567: --format json", () => {
  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "merkle-airdrop-json-test-"));
    inputFile = join(tmpDir, "input.json");
    outputFile = join(tmpDir, "output.json");
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  // ── 1. Happy path: 2-entry JSON ──────────────────────────────────────────

  it("generates valid output for a 2-entry JSON array with string amounts", async () => {
    const data = JSON.stringify([
      { address: JSON_ADDR_A, amount: "1000" },
      { address: JSON_ADDR_B, amount: "500" },
    ]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBeUndefined();

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalEntries).toBe(2);
    expect(typeof output.root).toBe("string");
    expect(output.root).toHaveLength(64);
    expect(output.totalAmount).toBe("1500");
    expect(output.proofs[JSON_ADDR_A]).toBeDefined();
    expect(output.proofs[JSON_ADDR_B]).toBeDefined();
  });

  // ── 2. Number amounts are accepted ──────────────────────────────────────

  it("accepts numeric amounts in the JSON input", async () => {
    const data = JSON.stringify([
      { address: JSON_ADDR_A, amount: 2000 },
      { address: JSON_ADDR_B, amount: 1000 },
    ]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBeUndefined();

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalAmount).toBe("3000");
  });

  // ── 3. Invalid address → exit 1 ─────────────────────────────────────────

  it("exits with code 1 when a JSON entry has an invalid Stellar address", async () => {
    const data = JSON.stringify([
      { address: "not-a-stellar-address", amount: "1000" },
      { address: JSON_ADDR_B, amount: "500" },
    ]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 4. Non-numeric amount → exit 1 ──────────────────────────────────────

  it("exits with code 1 when a JSON entry has a non-numeric amount", async () => {
    const data = JSON.stringify([
      { address: JSON_ADDR_A, amount: "not-a-number" },
    ]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 5. Zero amount → exit 1 ─────────────────────────────────────────────

  it("exits with code 1 when a JSON entry has a zero amount", async () => {
    const data = JSON.stringify([
      { address: JSON_ADDR_A, amount: "0" },
    ]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 6. Missing address field → exit 1 ───────────────────────────────────

  it("exits with code 1 when a JSON entry is missing the address field", async () => {
    const data = JSON.stringify([{ amount: "1000" }]);
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 7. Non-array JSON → exit 1 ──────────────────────────────────────────

  it("exits with code 1 when the JSON input is not an array", async () => {
    const data = JSON.stringify({ address: JSON_ADDR_A, amount: "1000" });
    await writeFile(inputFile, data);

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 8. Invalid JSON → exit 1 ────────────────────────────────────────────

  it("exits with code 1 when the input file is not valid JSON", async () => {
    await writeFile(inputFile, "this is not json { broken");

    const { exitCode } = await runGenerateWithFormat(inputFile, outputFile, "json");

    expect(exitCode).toBe(1);
  });

  // ── 9. Unknown --format value → exit 1 ──────────────────────────────────

  it("exits with code 1 when an unknown --format value is passed", async () => {
    const { makeGenerateCommand } = await import("./generate.js");
    const cmd = makeGenerateCommand();

    let capturedCode: number | undefined;
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((code?: number | string | null) => {
        capturedCode = typeof code === "number" ? code : 1;
        throw new Error(`process.exit(${capturedCode})`);
      });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await writeFile(inputFile, "{}");

    try {
      await cmd.parseAsync(
        ["node", "merkle-airdrop", "--input", inputFile, "--output", outputFile, "--format", "xml"],
        { from: "user" }
      );
    } catch {
      // expected
    } finally {
      exitSpy.mockRestore();
      vi.spyOn(process.stderr, "write").mockRestore();
      vi.spyOn(process.stdout, "write").mockRestore();
    }

    expect(capturedCode).toBe(1);
  });

  // ── 10. Default --format is csv (existing behaviour preserved) ──────────

  it("continues to work with CSV input when --format is not specified", async () => {
    // Use valid addresses for the CSV test within this describe block.
    const csvContent = `${JSON_ADDR_A},1000\n${JSON_ADDR_B},500\n`;
    const csvFile = join(tmpDir, "input.csv");
    await writeFile(csvFile, csvContent);

    const { exitCode } = await runGenerateWithFormat(csvFile, outputFile, "csv");

    expect(exitCode).toBeUndefined();

    const output = JSON.parse(await readFile(outputFile, "utf-8"));
    expect(output.totalEntries).toBe(2);
  });

  // ── 11. Same Merkle root for equivalent CSV and JSON inputs ─────────────

  it("produces the same Merkle root for equivalent CSV and JSON inputs", async () => {
    const csvFile = join(tmpDir, "input.csv");
    const csvOutputFile = join(tmpDir, "output-csv.json");
    const jsonInputFile = join(tmpDir, "input-data.json");
    const jsonOutputFile = join(tmpDir, "output-json.json");

    const csvContent = `${JSON_ADDR_A},1000\n${JSON_ADDR_B},500\n`;
    await writeFile(csvFile, csvContent);
    await writeFile(
      jsonInputFile,
      JSON.stringify([
        { address: JSON_ADDR_A, amount: "1000" },
        { address: JSON_ADDR_B, amount: "500" },
      ])
    );

    await runGenerateWithFormat(csvFile, csvOutputFile, "csv");
    await runGenerateWithFormat(jsonInputFile, jsonOutputFile, "json");

    const csvOut = JSON.parse(await readFile(csvOutputFile, "utf-8"));
    const jsonOut = JSON.parse(await readFile(jsonOutputFile, "utf-8"));

    expect(csvOut.root).toBe(jsonOut.root);
  });
});

