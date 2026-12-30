# Developers' guide

## Reproduce the fixture

Use Bun 1.4 or later. From the repository root, generate a separate copy and
compare both files byte for byte. Neither comparison prints anything on
success.

```sh
sample=$(mktemp -d)
bun src/cli.ts generate "$sample"
bun src/cli.ts verify "$sample"
cmp fixtures/synthetic-v1/trace.bin "$sample/trace.bin"
cmp fixtures/synthetic-v1/manifest.json "$sample/manifest.json"
```

## Follow a fixture through the library

The [users' guide](users-guide.md) contains a runnable sink example and the
JSON formats. The [replay design](replay-design.md) explains the scheduling
and observation guarantees.

### Generate and load

In `src/fixture.ts`, `createSyntheticFixture()` returns a deterministic
`{ manifest, bytes }` pair in memory. The `FixtureManifest` type extends the
portable `FixtureData` type with `rawBytes.path`. Both types live in
`src/contracts.ts`. The public entry point in `src/index.ts` re-exports the
contract, checkpoint rules, observation parser and assessment functions.
The asynchronous `writeSyntheticFixture(directory, store)`
creates the directory and writes the trace followed by the manifest.

Call `readFixture(directory, store)` to parse the JSON, check the trace file
name, load the bytes and validate the pair. It resolves with the same shape
as the generator. Omit the optional `FixtureStore` to use the local
`fileStore` adapter. In tests, provide asynchronous `mkdir`, `read` and
`write` methods. Reads return a Buffer and writes accept a Buffer or string.
Storage failures reject the corresponding operation. Loading can also reject
malformed JSON, an invalid file name or a failed integrity check.

### Verify integrity

For in-memory data call `validateFixture(manifest, bytes)` in
`src/validation.ts`. It returns `FixtureData` without the file name. It throws
on malformed metadata, inconsistent input events, incorrect length or digest,
a gap or overlap in chunks, decreasing times, incorrect checkpoint prefixes
or an absent or repeated sentinel. `validateCheckpointIds` in
`src/checkpoints.ts`
requires a non-empty list of distinct, non-blank checkpoint IDs.
`sha256(bytes)`, also exported by `src/fixture.ts`, returns a lowercase
hexadecimal digest.

### Schedule writes

Pass verified bytes and metadata to `replay(bytes, manifest, options, sink)`
in `src/replay.ts`. The `ReplayOptions` object uses the `ReplaySchedule`
union from `src/index.ts`. Select `original`, `fixed` or `maximum`. The
library defaults to the fixture's tick length and 9,600 bytes per second.
For deterministic tests inject a monotonic `now()` in milliseconds and an
asynchronous `sleep(milliseconds)` advancing the same clock.

Replay rejects interactive input, one-way input events and invalid rates.
A rejected sleep or sink promise stops delivery. Treat the chunk as a
read-only view of the trace throughout replay.

### Assess observations

In `src/observations.ts`, pass decoded JSON to `parseObservations(value)` for
a `CaseObservation[]`. Invalid or repeated IDs, malformed digests and
unexplained explicit outcomes throw. In `src/assessment.ts`, the function
`assessCases(manifest, observations)`
validates the observations and required IDs and returns one `CaseResult`
per checkpoint. Missing observations are reportable infrastructure failures.
A digest mismatch overrides the reported outcome with a regression.

The `outcomes` list defines the `Outcome` union. Use
`summarizeOutcomes(results)` to include counts for every outcome, even those
with no cases.

### Run commands

In `src/cli.ts`, `parseReplayOptions(args)` rejects unknown schedules and
invalid numeric arguments. `assessFixture(manifest, observations)` prepares
the structured report. `runCli(args, io, store)` connects commands to output,
error messages and exit status. Supply a `CliOutput` object with asynchronous
`stdout` and synchronous `stderr` and `exit` methods
to observe these effects in a test. The optional store handles fixture and
observation reads and defaults to `fileStore`. Await completion before
inspecting these effects.

## Check changes

Run `bun install --frozen-lockfile` to install development tools.
`bunfig.toml` sets the test root to `./tests`. Put new tests there so
`bun test` discovers them and ignores compiled output elsewhere.

- `make test` runs the Bun suite, including `tests/replay.property.test.ts`.
  The development dependency `fast-check`, installed by
  `bun install --frozen-lockfile`, generates byte partitions to check delivery
  and checkpoint boundaries for `original`, `fixed` and `maximum` schedules.
- `make typecheck` checks TypeScript without emitting files.
- `make check-fmt` and `make lint` run Biome checks.
- `make spelling` checks tracked prose using `uv` and requires network access
  to the `typos-config-builder` Git source. Stage new Markdown files first.
- `make all` installs dependencies and runs formatting checks, lint, type
  checking, tests and spelling. Run `make markdownlint` separately for
  Markdown and spelling. In `.markdownlint-cli2.jsonc`, rule `MD013` sets
  `line_length` to 106 for the README tagline required by leynos/velocetty#341
  and `code_block_line_length` to 120.
- `bun run build` emits compiled files. The Makefile's `build` target
  installs dependencies.

The `*.bin binary` rule in `.gitattributes` prevents Git from converting line
endings in `fixtures/synthetic-v1/trace.bin`. Its bytes must remain identical
on every platform for the digest and checkpoint offsets to match.
