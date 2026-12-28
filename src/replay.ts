/**
 * @file Replay verified raw terminal bytes under three explicit schedules.
 *
 * After validation, pass a byte sink and optional clock to replay. Awaiting
 * each write lets the driver inspect a checkpoint before delivery resumes.
 */

import { setTimeout as delay } from "node:timers/promises";
import type { FixtureData, ReplaySchedule } from "./contracts";

export interface ReplayOptions {
  schedule: ReplaySchedule;
  tickMs?: number;
  maxBytesPerSecond?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
}

function validateRate(tickMs: number, maxBytesPerSecond: number): void {
  if (!Number.isSafeInteger(tickMs) || tickMs < 0) throw new Error("Invalid replay rate");
  if (!Number.isSafeInteger(maxBytesPerSecond) || maxBytesPerSecond < 1) {
    throw new Error("Invalid replay rate");
  }
}

type ReplaySink = (chunk: Uint8Array, endOffset: number) => Promise<void>;

// Keep every original chunk boundary. Extra writes at checkpoints share their
// parent chunk's deadline, so adding an observation never adds a fixed tick.
function* deliveryRanges(manifest: FixtureData) {
  const offsets = new Set(manifest.expectedCheckpoints.map((point) => point.byteOffset));
  const boundaries = [...offsets].sort((a, b) => a - b);
  let next = 0;
  for (const [index, chunk] of manifest.chunks.entries()) {
    let start = chunk.offset;
    const end = start + chunk.length;
    let boundary = boundaries[next];
    while (boundary !== undefined && boundary <= end) {
      yield { start, end: boundary, index, chunk };
      start = boundary;
      boundary = boundaries[++next];
    }
    if (start < end) yield { start, end, index, chunk };
  }
}

function scheduler(options: ReplayOptions, manifest: FixtureData) {
  const tickMs = options.tickMs ?? manifest.clock.tickMs;
  const maxBytesPerSecond = options.maxBytesPerSecond ?? 9600;
  validateRate(tickMs, maxBytesPerSecond);
  return (index: number, chunk: FixtureData["chunks"][number]): number => {
    if (options.schedule === "original") return chunk.atMs;
    if (options.schedule === "fixed") return index * tickMs;
    return Math.ceil(((chunk.offset + chunk.length) * 1000) / maxBytesPerSecond);
  };
}

/**
 * Await each sink write, including any observation at its exclusive end offset.
 *
 * @throws Interactive fixtures need a reply-aware driver, One-way fixtures
 * cannot contain input events, Invalid replay rate, or a clock, sleep or sink error.
 * @example replay(bytes, manifest, { schedule: "fixed", tickMs: 1 }, sink)
 * schedules each original chunk one millisecond after the previous deadline.
 */
export async function replay(
  bytes: Uint8Array,
  manifest: FixtureData,
  options: ReplayOptions,
  sink: ReplaySink,
): Promise<void> {
  if (manifest.kind !== "one_way")
    throw new Error("Interactive fixtures need a reply-aware driver");
  if (manifest.inputEvents.length > 0)
    throw new Error("One-way fixtures cannot contain input events");
  const targetTime = scheduler(options, manifest);
  const sleep = options.sleep ?? ((milliseconds: number) => delay(milliseconds));
  const now = options.now ?? (() => performance.now());
  const ranges = deliveryRanges(manifest);
  const started = now();
  for (const { start, end, index, chunk } of ranges) {
    const remaining = targetTime(index, chunk) - (now() - started);
    if (remaining > 0) await sleep(Math.ceil(remaining));
    await sink(bytes.subarray(start, end), end);
  }
}
