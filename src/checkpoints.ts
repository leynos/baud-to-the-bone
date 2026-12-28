/**
 * @file Share checkpoint identity rules between validation and assessment.
 *
 * Both validation and assessment call validateCheckpointIds before indexing
 * cases. Unique names keep cases distinct even at a shared byte offset.
 */
import type { FixtureData } from "./contracts";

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
