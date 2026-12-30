/**
 * @file Exercise read-only commands with in-memory fixtures and observations.
 *
 * Recording ports make unexpected writes visible when callers ask to verify
 * or assess an existing fixture.
 */
import { expect, it, mock, spyOn } from "bun:test";
import { join } from "node:path";
import * as timers from "node:timers/promises";
import { runCli } from "../src/cli";
import { createSyntheticFixture, type FixtureStore, fileStore, readFixture } from "../src/fixture";
import { assessCases, parseObservations } from "../src/index";

const { manifest, bytes } = createSyntheticFixture();

function recordingStore() {
  const inputs = new Map([
    [join("corpus", "manifest.json"), Buffer.from(JSON.stringify(manifest))],
    [join("corpus", "trace.bin"), bytes],
    ["observations.json", Buffer.from("[]")],
  ]);
  return {
    read: mock(async (path: string) => {
      const data = inputs.get(path);
      if (!data) throw new Error("Unexpected file read");
      return data;
    }),
    write: mock(async () => {}),
    mkdir: mock(async () => {}),
  } satisfies FixtureStore;
}

it("reads, verifies and assesses using only injected reads", async () => {
  const store = recordingStore();
  const stdout = mock(async (_chunk: Uint8Array) => {});
  const io = { stdout, stderr: mock(), exit: mock() };
  await readFixture("corpus", store);
  await runCli(["verify", "corpus"], io, store);
  expect(io.exit).toHaveBeenLastCalledWith(0);
  await runCli(["assess", "corpus", "observations.json"], io, store);
  expect(io.exit).toHaveBeenLastCalledWith(1);
  expect(store.read).toHaveBeenCalledWith("observations.json");
  const reports = stdout.mock.calls.map(([chunk]) => JSON.parse(Buffer.from(chunk).toString()));
  expect(reports[0].outcome).toBe("pass");
  expect(reports[1].counts.infrastructure_failure).toBe(4);
  expect(io.stderr).not.toHaveBeenCalled();
  expect(store.write).not.toHaveBeenCalled();
  expect(store.mkdir).not.toHaveBeenCalled();
});

it("parses and classifies without touching the store or replay clock", () => {
  const probes = [
    spyOn(fileStore, "read"),
    spyOn(fileStore, "write"),
    spyOn(fileStore, "mkdir"),
    spyOn(performance, "now"),
    spyOn(timers, "setTimeout"),
  ];
  try {
    const observations = parseObservations([
      { id: "cleanup", outcome: "skipped", reason: "No screen" },
    ]);
    const results = assessCases(manifest, observations);
    const calls = probes.map((probe) => probe.mock.calls.length);
    expect(calls).toEqual([0, 0, 0, 0, 0]);
    expect(results.at(-1)?.outcome).toBe("skipped");
  } finally {
    for (const probe of probes) probe.mockRestore();
  }
});
