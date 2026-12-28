# Migrate from the starter template to fixture schema v1

This is the first versioned fixture contract. The private package still has
version `0.0.0`. Schema v1 identifies the data format independently of a
package release.

The starter export `greet(name)` and its tests in `tests/index.test.ts` have
been removed. Delete template imports and assertions. If a local application
used the example greeting, retain that function in the application. There is
no equivalent in the replay library.

For a new integration, start with `bun src/cli.ts verify`. Use `generate` to
create a local fixture, `replay` to deliver its bytes and `assess` to check a
driver's observations. Library callers should await `readFixture` and then
`replay`, implementing the asynchronous sink described in the
[users' guide](users-guide.md). See the [developers' guide](developers-guide.md)
for the new types and test commands.
