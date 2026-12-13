# ROMSTHO on the Apple TV

The household's games on the TV, with a controller. Start one in your browser,
put it down, and carry on from the same moment on the sofa, or the other way
round.

tvOS has no browser and no web view, so the web app can't run here. This is a
small native app: SwiftUI for the shelves, and the games run by the same three
emulators as in the browser (mGBA, Gambatte and Snes9x), compiled for the
Apple TV instead of for the web. Everything else is the ROMSTHO server's: the
library, whose turn it is, and everyone's saves.

## What it does

- **Sign in with a code.** Type your server's address once. The TV shows a
  picture to scan with your phone, or a code to type at `/link`, and you say
  yes there. Several people can be signed in, and the TV asks who's playing
  every time. Hold a name to sign them out.
- **The couch.** The shelves of the browser's couch mode. One press is one
  step: down is always the next shelf, up the one above, and each shelf
  remembers the game you left it on. The game you're on is always in the same
  spot on the screen. Back from a game, you're on that game.
- **Playing.** Any controller the Apple TV knows: pair it in Settings, under
  Remotes and Devices. Whoever presses first is player one. The remote hasn't
  enough buttons to play with.
- **The menu.** Hold Start for a moment, or press Select and Start together, or
  Back on the remote. Save to a slot or load from one, restart, quit to the
  library, or close the app.
- **B goes back**, everywhere: from the slots to the menu, from the menu to the
  game, from the library to who's playing, and from there out of the app.
- **Saves**, exactly as in the browser: in-game saves and the moment you put
  the game down go to the server, with four slots in the menu. If the server is
  away they wait on the TV and go up later.

## Building it

Needs a Mac with Xcode, XcodeGen (`brew install xcodegen`), and for the icon
ImageMagick.

```sh
sh tv/build-cores.sh             # the three emulators, about a minute, once
cd tv && xcodegen generate       # makes Romstho.xcodeproj
```

Then open `Romstho.xcodeproj`, or from the command line. `TEAM` is your Apple
team's ID and `TV` your Apple TV's, from `xcrun devicectl list devices`. Neither
belongs in this repository.

```sh
xcodebuild -project Romstho.xcodeproj -scheme Romstho -configuration Release \
  -destination generic/platform=tvOS -derivedDataPath build \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=$TEAM build
xcrun devicectl device install app --device $TV \
  build/Build/Products/Release-appletvos/Romstho.app
```

Signed with a free Apple account, the app opens for seven days and then has to
be built and installed again. Your saves are on the server, and you stay signed
in. With a paid one it lasts a year.

## Testing it

```sh
npm run build
sh tv/test.sh
```

This runs the app in the simulator against a real ROMSTHO server with an empty
database: signing in, playing on two devices at once, pulling the plug, saves
that went different ways. Then it walks about the app with the remote, along
shelves as long as a real household's, and checks after every press that it's
where it should be. That part takes about four minutes; leave it out with
`-only-testing:RomsthoTests`. The games are our own (`RomsthoTests/Cartridge`), and
one snapshot there was made by the browser, so the two can't drift apart
unnoticed.

## Where things are

| | |
| --- | --- |
| `Romstho/Emulator/` | `Core` runs an emulator; `Console` gives it the TV's screen, sound and controllers. |
| `Romstho/Play/Sitting.swift` | One sitting, from finding your save to putting the game away. The browser's `player-controller.ts`, in Swift. |
| `Romstho/Saves/` | Saves on this TV and on the server. The browser's `save-sync.ts`. |
| `Romstho/Server/` | What it asks the server for, and who has signed in. |
| `Romstho/Couch/Couch.swift` | Where you are on the shelves, and what each press does. |
| `Romstho/Couch/`, `SignIn/`, `Play/PlayView.swift`, `Play/PauseMenu.swift` | The screens. |

## Good to know

- **The emulators must stay at the browser's versions.** A snapshot is the
  emulator's memory as it was, and another version may not be able to read it.
  When `public/emulatorjs` is updated, update the commits in `build-cores.sh`
  with it. `testCarriesOnFromTheBrowsersSnapshot` fails if they no longer match,
  once its snapshot has been made again too.
- **tvOS may empty an app's folders when space runs short.** That's where games
  and waiting saves are kept, so a save goes to the server as soon as it can.
  Who's signed in is in the Keychain, which stays.
- **tvOS doesn't choose where you go on the shelves.** Left to itself it moves to
  whatever is nearest on the screen, which changes as shelves scroll, and up and
  down stop meaning anything. `StepCatcher` takes only the direction from it, and
  `Couch` decides. The menus are one column of buttons, where the nearest one is
  always the right one.
- **To tvOS, Start means back.** So a menu opened with Start gets the buttons only
  once they've all been let go (`PlayController`), or it would close again.
- **tvOS can fall one picture behind, and stays there.** Something stumbles, and
  from then on every press shows a sixtieth of a second later. `Pace` notices and
  leaves one picture out, which puts it right. Only a real Apple TV does this, and
  attaching Xcode's profiler shakes it loose, so it's easy to miss.
- **One emulator runs at a time.** They're written to be one machine with one
  game in it, so opening a second closes the first.
