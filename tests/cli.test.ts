/**
 * @file Exercise the public CLI as a subprocess, including binary stdout.
 *
 * Bun launches a fresh process per command to catch changes to argument
 * handling, exit status and the separation of diagnostics from trace bytes.
 */
import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseReplayOptions } from "../src/cli";
import { createSyntheticFixture } from "../src/fixture";

const { manifest, bytes } = createSyntheticFixture();
let directory: string;

function invoke(command: string, ...args: string[]) {
  const { stdout, stderr, exitCode } = Bun.spawnSync([
    process.execPath,
    join(import.meta.dir, "../src/cli.ts"),
    command,
    directory,
    ...args,
  ]);
  return { stdout, stderr: stderr.toString(), exitCode };
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "baud cli "));
  expect(invoke("generate")).toEqual({ stdout: Buffer.alloc(0), stderr: "", exitCode: 0 });
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it("verifies the generated fixture and reports the delivery digest", () => {
  const result = invoke("verify");
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(JSON.parse(result.stdout.toString())).toEqual({
    id: manifest.id,
    outcome: "pass",
    sha256: manifest.rawBytes.sha256,
  });
});

for (const args of [["original"], ["fixed", "1"], ["maximum", "9600"]]) {
  it(`writes only the trace for ${args.join(" ")}`, () => {
    expect(invoke("replay", ...args)).toEqual({ exitCode: 0, stderr: "", stdout: bytes });
  });
}

function expectFailure(message: string, command: string, ...args: string[]) {
  const result = invoke(command, ...args);
  expect(result.exitCode).toBe(1);
  expect(result.stdout.length).toBe(0);
  expect(result.stderr).toContain(message);
}

it("rejects bad commands and schedules before writing any trace", () => {
  expectFailure("Usage:", "unknown");
  expectFailure("Replay schedule", "replay", "bad");
  expectFailure("positive integer", "replay", "fixed", "0");
  expectFailure("positive integer", "replay", "fixed", "1.25");
  expectFailure("positive integer", "replay", "maximum", "-1");
});

it("refuses an interactive trace without a reply-aware driver", async () => {
  await Bun.write(
    join(directory, "manifest.json"),
    JSON.stringify({ ...manifest, kind: "interactive" }),
  );
  expectFailure("reply-aware", "replay", "original");
});

const observations = manifest.expectedCheckpoints.map(({ id, prefixSha256 }) => ({
  id,
  actualSha256: prefixSha256,
  outcome: "pass",
  reason: "Matched screen",
}));

async function assess(entries: unknown, exitCode: number) {
  const path = join(directory, "observations.json");
  await Bun.write(path, JSON.stringify(entries));
  const result = invoke("assess", path);
  expect(result.exitCode).toBe(exitCode);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout.toString());
}
it("returns success only with a complete passing assessment", async () => {
  expect((await assess(observations, 0)).counts.pass).toBe(observations.length);
  expect((await assess([], 1)).counts.infrastructure_failure).toBe(observations.length);
});

it("preserves explicit dispositions and reports a mismatched delivery", async () => {
  const mixed = [
    observations[0],
    { ...observations[1], actualSha256: "0".repeat(64) },
    { id: "synchronized-redraw", outcome: "unsupported", reason: "No synchronized output" },
    { id: "cleanup", outcome: "skipped", reason: "Driver stopped" },
  ];
  const report = await assess(mixed, 1);
  expect(report.counts).toMatchObject({ pass: 1, regression: 1, unsupported: 1, skipped: 1 });
  expect(
    report.cases.map(({ id, outcome }: { id: string; outcome: string }) => [id, outcome]),
  ).toEqual([
    ["alternate-screen", "pass"],
    ["wrapped-output", "regression"],
    ["synchronized-redraw", "unsupported"],
    ["cleanup", "skipped"],
  ]);
  expect(report).toMatchSnapshot();
});

it("rejects malformed JSON before printing an assessment", async () => {
  const path = join(directory, "invalid.json");
  await Bun.write(path, "[");
  expectFailure("JSON", "assess", path);
});

it("preserves the selected schedule and the explicit rate", () => {
  expect(parseReplayOptions(["original"])).toEqual({ schedule: "original" });
  expect(parseReplayOptions(["fixed", "1"])).toEqual({ schedule: "fixed", tickMs: 1 });
  expect(parseReplayOptions(["maximum", "9600"])).toEqual({
    schedule: "maximum",
    maxBytesPerSecond: 9600,
  });
});

it("rejects a changed trace without printing a verification result", async () => {
  const modified = Buffer.from(bytes);
  modified.writeUInt8(0, 0);
  await Bun.write(join(directory, "trace.bin"), modified);
  expectFailure("Fixture digest mismatch", "verify");
});

it("reports the missing case alongside a match and a regression", async () => {
  const report = await assess(
    [observations[0], { ...observations[1], actualSha256: "0".repeat(64) }, observations[2]],
    1,
  );
  expect(report.counts.infrastructure_failure).toBe(1);
  expect(report.cases[0]).toMatchObject({ id: "alternate-screen", outcome: "pass" });
  expect(report.cases[1]).toMatchObject({ id: "wrapped-output", outcome: "regression" });
  expect(report.cases[3]).toMatchObject({ id: "cleanup", outcome: "infrastructure_failure" });
  expect(report).toMatchSnapshot();
});
