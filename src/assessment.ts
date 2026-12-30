/**
 * @file Classify required checkpoints and summarize driver outcomes.
 *
 * Drivers call assessCases with parsed observations. Checkpoint IDs link each
 * result to its expected bytes so omissions remain visible in the CLI summary.
 */
import { validateCheckpointIds } from "./checkpoints";
import {
  type CaseObservation,
  type CaseResult,
  type FixtureData,
  type Outcome,
  outcomes,
} from "./contracts";
import { parseObservations } from "./observations";

/** Count every outcome, including zero counts for absent categories. */
export function summarizeOutcomes(results: readonly CaseResult[]): Record<Outcome, number> {
  // The complete outcome tuple seeds every key before we count any results.
  const counts = Object.fromEntries(outcomes.map((name) => [name, 0])) as Record<Outcome, number>;
  for (const result of results) counts[result.outcome] += 1;
  return counts;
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
