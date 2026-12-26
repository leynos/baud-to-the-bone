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
offsets and SHA-256 digests of prefixes. The final sentinel is unique.

The synthetic trace enters the alternate screen, wraps output at 12 columns,
prints UTF-8, performs a synchronized redraw, restores the screen and cursor,
and prints its sentinel. Its chunks split both UTF-8 and CSI sequences.
`verify` rejects a changed digest, missing byte range or mismatched checkpoint.

Only sources with `redistribution: "permitted"` belong in this repository. Keep
inputs lacking redistribution rights in a local fixture directory and record
their source and digest there. The CLI reads a directory path, so those local
fixtures can use the same contract without being committed.

## Results and interactive cases

One-way traces have `kind: "one_way"` and require no terminal replies. A case
that sends queries and waits for replies has `kind: "interactive"`. Such a case
needs a reply-aware driver. The replay command rejects it.

A driver can write an observations JSON array. Each entry has a checkpoint `id`
and an `actualSha256` digest, or an explicit `outcome` and `reason`. Assessment
reports every required checkpoint, including missing observations.

```json
[
  { "id": "alternate-screen", "actualSha256": "64 lowercase hex digits" },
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
