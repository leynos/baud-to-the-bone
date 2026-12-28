# Users' guide

Use Bun 1.4 or later from the repository root. The CLI uses built-in modules
and runs offline without installing development dependencies.

## Generate and verify a fixture

```sh
bun src/cli.ts generate ./sample
bun src/cli.ts verify ./sample
```

Both commands accept an optional directory. The default is
`fixtures/synthetic-v1`. Generation creates the directory if needed,
overwrites its `manifest.json` and `trace.bin`, and succeeds silently.
Verification reads the manifest and its named binary file and prints one JSON
line. For the supplied 147-byte trace the result is as follows.

```json
{"id":"synthetic-v1","outcome":"pass","sha256":"5914016c7d198093e74a2e21200b5933807cd227ac701880724623cf26ec5580"}
```

## Manifest contract

`fixtures/synthetic-v1/manifest.json` is schema version 1. Its stable `id`,
`sourceRevision`, `licence` and `redistribution` decision identify provenance.
`rawBytes` names the binary file, byte count and SHA-256 digest. `geometry` and
`terminalCapabilities` define the intended terminal. `seed` and `clock` make
generation and timing reproducible. `inputEvents` records terminal input for an
interactive case and is empty for a one-way trace. `chunks` cover the raw bytes
contiguously with offsets, lengths and original times. Checkpoints name byte
offsets and SHA-256 digests of prefixes. At least one checkpoint is required.
Each must have a distinct, non-blank ID. The final sentinel is unique.

The synthetic trace enters the alternate screen, wraps output at 12 columns,
prints UTF-8, performs a synchronized redraw, restores the screen and cursor,
and prints its sentinel. Its chunks split both UTF-8 and CSI sequences.
`verify` rejects a changed digest, missing byte range or mismatched checkpoint.

Only sources with `redistribution: "permitted"` belong in this repository. Keep
inputs lacking redistribution rights in a local fixture directory and record
their source and digest there. The CLI reads a directory path, so those local
fixtures can use the same contract without being committed.

## Replay a one-way trace

```sh
bun src/cli.ts verify fixtures/synthetic-v1
bun src/cli.ts replay fixtures/synthetic-v1 original > replay.bin
bun src/cli.ts replay fixtures/synthetic-v1 fixed 1 > fixed.bin
bun src/cli.ts replay fixtures/synthetic-v1 maximum 9600 > maximum.bin
sha256sum fixtures/synthetic-v1/trace.bin replay.bin fixed.bin maximum.bin
```

All four hashes should match the verification digest. The replay command
takes the fixture directory followed by one schedule.

- `original` honours each recorded millisecond offset.
- `fixed <tickMs>` starts immediately and spaces original chunk deadlines by
  the specified number of milliseconds.
- `maximum <maxBytesPerSecond>` limits cumulative output from the start
  to the specified byte rate. A delayed write can cause a later burst.

Both numeric arguments must be positive safe integers (at most
9,007,199,254,740,991). Use practical values for your timer and workload.
The output is raw bytes.
Redirect it to a file or a terminal test driver, since it contains control
sequences. A fixture is verified before any bytes are written.

The scheduler measures elapsed time with a monotonic clock. Late timers and
slow writes reduce the time left before the next deadline. Overdue chunks run
immediately. The replay library awaits each call to `sink(bytes, endOffset)`,
where `endOffset` counts all bytes delivered so far. It preserves the original
chunk boundaries and splits a chunk at any interior checkpoint, including
byte 100 of the synthetic trace. Both parts share the original deadline.

Use the library sink for exact observations. Write the bytes, wait for the
terminal to consume them and inspect each checkpoint whose `byteOffset`
matches `endOffset` before resolving the sink promise. CLI stdout carries raw
bytes only. A pipe reader must count bytes and split reads itself.

## Results and interactive cases

One-way traces require `kind: "one_way"` and an empty `inputEvents`. A case
that sends queries and waits for replies has `kind: "interactive"`. Such a case
needs a reply-aware driver. The replay command rejects it.

Velocetty checks the actual terminal state at each checkpoint and writes a
JSON array of observations. Give each entry a checkpoint `id`, an explicit
`outcome` and a non-blank `reason` describing the observation. A `pass` also
requires `actualSha256`, the SHA-256 digest of the delivered byte prefix.
Compute it from the writes received by the driver. A differing digest is a
regression. A matching digest alone leaves the terminal observation missing
and produces an infrastructure failure. A driver can report `regression`
even with perfect delivery, for example when the screen is blank.

Use unique checkpoint IDs and lowercase hexadecimal digests of 64 characters.
Save this partial report as `observations.json` to exercise the failure path.

```json
[
  {
    "id": "alternate-screen",
    "actualSha256": "05655ff5160bca5d297b817cd3f100dd4dff25ececb1d216076e4c26f0d794c9",
    "outcome": "pass",
    "reason": "Alternate buffer active and cursor hidden"
  },
  { "id": "synchronized-redraw", "outcome": "regression", "reason": "READY missing after redraw" },
  { "id": "wrapped-output", "outcome": "unsupported", "reason": "No terminal buffer API" }
]
```

```sh
bun src/cli.ts assess fixtures/synthetic-v1 observations.json
```

The JSON report contains `fixture` (the fixture ID), `counts` for all six
outcomes, and a `cases` array in checkpoint order. Each case has `id`,
`expectedSha256` and `outcome`, plus `actualSha256` and `reason` when
available. The example reports one pass, one unsupported case, one regression
and one infrastructure failure for the missing `cleanup` case.

| Outcome | Meaning |
| --- | --- |
| `pass` | Delivery and the driver's terminal check succeeded. |
| `regression` | The prefix digest differed or the driver observed incorrect behaviour. |
| `known_gap` | The driver identified a documented limitation. |
| `unsupported` | The driver lacks a required capability. |
| `skipped` | The driver deliberately left the case unrun. |
| `infrastructure_failure` | A required observation is missing or the test infrastructure failed. |

## Exit status and diagnostics

Success returns 0. Assessment writes the complete report to stdout and
returns 1 if any case fails to pass. Invalid arguments, unreadable files,
malformed observations and invalid fixtures return 1 with a diagnostic on
stderr. For example, `fixed 0` reports `tickMs requires a positive integer`.
A modified trace produces `Fixture digest mismatch` before replay starts.

## Use the library from Bun

This example counts bytes delivered to a sink and classifies an empty set of
observations. Run it from the repository root. Expect 147 bytes and four
infrastructure failures because the sink never inspects a terminal.

```ts
import { readFixture } from "./src/fixture";
import { replay, type ReplayOptions } from "./src/replay";
import { assessCases, parseObservations } from "./src/index";

const { bytes, manifest } = await readFixture("fixtures/synthetic-v1");
const options: ReplayOptions = { schedule: "fixed", tickMs: 1 };
let delivered = 0;
await replay(bytes, manifest, options, async (chunk, endOffset) => {
  delivered += chunk.length;
  if (delivered !== endOffset) throw new Error("Unexpected range");
});
console.log(delivered, assessCases(manifest, parseObservations([])));
```

`readFixture` verifies the input before resolving. Pass a `ReplayOptions`
object with `schedule` and the corresponding `tickMs` or `maxBytesPerSecond`.
The `ReplaySink` callback receives a byte view and its exclusive end offset.
Return a promise that resolves after consumption and observation. Reject it
to halt replay. Pass the decoded JSON array through `parseObservations`
before calling `assessCases`. See the [developers' guide](developers-guide.md)
for error handling and clock injection.

## Pin an offline input for Velocetty

Check out a reviewed commit and pin its full SHA. Export that revision
as a source bundle and record its SHA-256 digest with Velocetty's test evidence.

```sh
revision=$(git rev-parse HEAD)
git archive --format=tar --output=baud-to-the-bone.tar "$revision"
sha256sum baud-to-the-bone.tar
mkdir baud-corpus
tar -xf baud-to-the-bone.tar -C baud-corpus
cd baud-corpus
bun src/cli.ts verify fixtures/synthetic-v1
```

Velocetty's test driver can read `manifest.json` and `trace.bin` from this
extracted, pinned corpus. It should verify the declared digest and carry the
commit SHA and input digest into its report. It need not add this repository as
a production dependency. The corpus reports byte inputs and expectations.
Velocetty's driver owns cell, pixel and timing observations.
