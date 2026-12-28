/**
 * @file Exercise fixture integrity and assessment independently of the filesystem.
 *
 * In-memory examples exercise the validation boundary so callers can tell a
 * malformed fixture from a failed terminal observation.
 */
import { expect, it } from "bun:test";
import {
  createSyntheticFixture,
  type FixtureStore,
  readFixture,
  writeSyntheticFixture,
} from "../src/fixture";
import { assessCases, outcomes, summarizeOutcomes } from "../src/index";
import { validateFixture } from "../src/validation";

it("validates a byte view without carrying the adapter file name into the domain", () => {
  const { manifest, bytes } = createSyntheticFixture();
  const padded = Buffer.concat([Buffer.from([1]), bytes, Buffer.from([2])]);
  const data = validateFixture(manifest, padded.subarray(1, -1));
  expect(data.rawBytes).toEqual({ length: bytes.length, sha256: manifest.rawBytes.sha256 });
  expect(() => validateFixture(manifest, padded)).toThrow("Fixture digest mismatch");
});

it("rejects malformed metadata even when the trace matches", () => {
  const { manifest, bytes } = createSyntheticFixture();
  for (const override of [
    { redistribution: "unknown" },
    { seed: 1.5 },
    { clock: { tickMs: 1 } },
    { clock: { tickMs: 1, origin: "invalid" } },
    { terminalCapabilities: [null] },
    { terminalCapabilities: [" "] },
    { rawBytes: { ...manifest.rawBytes, sha256: [manifest.rawBytes.sha256] } },
  ]) {
    expect(() => validateFixture({ ...manifest, ...override }, bytes)).toThrow(
      "Invalid fixture manifest",
    );
  }
});

it("requires each interactive event to name a valid time and complete hex bytes", () => {
  const { manifest, bytes } = createSyntheticFixture();
  const interactive = { ...manifest, kind: "interactive" };
  for (const event of [
    null,
    { atMs: -1, bytesHex: "61" },
    { atMs: 1.5, bytesHex: "61" },
    { atMs: 0, bytesHex: "a" },
    { atMs: 0, bytesHex: "ZZ" },
  ]) {
    expect(() => validateFixture({ ...interactive, inputEvents: [event] }, bytes)).toThrow(
      "inputEvents",
    );
  }
  const event = { atMs: 0, bytesHex: "A0ff" };
  expect(validateFixture({ ...interactive, inputEvents: [event] }, bytes).inputEvents).toEqual([
    event,
  ]);
});

it("rejects duplicate driver IDs before a later pass can erase a regression", () => {
  const { manifest } = createSyntheticFixture();
  const point = manifest.expectedCheckpoints[0];
  if (!point) throw new Error("No checkpoint");
  const delivered = { id: point.id, actualSha256: point.prefixSha256 };
  expect(() =>
    assessCases(manifest, [
      { ...delivered, outcome: "regression", reason: "Screen blank" },
      { ...delivered, outcome: "pass", reason: "Screen visible" },
    ]),
  ).toThrow("duplicate ID");
});

it("counts every outcome and includes explicit zero counts", () => {
  const results = outcomes.map((outcome) => ({
    id: outcome,
    expectedSha256: "0".repeat(64),
    outcome,
  }));
  expect(summarizeOutcomes(results)).toEqual({
    pass: 1,
    regression: 1,
    known_gap: 1,
    unsupported: 1,
    skipped: 1,
    infrastructure_failure: 1,
  });
  expect(summarizeOutcomes([])).toEqual({
    pass: 0,
    regression: 0,
    known_gap: 0,
    unsupported: 0,
    skipped: 0,
    infrastructure_failure: 0,
  });
});

it("uses an injected store and refuses unsafe file names before reading trace bytes", async () => {
  const files = new Map<string, Buffer>();
  const store: FixtureStore = {
    mkdir: async () => {},
    write: async (path, data) => {
      files.set(path, Buffer.from(data));
    },
    read: async (path) => {
      const bytes = files.get(path);
      if (!bytes) throw new Error("Unexpected read");
      return bytes;
    },
  };
  await writeSyntheticFixture(".", store);
  const result = await readFixture(".", store);
  expect(result).toEqual(createSyntheticFixture());
  result.manifest.rawBytes.path = "../outside";
  await store.write("manifest.json", JSON.stringify(result.manifest));
  await expect(readFixture(".", store)).rejects.toThrow("rawBytes.path");
});
