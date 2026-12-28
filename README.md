# baud-to-the-bone

> If my calculations are correct, when this baby hits **`9600mph`**... you're gonna see some serious shit.

This repository versions portable terminal inputs for Velocetty's xterm.js
qualification programme. The fixture contract describes input bytes and
checkpoints. Electron setup, renderer measurements and migration verdicts live
in Velocetty.

## Quick start

Use Bun 1.4 or later. The replay CLI imports only Bun and Node built-ins, so
the following commands work without an installed `node_modules` directory.

```sh
bun src/cli.ts verify fixtures/synthetic-v1
bun src/cli.ts replay fixtures/synthetic-v1 original > replay.bin
bun src/cli.ts replay fixtures/synthetic-v1 fixed 1 > fixed.bin
bun src/cli.ts replay fixtures/synthetic-v1 maximum 9600 > maximum.bin
sha256sum fixtures/synthetic-v1/trace.bin replay.bin fixed.bin maximum.bin
```

`original` honours each recorded millisecond offset. `fixed` uses the supplied
positive number of milliseconds between chunks. `maximum` limits cumulative
output to the supplied positive byte rate per second. The output is raw bytes.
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

Regenerate the synthetic fixture with the checked-in recipe and compare it.

```sh
bun src/cli.ts generate fixtures/synthetic-v1
git diff --exit-code -- fixtures/synthetic-v1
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

Here is an illustrative partial report. Omitted checkpoints fail assessment.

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

The structured outcomes are `pass`, `regression`, `known_gap`, `unsupported`,
`skipped` and `infrastructure_failure`. Missing required cases are reported as
`infrastructure_failure`. Assessment exits nonzero unless every case passes.
The reference tests include an intentionally wrong digest and require a
`regression` result.

## Pin an offline input for Velocetty

Pin a reviewed commit SHA rather than a floating branch. Export that revision
as a source bundle and record its SHA-256 digest with Velocetty's test evidence.

```sh
git archive --format=tar --output=baud-to-the-bone.tar <commit-sha>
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
