/** @file Replay verified raw terminal bytes under three explicit schedules. */

import { setTimeout as delay } from "node:timers/promises";
import type { FixtureManifest, ReplaySchedule } from "./index";

export interface ReplayOptions {
  schedule: ReplaySchedule;
  tickMs?: number;
  maxBytesPerSecond?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

function validateRate(tickMs: number, maxBytesPerSecond: number): void {
  if (!Number.isSafeInteger(tickMs) || tickMs < 0) throw new Error("Invalid replay rate");
  if (!Number.isSafeInteger(maxBytesPerSecond) || maxBytesPerSecond < 1) {
    throw new Error("Invalid replay rate");
  }
}

/**
 * Replay bytes without decoding, normalizing, or joining the declared chunks.
 *
 * @example replay(bytes, manifest, { schedule: "fixed", tickMs: 1 }, sink)
 * writes every declared chunk one millisecond apart.
 */
export async function replay(
  bytes: Uint8Array,
  manifest: FixtureManifest,
  options: ReplayOptions,
  sink: (chunk: Uint8Array) => Promise<void>,
): Promise<void> {
  const tickMs = options.tickMs ?? manifest.clock.tickMs;
  const maxBytesPerSecond = options.maxBytesPerSecond ?? 9600;
  validateRate(tickMs, maxBytesPerSecond);
  const sleep = options.sleep ?? ((milliseconds: number) => delay(milliseconds));
  let elapsed = 0;
  let byteCount = 0;
  for (const [index, chunk] of manifest.chunks.entries()) {
    byteCount += chunk.length;
    const target =
      options.schedule === "original"
        ? chunk.atMs
        : options.schedule === "fixed"
          ? index * tickMs
          : Math.ceil((byteCount * 1000) / maxBytesPerSecond);
    if (target > elapsed) await sleep(target - elapsed);
    elapsed = target;
    await sink(bytes.subarray(chunk.offset, chunk.offset + chunk.length));
  }
}
