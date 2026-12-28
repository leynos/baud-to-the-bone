/** @file Generate and validate deterministic one-way terminal trace fixtures. */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type FixtureManifest, validateCheckpointIds } from "./index";

const sentinel = "BAUD-FINAL-6D2F84A1";
const segments = [
  ["alternate-screen", "\u001b[?1049h\u001b[?25l\u001b[H\u001b[2J"],
  ["wrapped-output", "Width twelve wraps this line.\r\nUTF-8: é🦀\r\n"],
  ["synchronized-redraw", "\u001b[?2026h\u001b[H\u001b[31mREADY\u001b[0m\u001b[?2026l"],
  ["cleanup", `\u001b[?2026l\u001b[0m\u001b[?25h\u001b[?1049l${sentinel}\r\n`],
] as const;

/** Return the SHA-256 digest of bytes as lowercase hexadecimal. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Build the committed synthetic fixture from one deterministic recipe.
 *
 * @example createSyntheticFixture().manifest.id is "synthetic-v1".
 */
export function createSyntheticFixture(): { manifest: FixtureManifest; bytes: Buffer } {
  const parts = segments.map(([, content]) => Buffer.from(content, "utf8"));
  const bytes = Buffer.concat(parts);
  let end = 0;
  const expectedCheckpoints = parts.map((part, index) => {
    const segment = segments[index];
    if (!segment) throw new Error("Missing synthetic segment");
    end += part.length;
    return {
      id: segment[0],
      byteOffset: end,
      prefixSha256: sha256(bytes.subarray(0, end)),
    };
  });
  const chunks: FixtureManifest["chunks"] = [];
  let offset = 0;
  let tick = 0;
  while (offset < bytes.length) {
    const length = Math.min(1 + (tick % 3), bytes.length - offset);
    chunks.push({ offset, length, atMs: tick * 4 });
    offset += length;
    tick += 1;
  }
  return {
    bytes,
    manifest: {
      schemaVersion: 1,
      id: "synthetic-v1",
      sourceRevision: "synthetic-generator-v1",
      licence: "CC0-1.0",
      redistribution: "permitted",
      kind: "one_way",
      rawBytes: { path: "trace.bin", length: bytes.length, sha256: sha256(bytes) },
      geometry: { columns: 12, rows: 4 },
      terminalCapabilities: ["alternate-screen", "autowrap", "synchronized-output", "utf-8"],
      seed: 9600,
      clock: { origin: "2026-01-01T00:00:00.000Z", tickMs: 4 },
      inputEvents: [],
      chunks,
      expectedCheckpoints,
      finalSentinel: sentinel,
    },
  };
}

/** Write a byte-identical fixture into a fresh or existing directory. */
export async function writeSyntheticFixture(directory: string): Promise<void> {
  const { manifest, bytes } = createSyntheticFixture();
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, manifest.rawBytes.path), bytes);
  await writeFile(join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

function assertManifest(value: unknown): asserts value is FixtureManifest {
  if (!value || typeof value !== "object") throw new Error("Invalid fixture manifest");
  const manifest = value as Partial<FixtureManifest>;
  if (
    manifest.schemaVersion !== 1 ||
    typeof manifest.id !== "string" ||
    typeof manifest.sourceRevision !== "string" ||
    typeof manifest.licence !== "string" ||
    (manifest.redistribution !== "permitted" && manifest.redistribution !== "prohibited") ||
    (manifest.kind !== "one_way" && manifest.kind !== "interactive") ||
    !manifest.rawBytes ||
    typeof manifest.rawBytes.path !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(manifest.rawBytes.path) ||
    !Number.isSafeInteger(manifest.rawBytes.length) ||
    manifest.rawBytes.length < 0 ||
    !/^[a-f0-9]{64}$/.test(manifest.rawBytes.sha256) ||
    !manifest.geometry ||
    !Number.isSafeInteger(manifest.geometry.columns) ||
    manifest.geometry.columns < 1 ||
    !Number.isSafeInteger(manifest.geometry.rows) ||
    manifest.geometry.rows < 1 ||
    !Array.isArray(manifest.terminalCapabilities) ||
    !Number.isSafeInteger(manifest.seed) ||
    !manifest.clock ||
    !Number.isSafeInteger(manifest.clock.tickMs) ||
    manifest.clock.tickMs < 1 ||
    !Array.isArray(manifest.inputEvents) ||
    !Array.isArray(manifest.chunks) ||
    !Array.isArray(manifest.expectedCheckpoints) ||
    typeof manifest.finalSentinel !== "string"
  ) {
    throw new Error("Invalid fixture manifest");
  }
}

function verifyChunks(chunks: FixtureManifest["chunks"], byteLength: number): void {
  let end = 0;
  let previousTime = -1;
  for (const { offset, length, atMs } of chunks) {
    const contiguous = Number.isSafeInteger(offset) && offset === end;
    const advances = Number.isSafeInteger(length) && length > 0;
    const chronological = Number.isSafeInteger(atMs) && atMs >= previousTime;
    if (![contiguous, advances, chronological].every(Boolean)) {
      throw new Error("Invalid chunk schedule");
    }
    end += length;
    previousTime = atMs;
  }
  if (end !== byteLength) throw new Error("Chunk schedule omits bytes");
}

function verifyCheckpoint(
  { byteOffset, prefixSha256, id }: FixtureManifest["expectedCheckpoints"][number],
  bytes: Buffer,
): void {
  const inRange = byteOffset >= 1 && byteOffset <= bytes.length;
  if (!Number.isSafeInteger(byteOffset) || !inRange) throw new Error(`Checkpoint mismatch: ${id}`);
  if (sha256(bytes.subarray(0, byteOffset)) !== prefixSha256) {
    throw new Error(`Checkpoint mismatch: ${id}`);
  }
}

function verifySentinel(sentinel: string, bytes: Buffer): void {
  const marker = Buffer.from(sentinel);
  const first = bytes.indexOf(marker);
  if (marker.length === 0 || first < 0) throw new Error("Invalid final sentinel");
  if (bytes.lastIndexOf(marker) !== first) throw new Error("Invalid final sentinel");
}

/**
 * Verify the digest, contiguous chunk schedule and all declared checkpoints.
 *
 * @example readFixture("fixtures/synthetic-v1") resolves only when its raw
 * bytes and every checkpoint agree with the manifest.
 */
export async function readFixture(
  directory: string,
): Promise<{ manifest: FixtureManifest; bytes: Buffer }> {
  const manifest: unknown = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  assertManifest(manifest);
  if (manifest.kind === "one_way" && manifest.inputEvents.length > 0) {
    throw new Error("One-way fixtures cannot contain input events");
  }
  validateCheckpointIds(manifest.expectedCheckpoints);
  const bytes = await readFile(join(directory, manifest.rawBytes.path));
  if (bytes.length !== manifest.rawBytes.length || sha256(bytes) !== manifest.rawBytes.sha256) {
    throw new Error("Fixture digest mismatch");
  }
  verifyChunks(manifest.chunks, bytes.length);
  for (const checkpoint of manifest.expectedCheckpoints) verifyCheckpoint(checkpoint, bytes);
  verifySentinel(manifest.finalSentinel, bytes);
  return { manifest, bytes };
}
