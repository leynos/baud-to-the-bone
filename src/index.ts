/** @file Define the portable fixture and assessment contracts used by replay clients. */

export type ReplaySchedule = "original" | "fixed" | "maximum";
export const outcomes = [
  "pass",
  "regression",
  "known_gap",
  "unsupported",
  "skipped",
  "infrastructure_failure",
] as const;
export type Outcome = (typeof outcomes)[number];

export interface FixtureData {
  schemaVersion: 1;
  id: string;
  sourceRevision: string;
  licence: string;
  redistribution: "permitted" | "prohibited";
  kind: "one_way" | "interactive";
  rawBytes: { length: number; sha256: string };
  geometry: { columns: number; rows: number };
  terminalCapabilities: string[];
  seed: number;
  clock: { origin: string; tickMs: number };
  inputEvents: Array<{ atMs: number; bytesHex: string }>;
  chunks: Array<{ offset: number; length: number; atMs: number }>;
  expectedCheckpoints: Array<{ id: string; byteOffset: number; prefixSha256: string }>;
  finalSentinel: string;
}

/** The on-disk contract retains the file name for existing fixture clients. */
export interface FixtureManifest extends FixtureData {
  rawBytes: FixtureData["rawBytes"] & { path: string };
}

export interface CaseObservation {
  id: string;
  actualSha256?: string;
  outcome?: Outcome;
  reason?: string;
}

export interface CaseResult {
  id: string;
  outcome: Outcome;
  expectedSha256: string;
  actualSha256?: string;
  reason?: string;
}

const explicitOutcomes = new Set(outcomes);

/** Count every outcome, including zero counts for absent categories. */
export function summarizeOutcomes(results: readonly CaseResult[]): Record<Outcome, number> {
  // The complete outcome tuple seeds every key before we count any results.
  const counts = Object.fromEntries(outcomes.map((name) => [name, 0])) as Record<Outcome, number>;
  for (const result of results) counts[result.outcome] += 1;
  return counts;
}

/** Every required case needs its own observation, even at a shared byte offset. */
export function validateCheckpointIds(checkpoints: FixtureData["expectedCheckpoints"]): void {
  if (checkpoints.length === 0) throw new Error("Missing required checkpoints");
  const ids = new Set<string>();
  for (const checkpoint of checkpoints) {
    const id = checkpoint?.id;
    const valid = typeof id === "string" && id.trim().length > 0;
    if (!valid || ids.has(id)) throw new Error("Invalid or duplicate checkpoint ID");
    ids.add(id);
  }
}

function validateObservation({ id, outcome, reason, actualSha256 }: CaseObservation): void {
  if (outcome !== undefined) {
    const explained = typeof reason === "string" && reason.trim().length > 0;
    if (!explicitOutcomes.has(outcome) || !explained)
      throw new Error(`Invalid explicit outcome for ${id}`);
    if (outcome !== "pass" && actualSha256 === undefined) return;
  }
  validateDigest(id, actualSha256);
}

function validateDigest(id: string, digest: unknown): void {
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new Error(`Invalid digest for ${id}`);
  }
}

function claimObservationId(
  observation: Partial<CaseObservation>,
  ids: Set<string>,
): asserts observation is CaseObservation {
  const { id } = observation;
  const validId = typeof id === "string" && id.length > 0;
  if (!validId || ids.has(id)) throw new Error("Observation has an invalid or duplicate ID");
  ids.add(id);
}

function parseObservation(entry: unknown, ids: Set<string>): CaseObservation {
  if (!entry || typeof entry !== "object") throw new Error("Invalid observation");
  const observation = entry as Partial<CaseObservation>;
  claimObservationId(observation, ids);
  validateObservation(observation);
  return observation;
}

/** Validate driver observations before comparing them with required cases. */
export function parseObservations(value: unknown): CaseObservation[] {
  if (!Array.isArray(value)) throw new Error("Observations must be an array");
  const ids = new Set<string>();
  return value.map((entry: unknown) => parseObservation(entry, ids));
}

function classifyCheckpoint(
  checkpoint: FixtureData["expectedCheckpoints"][number],
  observation: CaseObservation | undefined,
): CaseResult {
  const expected = { id: checkpoint.id, expectedSha256: checkpoint.prefixSha256 };
  if (!observation) {
    return { ...expected, outcome: "infrastructure_failure", reason: "Required case is missing" };
  }
  const result = { ...observation, ...expected };
  if (observation.actualSha256 && observation.actualSha256 !== checkpoint.prefixSha256) {
    return { ...result, outcome: "regression", reason: "Delivered prefix digest mismatch" };
  }
  if (!observation.outcome) {
    return { ...result, outcome: "infrastructure_failure", reason: "Missing terminal observation" };
  }
  return { ...result, outcome: observation.outcome };
}

/**
 * Classify every required checkpoint, including those omitted by a driver.
 *
 * @throws If required checkpoints or driver observations are malformed or duplicated.
 * @example assessCases(manifest, []) returns an infrastructure failure for
 * each checkpoint because the required observations are missing.
 */
export function assessCases(manifest: FixtureData, observations: CaseObservation[]): CaseResult[] {
  validateCheckpointIds(manifest.expectedCheckpoints);
  const observedById = new Map(
    parseObservations(observations).map((observation) => [observation.id, observation]),
  );
  return manifest.expectedCheckpoints.map((checkpoint) =>
    classifyCheckpoint(checkpoint, observedById.get(checkpoint.id)),
  );
}
