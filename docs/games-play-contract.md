# Games player contract

Ether hosts the package for `org.ether.games`. The Games screen uses
renderer 19 and opens a shared title page with the canonical title ID.
The game level is launchable, so Vela discovers Play through
`Title.clientLaunch`. Use Ether's [Client launch contract](https://github.com/braedonsaunders/ether/blob/main/docs/plugin-kinds.md#client-launch)
for tickets, the companion relay, the message envelope and automatic resume.

## Runtime and source selection

Games pins EmulatorJS and its cores. On first use Ether stores the runtime
assets in durable plugin cache. Play mounts a granted file, cached licensed
homebrew, or the release selected by the plugin through Ether's indexer,
NZB vault and debrid APIs. Source searches run only on Play. The package
player receives scoped Ether URLs for all asset and content bytes.

The player auto-starts after Vela Play. It displays an in-frame Continue
control when a browser requires a trusted activation. Physical and keyboard
inputs enter through the generic bridge. The player maps those inputs to
the emulator and arranges its touch controls around the host's reserved
rectangles. Vela owns the application menu and native companion transport.

## Saved data

SRAM, ten manual state slots, and the automatic resume checkpoint are
stored separately per viewer and title. Games stages each automatic
checkpoint with a runtime compatibility key before committing it. A
compatible resume loads before the first visible frame. Incompatible
states fall back to SRAM. Starting over retains the last committed state
until the new session commits its first checkpoint.

Manual save operations report `save_slot_empty` for an empty slot,
`save_incompatible` for an incompatible state, and `save_unavailable`
for other storage failures. When a scoped slot request returns 404, the
player reads the scoped slot list to distinguish a missing slot from a
stale launch ticket. A missing list returns `ticket_expired` and leaves
renewal to the host. A competing slot revision still requires confirmation.
