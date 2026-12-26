/** @file Provide an offline Bun CLI for fixture generation, verification and replay. */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readFixture, writeSyntheticFixture } from "./fixture";
import { assessCases, type Outcome, parseObservations, type ReplaySchedule } from "./index";
import { replay } from "./replay";

const defaultFixture = join(import.meta.dir, "..", "fixtures", "synthetic-v1");

function requirePositiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error(`${flag} requires a positive integer`);
  return parsed;
}

function parseReplayOptions(args: string[]): {
  schedule: ReplaySchedule;
  tickMs?: number;
  maxBytesPerSecond?: number;
} {
  const schedule = args[0];
  if (schedule !== "original" && schedule !== "fixed" && schedule !== "maximum") {
    throw new Error("Replay schedule must be original, fixed, or maximum");
  }
  if (schedule === "fixed") return { schedule, tickMs: requirePositiveInteger(args[1], "tickMs") };
  if (schedule === "maximum") {
    return { schedule, maxBytesPerSecond: requirePositiveInteger(args[1], "maxBytesPerSecond") };
  }
  return { schedule };
}

async function main(args: string[]): Promise<void> {
  const [command, directory = defaultFixture, ...rest] = args;
  if (command === "generate") {
    await writeSyntheticFixture(directory);
    return;
  }
  if (command === "verify") {
    const { manifest } = await readFixture(directory);
    console.log(
      JSON.stringify({ id: manifest.id, outcome: "pass", sha256: manifest.rawBytes.sha256 }),
    );
    return;
  }
  if (command === "replay") {
    const { manifest, bytes } = await readFixture(directory);
    if (manifest.kind !== "one_way")
      throw new Error("Interactive fixtures need a reply-aware driver");
    const options = parseReplayOptions(rest);
    await replay(bytes, manifest, options, async (chunk) => {
      await new Promise<void>((resolve, reject) => {
        process.stdout.write(chunk, (error) => (error ? reject(error) : resolve()));
      });
    });
    return;
  }
  if (command === "assess") {
    const { manifest } = await readFixture(directory);
    const observations: unknown = JSON.parse(await readFile(rest[0] ?? "", "utf8"));
    const results = assessCases(manifest, parseObservations(observations));
    const counts = Object.fromEntries(
      (
        [
          "pass",
          "regression",
          "known_gap",
          "unsupported",
          "skipped",
          "infrastructure_failure",
        ] as Outcome[]
      ).map((outcome) => [outcome, results.filter((result) => result.outcome === outcome).length]),
    );
    console.log(JSON.stringify({ fixture: manifest.id, counts, cases: results }, null, 2));
    if (results.some((result) => result.outcome !== "pass")) process.exitCode = 1;
    return;
  }
  throw new Error(
    "Usage: bun src/cli.ts generate|verify|replay|assess [fixture-dir] [schedule|observations-file] [rate]",
  );
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
