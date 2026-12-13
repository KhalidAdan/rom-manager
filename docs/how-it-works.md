# How it works

## Games run on the device, not on the server

Cloud gaming services stream video because their games need hardware you don't
have. A Game Boy Advance game doesn't. Running the emulator in the browser means
no input lag, no server GPU, no limit on how many people play at once, and games
that work with no connection at all. What the server provides is everything
around that: the library, the loans and the saves.

## Saves

`app/queries/saves/saves.ts` on the server, `app/lib/saves/` in the browser.

The rule everything follows: **a save is never overwritten.** Every upload is a
new revision. The *head* is the one devices load.

- A device says which revision its save was made from. If that is still the
  head, the upload becomes the new head.
- If it isn't, two devices went separate ways. The upload is kept on a branch
  and the player is asked, once, which to carry on from.
- Retrying an upload is always safe. A device recognises its own earlier one.
- Restoring an old save adds a copy on top, so it can be undone as well.
- Old battery saves thin out with age (`retention.ts`): one an hour for a day,
  one a day for a month, then one a week for good. The ten newest always stay,
  and so do undecided branches. Snapshots keep only the newest few.

There are two kinds. `SRAM` is the cartridge's battery save, what the game
itself writes. A PSP game writes a folder of files to a memory stick instead,
so for those it's that folder as a zip (`memory-stick.ts`). `STATE` is a
snapshot of the whole machine. Slot 0 is taken
automatically and lets another device carry on mid-jump. A snapshot contains a
copy of the battery save, so it's only resumed when that matches the newest
battery save. Otherwise it would quietly undo an in-game save.

A save goes to IndexedDB first and then to the server. The page can close, the
battery can die and the server can be off without losing it.

## One copy, one player

A game is borrowed by playing it. Starting it on a second device of your own
moves it there: the first device notices at its next heartbeat, uploads the
exact moment it was at, and pauses.

## Offline

`public/sw.js` saves one page, `/offline`, and the emulator. ROMs and saves are
in IndexedDB (`app/lib/device-db.ts`), so clearing the cache can't lose any.

## The emulator

`app/lib/player/emulator.ts` is the only file that knows about EmulatorJS.
Everything else uses the small `Emulator` interface in `types.ts`.
`player-controller.ts` runs a sitting from "finding your save" to "save and
quit", and is tested without a browser against the real server code.

There are two versions of EmulatorJS. Cartridges run on 4.1.1, in
`public/emulatorjs`. The PSP needs a newer one, in `public/emulatorjs-psp`:
4.2.3 garbles the text of the PSP's own save screens, and the first 4.3.0
fails when asked for a snapshot, so this is the nightly build of 2026-07-25.
Moving cartridges to it as well would strand everyone's snapshots, which only
load in the core that made them, and part from the Apple TV's cores.
`app/lib/player/engine.ts` picks one. Replacing the PSP's strands its snapshots
in the same way; in-game saves carry over.

The PSP's core runs on several threads. Browsers allow that only on `https`, and
only on pages that shut other sites out (`isolation.ts`), so every page is sent
that way. Nothing here may be loaded from another site: give it a route of ours.

The Apple TV has no browser, so it has an app of its own in `tv/`
([tv/README.md](../tv/README.md)): the same three emulators, at the same
versions, with couch mode's shelves around them. To the server it's another
device. It signs in with a code, reads `/api/couch`, and uses the same routes
for sessions and saves as a browser does.

The Apple TV can't play PSP games. `/api/couch` leaves out systems without
`isOnTv`, since the app can't open a library with one it doesn't know.

Adding a system: add its core to `public/emulatorjs/data/cores`, then one entry
in `app/lib/systems.ts`. For the Apple TV as well, add the core to
`tv/build-cores.sh` at the same version, and an entry in `GameSystem.swift`.

## Games on disc

A PSP disc holds up to 1.8 GB, more than a row in SQLite should, so each is a
file in `DISCS_FOLDER` (`app/lib/discs.server.ts`) and the database has its
name. They travel in pieces of 16 MB, both ways. Going up, a whole one could
take longer than the server allows a request. Coming down, React Router holds on
to everything it has sent until an answer is finished, which for a whole disc
is over a gigabyte of the server's memory.

A browser keeps the last three discs it played, so only the first start waits
for the download.

# Where it could go next

Roughly in order of how much they'd add for the effort.

1. **RetroArch and EmuDeck saves.** RetroArch can sync over WebDAV. A small
   WebDAV endpoint in front of the same save history would let native emulators
   on the Deck share saves with the browser. The file layout already matches
   (`saves/mGBA/Game.srm`).
2. **More systems.** NES, Genesis and N64 need only a core and an entry in
   `systems.ts`. PlayStation can use what the PSP does for discs, and needs a
   way to tell its discs from others (`psp-disc.ts`).
3. **PSP on the Apple TV.** Needs the core built for tvOS, and drawing by the
   graphics chip, which the three cores there now do without.
4. **Playing together.** EmulatorJS has netplay. Across two homes on one tailnet
   there's no NAT to fight.
5. **Backups the server does itself,** with a page that shows the last one.
6. **Streaming for what a browser can't emulate** (GameCube, PS2, PC games).
   [Sunshine and Moonlight](https://github.com/LizardByte/Sunshine) already do
   this well over Tailscale. The idea would be to launch those from the same
   library rather than rebuild them.
