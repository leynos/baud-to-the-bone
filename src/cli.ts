/** @file Provide an offline Bun CLI for fixture generation, verification and replay. */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readFixture, writeSyntheticFixture } from "./fixture";
import { assessCases, type FixtureData, parseObservations, summarizeOutcomes } from "./index";
import { type ReplayOptions, replay } from "./replay";

const defaultFixture = join(import.meta.dir, "..", "fixtures", "synthetic-v1");

function requirePositiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error(`${flag} requires a positive integer`);
  return parsed;
}

/** Parse a replay schedule and its optional rate before emitting any bytes. */
export function parseReplayOptions([schedule, rate]: string[]): ReplayOptions {
  switch (schedule) {
    case "original":
      return { schedule };
    case "fixed":
      return { schedule, tickMs: requirePositiveInteger(rate, "tickMs") };
    case "maximum":
      return { schedule, maxBytesPerSecond: requirePositiveInteger(rate, "maxBytesPerSecond") };
    default:
      throw new Error("Replay schedule must be original, fixed, or maximum");
  }
}

function writeChunk(chunk: Uint8Array): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    process.stdout.write(chunk, (error) => (error ? reject(error) : resolve()));
  });
}

export interface CliOutput {
  stdout(chunk: Uint8Array): Promise<void>;
  stderr(message: string): void;
  exit(code: number): void;
}

/** Build the structured assessment report without reading driver files. */
export function assessFixture(manifest: FixtureData, observations: unknown) {
  const cases = assessCases(manifest, parseObservations(observations));
  return { fixture: manifest.id, counts: summarizeOutcomes(cases), cases };
}

function verification(manifest: FixtureData) {
  return { id: manifest.id, outcome: "pass", sha256: manifest.rawBytes.sha256 };
}

function jsonLine(value: unknown, indent?: number): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, indent)}\n`);
}

async function execute(args: string[], io: CliOutput): Promise<number> {
  const [command, directory = defaultFixture, ...rest] = args;
  switch (command) {
    case "generate":
      await writeSyntheticFixture(directory);
      return 0;
    case "verify": {
      const { manifest } = await readFixture(directory);
      await io.stdout(jsonLine(verification(manifest)));
      return 0;
    }
    case "replay": {
      const { manifest, bytes } = await readFixture(directory);
      await replay(bytes, manifest, parseReplayOptions(rest), (chunk) => io.stdout(chunk));
      return 0;
    }
    case "assess": {
      const { manifest } = await readFixture(directory);
      const observations: unknown = JSON.parse(await readFile(rest[0] ?? "", "utf8"));
      const report = assessFixture(manifest, observations);
      await io.stdout(jsonLine(report, 2));
      return report.counts.pass === report.cases.length ? 0 : 1;
    }
    default:
      throw new Error(
        "Usage: bun src/cli.ts generate|verify|replay|assess [fixture-dir] [schedule|observations-file] [rate]",
      );
  }
}

/** Run one CLI command, forwarding bytes and the resulting status to the caller. */
export async function runCli(args: string[], io: CliOutput): Promise<void> {
  let code: number;
  try {
    code = await execute(args, io);
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    code = 1;
  }
  io.exit(code);
}

if (import.meta.main) {
  await runCli(process.argv.slice(2), {
    stdout: writeChunk,
    stderr: (message) => console.error(message),
    exit: (code) => {
      process.exitCode = code;
    },
  });
}
