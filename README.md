# ROMSTHO

The household's game collection, playable on anything with a browser: PC, laptop,
Steam Deck, phone. Games run on the device, and saves follow you between them.

- **Game Boy, Game Boy Color, Game Boy Advance, SNES and PSP**
- **Cloud saves** that are never overwritten, with a history you can go back in
- **Pick up mid-level** on another device
- **Take games offline** and have the saves upload when you're back
- **Controller first**, with a couch mode for the TV and the Deck
- **On the Apple TV**, as an app of its own ([tv/README.md](tv/README.md))
- **Pocket ID** sign-in, or plain accounts

Installing it on a server: [docs/install-on-proxmox.md](docs/install-on-proxmox.md).
Setting it up at home: [docs/household-setup.md](docs/household-setup.md).
How it's built and where it could go: [docs/how-it-works.md](docs/how-it-works.md).
Carrying on with the work: [docs/handoff.md](docs/handoff.md).

## Development setup

Requires Node >= 22.12. After `npm install`, generate the Prisma client
(it lives in `app/generated/` and is gitignored):

```sh
npx prisma generate --sql
```

TypedSQL generation needs a reachable database. `DATABASE_URL` resolves
relative to the project root (Prisma 7 config), so the default is
`file:./prisma/dev.db`. After pulling, bring it up to date with
`npx prisma migrate deploy`, then generate again.

Tests run against throwaway databases, never yours: `npm test`. There are two kinds, and that runs both:

- `*.spec.ts` covers the server, in Node.
- `*.browser.spec.tsx` covers pages in a real browser, using the Chrome you have installed. `npm run test:browser` runs only these, and adding `-- --browser.headless=false` lets you watch. They show a page with made-up data, so signing in and real server rendering are still worth trying by hand.

## Working with EmulatorJS

EmulatorJS is located in the public/ folder for easy manipulation of the emulator at runtime in dev. You can add any cores you like for RetroArch and experiment with emscripten settings.
There are two of them: `public/emulatorjs` (4.1.1) for cartridges, and `public/emulatorjs-psp`, a newer one, for the PSP. [Why](docs/how-it-works.md#the-emulator).
Note: Any changes to EmulatorJS will need to be minified via public/emulatorjs/data/minify/index.js. To update emulator JS, you'll need to fetch a copy from the repo and extract it into public/.

## ROM Scanning

ROM scanning is powered by IGDB, which requires a Twitch.tv client ID. Session secrets can be generated via `openssl rand -base64 32`. Follow the [IGDB documentation](https://api-docs.igdb.com/#getting-started) to set up your API access.

If games are missing art or details, `npm run details` shows what it would fill in, and `npm run details -- --save` does it. It never changes what's there already.

## Important Notes

Updating a running server. Back up the database first
([how](docs/household-setup.md#6-back-it-up)); migrations run when it starts.

```sh
sudo docker compose up --build -d
sudo docker image prune -f
```

Don't use `docker system prune --volumes`: the library and everyone's saves can
live in a volume.
