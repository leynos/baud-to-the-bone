# baud-to-the-bone

> If my calculations are correct, when this baby hits **`9600mph`**... you're gonna see some serious shit.

This repository versions portable terminal inputs for Velocetty's xterm.js
qualification programme. The fixture contract describes input bytes and
checkpoints. Electron setup, renderer measurements and migration verdicts live
in Velocetty.

With Bun 1.4 or later, verify the bundled synthetic trace offline.

```sh
bun src/cli.ts verify fixtures/synthetic-v1
```

- [Users' guide](docs/users-guide.md) covers generation, replay, assessment
  and pinning a bundle for Velocetty.
- [Developers' guide](docs/developers-guide.md) describes the library,
  validation boundaries and contributor checks.
- [Replay design](docs/replay-design.md) explains the timing and checkpoint
  guarantees.
- [Migration to fixture schema v1](docs/migration-v1.md) covers the change
  from the starter template.
