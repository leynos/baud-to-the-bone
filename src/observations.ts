/**
 * @file Parse untrusted driver observations and reject duplicate IDs.
 *
 * Call parseObservations before assessment to catch malformed driver output
 * early. The allowed outcomes come from the shared contracts module.
 */
import { type CaseObservation, type Outcome, outcomes } from "./contracts";

const explicitOutcomes: ReadonlySet<string> = new Set(outcomes);

function isOutcome(value: unknown): value is Outcome {
  return typeof value === "string" && explicitOutcomes.has(value);
}

function validateDigest(id: string, digest: unknown): asserts digest is string {
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new Error(`Invalid digest for ${id}`);
  }
}

function claimObservationId(id: unknown, ids: Set<string>): asserts id is string {
  if (typeof id !== "string" || id.length === 0 || ids.has(id)) {
    throw new Error("Observation has an invalid or duplicate ID");
  }
  ids.add(id);
}

function readOutcome(id: string, outcome: unknown): Outcome | undefined {
  if (outcome !== undefined && !isOutcome(outcome)) {
    throw new Error(`Invalid explicit outcome for ${id}`);
  }
  return outcome;
}

function readReason(id: string, outcome: Outcome | undefined, reason: unknown): string | undefined {
  if (reason !== undefined && typeof reason !== "string") {
    throw new Error(`Invalid observation reason for ${id}`);
  }
  if (outcome !== undefined) {
    if (!reason || !reason.trim()) throw new Error(`Invalid explicit outcome for ${id}`);
  }
  return reason;
}

function requiresDigest(outcome: Outcome | undefined): boolean {
  return outcome === undefined || outcome === "pass";
}

function readDigest(id: string, outcome: Outcome | undefined, digest: unknown): string | undefined {
  if (digest !== undefined) validateDigest(id, digest);
  if (requiresDigest(outcome)) {
    if (digest === undefined) throw new Error(`Invalid digest for ${id}`);
  }
  return digest;
}

function observationFields(entry: unknown): Map<string, unknown> {
  if (!entry || typeof entry !== "object") throw new Error("Invalid observation");
  return new Map<string, unknown>(Object.entries(entry));
}

function parseObservation(entry: unknown, ids: Set<string>): CaseObservation {
  const fields = observationFields(entry);
  const id = fields.get("id");
  claimObservationId(id, ids);
  const outcome = readOutcome(id, fields.get("outcome"));
  const reason = readReason(id, outcome, fields.get("reason"));
  const digest = readDigest(id, outcome, fields.get("actualSha256"));
  // Return only checked fields, without passing a driver's extra properties
  // through an assertion into the public observation contract.
  return {
    id,
    ...(outcome === undefined ? {} : { outcome }),
    ...(reason === undefined ? {} : { reason }),
    ...(digest === undefined ? {} : { actualSha256: digest }),
  };
}

/** Validate driver observations before comparing them with required cases. */
export function parseObservations(value: unknown): CaseObservation[] {
  if (!Array.isArray(value)) throw new Error("Observations must be an array");
  const ids = new Set<string>();
  return value.map((entry: unknown) => parseObservation(entry, ids));
}
