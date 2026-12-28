/**
 * @file Validate portable fixture metadata and bytes without filesystem access.
 *
 * The fixture adapter uses validateFixture to check metadata, chunk coverage
 * and prefix digests before replay. In-memory drivers can reuse these checks.
 */

import { createHash } from "node:crypto";
import { validateCheckpointIds } from "./checkpoints";
import type { FixtureData } from "./contracts";

/** Return the SHA-256 digest of bytes as lowercase hexadecimal. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function requireField(condition: unknown, field: string): asserts condition {
  if (!condition) throw new Error(`Invalid fixture manifest: ${field}`);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function integer(value: unknown, minimum: number): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function verifyMetadata(m: Partial<FixtureData>): void {
  requireField(m.schemaVersion === 1, "schemaVersion");
  requireField(text(m.id), "id");
  requireField(text(m.sourceRevision), "sourceRevision");
  requireField(text(m.licence), "licence");
  requireField(
    m.redistribution === "permitted" || m.redistribution === "prohibited",
    "redistribution",
  );
  requireField(m.kind === "one_way" || m.kind === "interactive", "kind");
  requireField(Number.isSafeInteger(m.seed), "seed");
  requireField(typeof m.finalSentinel === "string", "finalSentinel");
}

function verifyTerminal(m: Partial<FixtureData>): void {
  requireField(integer(m.geometry?.columns, 1), "columns");
  requireField(integer(m.geometry?.rows, 1), "rows");
  requireField(Array.isArray(m.terminalCapabilities), "terminalCapabilities");
  requireField(m.terminalCapabilities.every(text), "terminalCapabilities");
  requireField(integer(m.clock?.tickMs, 1), "tickMs");
  requireField(text(m.clock?.origin), "clock.origin");
  requireField(Number.isFinite(Date.parse(m.clock.origin)), "clock.origin");
}

function verifyInputs(m: Partial<FixtureData>): void {
  requireField(Array.isArray(m.inputEvents), "inputEvents");
  if (m.kind === "one_way" && m.inputEvents.length > 0) {
    throw new Error("One-way fixtures cannot contain input events");
  }
  for (const event of m.inputEvents) {
    requireField(integer(event?.atMs, 0), "inputEvents.atMs");
    requireField(text(event.bytesHex), "inputEvents.bytesHex");
    requireField(/^(?:[0-9a-f]{2})+$/i.test(event.bytesHex), "inputEvents.bytesHex");
  }
}

function assertManifest(value: unknown): asserts value is FixtureData {
  requireField(value && typeof value === "object", "object");
  const m = value as Partial<FixtureData>;
  verifyMetadata(m);
  verifyTerminal(m);
  verifyInputs(m);
  requireField(integer(m.rawBytes?.length, 0), "rawBytes.length");
  requireField(text(m.rawBytes?.sha256), "rawBytes.sha256");
  requireField(/^[0-9a-f]{64}$/.test(m.rawBytes.sha256), "rawBytes.sha256");
  requireField(Array.isArray(m.chunks), "chunks");
  requireField(Array.isArray(m.expectedCheckpoints), "expectedCheckpoints");
  validateCheckpointIds(m.expectedCheckpoints);
}

function verifyChunks(chunks: FixtureData["chunks"], byteLength: number): void {
  let end = 0;
  let previousTime = 0;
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
  { byteOffset, prefixSha256, id }: FixtureData["expectedCheckpoints"][number],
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
 * Verify raw delivery and checkpoint integrity before replaying a fixture.
 *
 * @throws Invalid fixture manifest, One-way fixtures cannot contain input events,
 * Missing required checkpoints, Invalid or duplicate checkpoint ID,
 * Fixture digest mismatch, Invalid chunk schedule, Chunk schedule omits bytes,
 * Checkpoint mismatch or Invalid final sentinel.
 */
export function validateFixture(manifest: unknown, input: Uint8Array): FixtureData {
  assertManifest(manifest);
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (bytes.length !== manifest.rawBytes.length || sha256(bytes) !== manifest.rawBytes.sha256) {
    throw new Error("Fixture digest mismatch");
  }
  verifyChunks(manifest.chunks, bytes.length);
  for (const checkpoint of manifest.expectedCheckpoints) verifyCheckpoint(checkpoint, bytes);
  verifySentinel(manifest.finalSentinel, bytes);
  const { length, sha256: digest } = manifest.rawBytes;
  return { ...manifest, rawBytes: { length, sha256: digest } };
}
