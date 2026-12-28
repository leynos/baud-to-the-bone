/** @file Test portable trace integrity, replay scheduling and assessment. */

import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSyntheticFixture, readFixture, sha256, writeSyntheticFixture } from "../src/fixture";
import { assessCases, parseObservations } from "../src/index";
import { replay } from "../src/replay";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryFixture(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "baud-fixture-"));
  directories.push(directory);
  await writeSyntheticFixture(directory);
  return directory;
}

describe("synthetic fixture", () => {
  it("preserves the required README tagline verbatim", async () => {
    const readme = await readFile(join(import.meta.dir, "..", "README.md"), "utf8");
    expect(readme.split("\n").slice(0, 3)).toEqual([
      "# baud-to-the-bone",
      "",
      "> If my calculations are correct, when this baby hits **`9600mph`**... you're gonna see some serious shit.",
    ]);
  });

  it("reproduces the committed fixture byte for byte", async () => {
    const generated = createSyntheticFixture();
    const committed = await readFixture(join(import.meta.dir, "..", "fixtures", "synthetic-v1"));
    expect(committed.bytes).toEqual(generated.bytes);
    expect(committed.manifest).toEqual(generated.manifest);
  });

  it("rejects a changed raw byte before replay", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "trace.bin");
    const bytes = await readFile(path);
    bytes[0] = 0;
    await writeFile(path, bytes);
    await expect(readFixture(directory)).rejects.toThrow("Fixture digest mismatch");
  });

  it("rejects a deliberately wrong checkpoint expectation", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "manifest.json");
    const manifest = createSyntheticFixture().manifest;
    const first = manifest.expectedCheckpoints[0];
    if (!first) throw new Error("Synthetic fixture has no checkpoints");
    first.prefixSha256 = "0".repeat(64);
    await writeFile(path, JSON.stringify(manifest));
    await expect(readFixture(directory)).rejects.toThrow("Checkpoint mismatch");
  });

  it("rejects gaps, time reversal and an incomplete chunk schedule", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "manifest.json");
    const { manifest } = createSyntheticFixture();
    const [first, second, ...rest] = manifest.chunks;
    if (!first || !second) throw new Error("Synthetic fixture has too few chunks");
    for (const invalid of [
      { ...second, offset: second.offset + 1 },
      { ...second, length: 0 },
      { ...second, atMs: first.atMs - 1 },
    ]) {
      await writeFile(path, JSON.stringify({ ...manifest, chunks: [first, invalid, ...rest] }));
      await expect(readFixture(directory)).rejects.toThrow("Invalid chunk schedule");
    }
    await writeFile(path, JSON.stringify({ ...manifest, chunks: [first] }));
    await expect(readFixture(directory)).rejects.toThrow("Chunk schedule omits bytes");
  });

  it("rejects empty, absent and repeated sentinels", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "manifest.json");
    const { manifest } = createSyntheticFixture();
    for (const finalSentinel of ["", "absent", "\u001b["]) {
      await writeFile(path, JSON.stringify({ ...manifest, finalSentinel }));
      await expect(readFixture(directory)).rejects.toThrow("Invalid final sentinel");
    }
  });

  it("rejects invalid rates before writing and allows zero fixed delay", async () => {
    const { manifest, bytes } = createSyntheticFixture();
    const output: Uint8Array[] = [];
    const sink = async (chunk: Uint8Array) => {
      output.push(chunk);
    };
    for (const options of [{ tickMs: -1 }, { maxBytesPerSecond: 0 }, { tickMs: 0.5 }]) {
      await expect(
        replay(bytes, manifest, { schedule: "fixed", ...options }, sink),
      ).rejects.toThrow("Invalid replay rate");
    }
    expect(output).toHaveLength(0);
    await replay(bytes, manifest, { schedule: "fixed", tickMs: 0 }, sink);
    expect(Buffer.concat(output).equals(bytes)).toBe(true);
  });

  it("splits inside UTF-8 and CSI yet replays identical bytes under every schedule", async () => {
    const { bytes, manifest } = createSyntheticFixture();
    const boundaries = new Set(manifest.chunks.map((chunk) => chunk.offset + chunk.length));
    const emoji = bytes.indexOf(Buffer.from("🦀"));
    const csi = bytes.indexOf(Buffer.from("\u001b[?2026h"));
    expect([emoji + 1, emoji + 2, emoji + 3].some((boundary) => boundaries.has(boundary))).toBe(
      true,
    );
    expect([csi + 1, csi + 2, csi + 3].some((boundary) => boundaries.has(boundary))).toBe(true);
    for (const schedule of ["original", "fixed", "maximum"] as const) {
      const written: Buffer[] = [];
      const sleeps: number[] = [];
      await replay(
        bytes,
        manifest,
        {
          schedule,
          tickMs: 1,
          maxBytesPerSecond: 100_000,
          sleep: async (milliseconds) => {
            sleeps.push(milliseconds);
          },
        },
        async (chunk) => {
          written.push(Buffer.from(chunk));
        },
      );
      expect(Buffer.concat(written).equals(bytes)).toBe(true);
      expect(written).toHaveLength(manifest.chunks.length);
      expect(sleeps.every((duration) => duration >= 0)).toBe(true);
    }
  });

  it("reports missing required cases and a deliberately wrong expectation", () => {
    const { manifest } = createSyntheticFixture();
    const first = manifest.expectedCheckpoints[0];
    if (!first) throw new Error("Synthetic fixture has no checkpoints");
    const results = assessCases(manifest, [
      { id: first.id, actualSha256: sha256(Buffer.from("wrong")) },
    ]);
    expect(results[0]?.outcome).toBe("regression");
    expect(results.slice(1).every((result) => result.outcome === "infrastructure_failure")).toBe(
      true,
    );
  });

  it("keeps explicit known gaps separate from missing observations", () => {
    const { manifest } = createSyntheticFixture();
    const first = manifest.expectedCheckpoints[0];
    if (!first) throw new Error("Synthetic fixture has no checkpoints");
    const results = assessCases(manifest, [
      { id: first.id, outcome: "known_gap", reason: "Recorded baseline" },
    ]);
    expect(results[0]?.outcome).toBe("known_gap");
    expect(results[1]?.outcome).toBe("infrastructure_failure");
  });

  it("requires a distinct ID and a reason for explicit outcomes", () => {
    const skipped = { id: "pending", outcome: "skipped", reason: "Unavailable" } as const;
    expect(parseObservations([skipped])).toEqual([skipped]);
    expect(() => parseObservations([{ ...skipped, id: "" }])).toThrow("invalid or duplicate ID");
    expect(() => parseObservations([{ ...skipped, reason: "" }])).toThrow(
      "Invalid explicit outcome",
    );
    expect(() => parseObservations([{ ...skipped, outcome: "pass" }])).toThrow(
      "Invalid explicit outcome",
    );
  });

  it("rejects duplicate and malformed driver observations", () => {
    expect(() => parseObservations([{ id: "x", actualSha256: "bad" }])).toThrow("Invalid digest");
    expect(() =>
      parseObservations([
        { id: "x", outcome: "skipped", reason: "Unavailable" },
        { id: "x", outcome: "skipped", reason: "Unavailable" },
      ]),
    ).toThrow("duplicate ID");
  });
});
