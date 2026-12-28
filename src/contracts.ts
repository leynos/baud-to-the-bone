/**
 * @file Define the portable fixture and assessment contracts used by replay clients.
 *
 * Validation, replay and assessment share these types and the outcomes tuple.
 * Drivers can describe a trace without depending on a storage adapter.
 */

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
