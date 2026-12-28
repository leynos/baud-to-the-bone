/**
 * @file Parse untrusted driver observations and reject duplicate IDs.
 *
 * Call parseObservations before assessment to catch malformed driver output
 * early. The allowed outcomes come from the shared contracts module.
 */
import { type CaseObservation, outcomes } from "./contracts";

const explicitOutcomes = new Set(outcomes);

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
