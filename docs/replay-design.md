# Replay design

## Separate input from observation

The corpus supplies deterministic bytes and expected prefix digests. A
terminal driver knows when the renderer has consumed a write and which
screen state to inspect. Comparing these results separately allows a driver
to report a blank screen even if every byte arrived intact.

A one-way trace has no input events. Sending an interactive trace on a timer
could advance before the terminal replies and change the conversation.
Replay therefore refuses interactive fixtures. Give those to a reply-aware
driver that can wait for each response.

## Schedule against a monotonic start time

The scheduler records one start time and measures elapsed milliseconds with
a monotonic clock. Each original chunk has one target elapsed time.

- Original timing takes `atMs` from the chunk.
- Fixed timing multiplies the zero-based chunk index by the tick length.
- Maximum timing rounds the cumulative byte count multiplied by 1,000 and
  divided by the byte rate up to the next whole millisecond.

Subtracting elapsed time before each sleep absorbs time spent writing and
observing. A missed deadline incurs no further sleep. This bounds cumulative
throughput under the maximum schedule while permitting catch-up bursts.

## Observe exact prefixes

A single write can cross a checkpoint. Waiting until the end of that write
would show the driver later bytes. Split the write at each distinct interior
checkpoint and await the sink before continuing. Preserve all original chunk
boundaries, even those inside UTF-8 and control sequences.

For example, the synthetic chunk covering offsets 99 through 101 becomes
two writes ending at exclusive offsets 100 and 102. Both have the same
deadline. An observation can delay subsequent writes, but adding a checkpoint
does not add a tick. Inspect all cases sharing an offset during that call.

See the [users' guide](users-guide.md) for the sink contract and the
[developers' guide](developers-guide.md) for the module boundaries.
