/** @file Define the portable fixture and assessment contracts used by replay clients. */

export type ReplaySchedule = "original" | "fixed" | "maximum";
export type Outcome =
  "pass" | "regression" | "known_gap" | "unsupported" | "skipped" | "infrastructure_failure";

export interface FixtureManifest {
  schemaVersion: 1;
  id: string;
  sourceRevision: string;
  licence: string;
  redistribution: "permitted" | "prohibited";
  kind: "one_way" | "interactive";
  rawBytes: { path: string; length: number; sha256: string };
  geometry: { columns: number; rows: number };
  terminalCapabilities: string[];
  seed: number;
  clock: { origin: string; tickMs: number };
  inputEvents: Array<{ atMs: number; bytesHex: string }>;
  chunks: Array<{ offset: number; length: number; atMs: number }>;
  expectedCheckpoints: Array<{ id: string; byteOffset: number; prefixSha256: string }>;
  finalSentinel: string;
}

export interface CaseObservation {
  id: string;
  actualSha256?: string;
  outcome?: Exclude<Outcome, "pass" | "regression">;
  reason?: string;
}

export interface CaseResult {
  id: string;
  outcome: Outcome;
  expectedSha256: string;
  actualSha256?: string;
  reason?: string;
}

const explicitOutcomes = new Set(["known_gap", "unsupported", "skipped", "infrastructure_failure"]);

function validateObservation(observation: CaseObservation): void {
  if (observation.outcome) {
    if (!explicitOutcomes.has(observation.outcome) || !observation.reason) {
      throw new Error(`Invalid explicit outcome for ${observation.id}`);
    }
    return;
  }
  const digest = observation.actualSha256;
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new Error(`Invalid digest for ${observation.id}`);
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

/**
 * Classify every required checkpoint, including those omitted by a driver.
 *
 * @example assessCases(manifest, []) returns an infrastructure failure for
 * each checkpoint because the required observations are missing.
 */
export function assessCases(
  manifest: FixtureManifest,
  observations: CaseObservation[],
): CaseResult[] {
  const observedById = new Map(observations.map((observation) => [observation.id, observation]));
  return manifest.expectedCheckpoints.map((checkpoint) => {
    const observation = observedById.get(checkpoint.id);
    if (!observation) {
      return {
        id: checkpoint.id,
        outcome: "infrastructure_failure",
        expectedSha256: checkpoint.prefixSha256,
        reason: "Required case is missing",
      };
    }
    if (observation.outcome) {
      return {
        id: checkpoint.id,
        outcome: observation.outcome,
        expectedSha256: checkpoint.prefixSha256,
        ...(observation.reason ? { reason: observation.reason } : {}),
      };
    }
    return {
      id: checkpoint.id,
      outcome: observation.actualSha256 === checkpoint.prefixSha256 ? "pass" : "regression",
      expectedSha256: checkpoint.prefixSha256,
      ...(observation.actualSha256 ? { actualSha256: observation.actualSha256 } : {}),
    };
  });
}
