/**
 * @file Generate and validate deterministic one-way terminal trace fixtures.
 *
 * Storage adapters call validateFixture in validation.ts before exposing
 * bytes to replay. This module also re-exports sha256 from validation.ts so
 * existing drivers can calculate prefix digests through the same import.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FixtureManifest } from "./contracts";
import { sha256, validateFixture } from "./validation";

export { sha256 } from "./validation";

export interface FixtureStore {
  read(path: string): Promise<Buffer>;
  write(path: string, data: Buffer | string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

export const fileStore: FixtureStore = {
  read: (path) => readFile(path),
  write: (path, data) => writeFile(path, data),
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
};

const sentinel = "BAUD-FINAL-6D2F84A1";
const segments = [
  ["alternate-screen", "\u001b[?1049h\u001b[?25l\u001b[H\u001b[2J"],
  ["wrapped-output", "Width twelve wraps this line.\r\nUTF-8: é🦀\r\n"],
  ["synchronized-redraw", "\u001b[?2026h\u001b[H\u001b[31mREADY\u001b[0m\u001b[?2026l"],
  ["cleanup", `\u001b[?2026l\u001b[0m\u001b[?25h\u001b[?1049l${sentinel}\r\n`],
] as const;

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
export async function writeSyntheticFixture(
  directory: string,
  store: FixtureStore = fileStore,
): Promise<void> {
  const { manifest, bytes } = createSyntheticFixture();
  await store.mkdir(directory);
  await store.write(join(directory, manifest.rawBytes.path), bytes);
  await store.write(join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

function traceName(value: unknown): string {
  const path = (value as { rawBytes?: { path?: unknown } } | null)?.rawBytes?.path;
  if (typeof path !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(path)) {
    throw new Error("Invalid fixture manifest: rawBytes.path");
  }
  return path;
}

/**
 * Verify the digest, contiguous chunk schedule and all declared checkpoints.
 *
 * @throws Store read errors, malformed JSON, Invalid fixture manifest for an
 * unsafe file name, or any metadata, digest, schedule, checkpoint or sentinel
 * failure from {@link validateFixture}.
 * @example readFixture("fixtures/synthetic-v1") resolves only when its raw
 * bytes and every checkpoint agree with the manifest.
 */
export async function readFixture(
  directory: string,
  store: FixtureStore = fileStore,
): Promise<{ manifest: FixtureManifest; bytes: Buffer }> {
  const json = await store.read(join(directory, "manifest.json"));
  const value: unknown = JSON.parse(json.toString("utf8"));
  const path = traceName(value);
  const bytes = await store.read(join(directory, path));
  const data = validateFixture(value, bytes);
  return { manifest: { ...data, rawBytes: { path, ...data.rawBytes } }, bytes };
}
