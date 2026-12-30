/**
 * @file Test portable trace integrity, replay scheduling and assessment.
 *
 * Bun compares the generated fixture with the committed trace. Controlled
 * clocks expose timing drift without waiting for wall-clock deadlines.
 */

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
      const delivered = new Set<number>();
      const sleeps: number[] = [];
      let clock = 0;
      await replay(
        bytes,
        manifest,
        {
          schedule,
          tickMs: 1,
          maxBytesPerSecond: 100_000,
          now: () => clock,
          sleep: async (milliseconds) => {
            clock += milliseconds;
            sleeps.push(milliseconds);
          },
        },
        async (chunk, end) => {
          written.push(Buffer.from(chunk));
          delivered.add(end);
          expect(Buffer.concat(written).length).toBe(end);
        },
      );
      expect(Buffer.concat(written).equals(bytes)).toBe(true);
      const expected = new Set([
        ...boundaries,
        ...manifest.expectedCheckpoints.map((point) => point.byteOffset),
      ]);
      expect(delivered).toEqual(expected);
      expect(written).toHaveLength(expected.size);
      const intervals = manifest.chunks.length - 1;
      const expectedSleeps = {
        original: Array(intervals).fill(4),
        fixed: Array(intervals).fill(1),
        maximum: [1, 1],
      };
      expect(sleeps).toEqual(expectedSleeps[schedule]);
    }
  });

  it("rejects input events on a one-way fixture and requires a reply-aware interactive driver", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "manifest.json");
    const { manifest } = createSyntheticFixture();
    manifest.inputEvents.push({ atMs: 12, bytesHex: "61" });
    await writeFile(path, JSON.stringify(manifest));
    await expect(readFixture(directory)).rejects.toThrow("One-way fixtures");
    manifest.kind = "interactive";
    await writeFile(path, JSON.stringify(manifest));
    const { bytes } = await readFixture(directory);
    await expect(replay(bytes, manifest, { schedule: "original" }, async () => {})).rejects.toThrow(
      "reply-aware",
    );
  });

  it("requires a nonempty set of unique checkpoint IDs", async () => {
    const directory = await temporaryFixture();
    const path = join(directory, "manifest.json");
    const { manifest } = createSyntheticFixture();
    const first = manifest.expectedCheckpoints[0];
    if (!first) throw new Error("No checkpoints");
    for (const expectedCheckpoints of [[], [first, first], [{ ...first, id: " " }]]) {
      const invalid = { ...manifest, expectedCheckpoints };
      await writeFile(path, JSON.stringify(invalid));
      await expect(readFixture(directory)).rejects.toThrow("checkpoint");
      expect(() => assessCases(invalid, [])).toThrow("checkpoint");
    }
  });

  for (const schedule of ["original", "fixed"] as const) {
    it(`accounts for late timers and slow writes on the ${schedule} schedule`, async () => {
      const { bytes, manifest } = createSyntheticFixture();
      const writes: number[] = [];
      let clock = 100;
      const period = schedule === "original" ? 4 : 6;
      await replay(
        bytes,
        manifest,
        {
          schedule,
          tickMs: 6,
          now: () => clock,
          sleep: async (ms) => {
            clock += ms + 1;
          },
        },
        async () => {
          writes.push(clock - 100);
          clock += writes.length === 3 ? 10 : 1;
        },
      );
      expect(writes.slice(0, 4)).toEqual([0, period + 1, 2 * period + 1, 2 * period + 11]);
    });
  }

  it("requires both matching input and an explicit terminal pass", () => {
    const { manifest } = createSyntheticFixture();
    const [point] = manifest.expectedCheckpoints;
    if (!point) throw new Error("No checkpoints");
    const delivered = { id: point.id, actualSha256: point.prefixSha256 };
    const pass = { ...delivered, outcome: "pass", reason: "Alternate screen active" };
    const result = (entry: unknown) =>
      assessCases(manifest, parseObservations([entry]))[0]?.outcome;
    expect(result(delivered)).toBe("infrastructure_failure");
    expect(result(pass)).toBe("pass");
    expect(result({ ...pass, actualSha256: "0".repeat(64) })).toBe("regression");
    expect(result({ ...delivered, outcome: "regression", reason: "Blank screen" })).toBe(
      "regression",
    );
  });

  for (const rate of [1000, 600]) {
    it(`delivers checkpoint fragments at the parent deadline at ${rate} bytes per second`, async () => {
      const { bytes, manifest } = createSyntheticFixture();
      const writes = new Map<number, number>();
      let clock = 50;
      await replay(
        bytes,
        manifest,
        {
          schedule: "maximum",
          maxBytesPerSecond: rate,
          now: () => clock,
          sleep: async (ms) => {
            clock += ms;
          },
        },
        async (_, end) => {
          writes.set(end, clock - 50);
        },
      );
      expect([...writes.values()].slice(0, 3)).toEqual(rate === 1000 ? [1, 3, 6] : [2, 5, 10]);
      for (const chunk of manifest.chunks) {
        const end = chunk.offset + chunk.length;
        expect(writes.get(end)).toBe(Math.ceil((end * 1000) / rate));
      }
      expect(writes.get(100)).toBe(Math.ceil((102 * 1000) / rate));
      expect(writes.get(100)).toBe(writes.get(102));
    });
  }

  it("routes assessment counts and failure status through injected CLI output", async () => {
    const { runCli } = await import("../src/cli");
    const directory = await temporaryFixture();
    const path = join(directory, "observations.json");
    await writeFile(path, "[]");
    const statuses: number[] = [];
    const messages: string[] = [];
    const chunks: Buffer[] = [];
    const output = {
      stdout: async (chunk: Uint8Array) => {
        chunks.push(Buffer.from(chunk));
      },
      stderr: (message: string) => messages.push(message),
      exit: (code: number) => statuses.push(code),
    };
    await runCli(["assess", directory, path], output);
    expect(JSON.parse(Buffer.concat(chunks).toString()).counts.infrastructure_failure).toBe(4);
    await runCli(["replay", directory, "maximum", "0"], output);
    expect(messages).toEqual(["maxBytesPerSecond requires a positive integer"]);
    expect(statuses).toEqual([1, 1]);
    expect(chunks).toHaveLength(1);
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

  it("keeps only checked fields from a driver observation", () => {
    const checked = { id: "cleanup", actualSha256: "0".repeat(64), reason: "Baseline" };
    const supplied = { ...checked, diagnostic: "driver-only" };
    expect(parseObservations([supplied])).toEqual([checked]);
  });

  it("requires a distinct ID and a reason for explicit outcomes", () => {
    const skipped = { id: "pending", outcome: "skipped", reason: "Unavailable" } as const;
    expect(parseObservations([skipped])).toEqual([skipped]);
    expect(() => parseObservations([{ ...skipped, id: "" }])).toThrow("invalid or duplicate ID");
    expect(() => parseObservations([{ ...skipped, reason: "" }])).toThrow(
      "Invalid explicit outcome",
    );
    expect(() => parseObservations([{ ...skipped, outcome: "pass" }])).toThrow("Invalid digest");
  });

  it("rejects duplicate and malformed driver observations", () => {
    expect(() => parseObservations([{ id: "x", actualSha256: "bad" }])).toThrow("Invalid digest");
    expect(() =>
      parseObservations([{ id: "x", actualSha256: "0".repeat(64), reason: 42 }]),
    ).toThrow("Invalid observation reason");
    expect(
      parseObservations([{ id: "x", actualSha256: "0".repeat(64), reason: "Measured" }]),
    ).toEqual([{ id: "x", actualSha256: "0".repeat(64), reason: "Measured" }]);
    expect(() =>
      parseObservations([
        { id: "x", outcome: "skipped", reason: "Unavailable" },
        { id: "x", outcome: "skipped", reason: "Unavailable" },
      ]),
    ).toThrow("duplicate ID");
  });
});
