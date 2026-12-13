# Setting it up for the household

One server at home, reached over Tailscale from both homes. Every device plays
by itself and the server keeps the library and everyone's saves.

Starting from nothing? [Installing on a Proxmox VM](install-on-proxmox.md) goes
through it step by step.

## 1. Give it one https address

Offline play, installing the app and signing in all need `https`. Tailscale does
that for you. In the Tailscale admin console, turn on **MagicDNS** and **HTTPS
Certificates** (both under DNS). Then, on the machine running the server:

```sh
tailscale serve --bg 5173
tailscale serve status    # shows the address, like https://games.your-tailnet.ts.net
```

Use that one address everywhere, at home too. A browser keeps offline games and
its sign-in per address, so a second address is a second, empty device. A plain
`http://192.168.x.x:5173` address can't sign in or work offline.

Put it in `.env`:

```sh
APP_URL="https://games.your-tailnet.ts.net"
```

Then rebuild (`docker compose up --build -d`, or `npm run build`). The address is
built into the app, and without it every form is refused, signing in included.

**In a second home**, either sign its devices in to your tailnet, or share just
this machine with that household's own Tailscale account (admin console, Machines, Share).
Sharing gives them the games server and nothing else of yours.

## 2. Sign in with Pocket ID

The same Pocket ID that Ribbon uses. Skip this to keep emails and passwords.

1. In Pocket ID, add an OIDC client. Leave **Public client** off, and set the
   callback URL to `https://games.your-tailnet.ts.net/sign-in/callback`.
   Use the client's allowed groups to choose who may come in: anyone Pocket ID
   lets through is let in here without further approval.
2. **If people already have accounts here, connect them first,** or they'd be
   refused when they sign in. Do this while still on passwords:

   ```sh
   npm run link                          # who's here
   npm run link -- ann@example.com ann   # this account is "ann" at Pocket ID
   ```

   In Docker: `docker compose exec app npm run link -- ann@example.com ann`.
   Each link waits two weeks for that person's first sign-in.
3. Set these in `.env` and rebuild:

   ```sh
   SIGN_IN="pocket-id"
   APP_URL="https://games.your-tailnet.ts.net"
   POCKET_ID_URL="https://id.your-tailnet.ts.net"
   POCKET_ID_CLIENT_ID="..."
   POCKET_ID_CLIENT_SECRET="..."
   ADMINS="ann"     # usernames, separated by commas
   ```

If one is missing the server refuses to start and says which are needed. To go
back, set `SIGN_IN="accounts"`.

The server itself also has to reach `POCKET_ID_URL`. The compose file uses the
machine's own network, as Ribbon's does, so tailnet names work from inside it.

## 3. Put it on your devices

**Laptop, PC, phone.** Open the address in Chrome or Edge and choose *Install*
(on a phone, *Add to Home screen*). Plug in or pair a controller and press a
button. Whoever presses first is player one.

**Steam Deck.** In Desktop Mode, open Konsole and run the line shown at
`/deck` on your server. It installs Chrome if needed, lets it see the
controller, and adds ROMSTHO to your Steam library. The first time it starts it
shows a code to enter at `/link` on your phone. There's no password to type, and
the Deck stays signed in for 180 days.

Away from home the Deck needs Tailscale too. SteamOS has no package for it, so
use Tailscale's [deck-tailscale](https://github.com/tailscale-dev/deck-tailscale)
installer. Games taken offline don't need it.

**In a game:** Esc, or Select and Start together, opens the menu.

## 4. Going somewhere without a connection

On a game's page choose **Take offline**. That downloads the game, the emulator
and your saves, and borrows the game for 30 days. Open the app as usual when
there's no connection and it shows what's on the device. Saves upload the next
time the app is open and can reach the server.

Installed on two devices and played on both while apart? You're asked which
save to carry on from. The other one stays in **Cloud saves**.

## 5. PSP games

They play in Chrome and Edge. Add them like any others, as `.iso` or `.cso`
files. They're a gigabyte or so each, and go in `prisma/discs` unless `.env` says
otherwise:

```sh
DISCS_FOLDER="/mnt/big-disk/romstho-discs"
```

Then `docker compose up -d`. The first time a device plays one it downloads all
of it. After that the game starts from the device's own copy.

Open the menu or quit before closing the tab. Closing it in the middle of a PSP
game can cost up to a minute of play, since the last snapshot. Saving in the game
itself is always kept.

## 6. Back it up

Everything except PSP games is in one SQLite file. Copy it with SQLite's own
backup command, which is safe while the server runs:

```sh
sqlite3 prisma/dev.db ".backup '/somewhere/else/romstho.db'"
```

PSP games are the files in `DISCS_FOLDER`. Their saves are in the database with
all the others, so if you still have the games elsewhere, that folder can go
without.

Never clean up with `docker system prune --volumes`: if the database is in a
volume, that deletes it.
