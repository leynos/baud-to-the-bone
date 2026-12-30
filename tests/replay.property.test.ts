/**
 * @file Check byte delivery and schedule invariants over generated partitions.
 *
 * Generated partitions exercise offsets absent from the committed example.
 * Bun runs these properties alongside the fixed regression tests.
 */
import { expect, it } from "bun:test";
import * as fc from "fast-check";
import { createSyntheticFixture, sha256 } from "../src/fixture";
import { replay } from "../src/replay";
import { validateFixture } from "../src/validation";

const fixture = createSyntheticFixture();
const propertySeed = fixture.manifest.seed;
const cuts = fc.uniqueArray(fc.integer({ min: 1, max: 256 }), { maxLength: 20 });
const immediate = { now: () => 0, sleep: async () => {} };

function partition(length: number, candidates: number[]) {
  const ends = candidates.filter((end) => end < length).sort((a, b) => a - b);
  return [...ends, length].map((end, index) => {
    const offset = ends[index - 1] ?? 0;
    return { offset, length: end - offset, atMs: index + 1 };
  });
}

for (const schedule of ["original", "fixed", "maximum"] as const) {
  it(`preserves arbitrary bytes and all checkpoint boundaries under ${schedule}`, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 1, maxLength: 256 }),
        cuts,
        cuts,
        async (bytes, splits, points) => {
          const chunks = partition(bytes.length, splits);
          const expectedCheckpoints = partition(bytes.length, points).map(({ offset, length }) => {
            const byteOffset = offset + length;
            return {
              id: String(byteOffset),
              byteOffset,
              prefixSha256: sha256(bytes.subarray(0, byteOffset)),
            };
          });
          const delivered: number[] = [];
          const ends = new Set<number>();
          await replay(
            bytes,
            { ...fixture.manifest, chunks, expectedCheckpoints },
            { schedule, ...immediate },
            async (part, end) => {
              delivered.push(...part);
              expect(end).toBe(delivered.length);
              ends.add(end);
            },
          );
          expect(Uint8Array.from(delivered)).toEqual(bytes);
          for (const point of expectedCheckpoints) expect(ends.has(point.byteOffset)).toBe(true);
        },
      ),
      { seed: propertySeed },
    );
  });
}

it("accepts complete partitions and rejects gaps, empty chunks and reversed time", () => {
  fc.assert(
    fc.property(
      cuts,
      fc.integer({ min: 1, max: fixture.bytes.length - 1 }),
      fc.nat(),
      (splits, first, index) => {
        const chunks = partition(fixture.bytes.length, [...new Set([first, ...splits])]);
        const manifest = { ...fixture.manifest, chunks };
        validateFixture(manifest, fixture.bytes);
        const position = 1 + (index % (chunks.length - 1));
        const chunk = chunks[position];
        if (!chunk) throw new Error("Partition lacks an interior cut");
        for (const patch of [{ offset: chunk.offset + 1 }, { length: 0 }, { atMs: 0 }]) {
          const changed = [...chunks];
          changed[position] = { ...chunk, ...patch };
          expect(() => validateFixture({ ...manifest, chunks: changed }, fixture.bytes)).toThrow(
            "Invalid chunk schedule",
          );
        }
      },
    ),
    { seed: propertySeed },
  );
});

it("accepts only safe whole ticks and positive whole byte rates", async () => {
  const rate = fc.oneof(
    fc.integer(),
    fc.double(),
    fc.constantFrom(0, 1, -1, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1),
  );
  await fc.assert(
    fc.asyncProperty(rate, rate, async (tickMs, maxBytesPerSecond) => {
      const valid =
        Number.isSafeInteger(tickMs) &&
        tickMs >= 0 &&
        Number.isSafeInteger(maxBytesPerSecond) &&
        maxBytesPerSecond > 0;
      const result = replay(
        fixture.bytes,
        fixture.manifest,
        { schedule: "maximum", tickMs, maxBytesPerSecond, ...immediate },
        async () => {},
      );
      if (valid) await result;
      else await expect(result).rejects.toThrow("Invalid replay rate");
    }),
    { seed: propertySeed },
  );
});
