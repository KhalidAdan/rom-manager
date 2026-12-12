# Picking this up on another machine

Where the household-cloud work stands, for whoever (or whichever Claude) carries
on. Delete this file once the server is running.

## Where it stands

The work is on the branch `feat/household-cloud`, in
[pull request 10](https://github.com/KhalidAdan/rom-manager/pull/10).
[How it works](how-it-works.md) explains the design and lists ideas for later.

**Next: install it on a new VM in the homelab**, by following
[Installing on a Proxmox VM](install-on-proxmox.md). Decided so far:

- A VM of its own, not a container on a machine that's already busy. Put it on a
  node in the same house as most of the playing.
- It starts with an empty library. Nothing is moved over from the development
  machine.
- Sign in with the same Pocket ID as Ribbon. With no accounts there yet, nobody
  has to be connected first.

The guide clones `main`, so merge the pull request first. To install without
merging, add `-b feat/household-cloud` to the `git clone` line.

## Nobody has tried these yet

- The install guide from start to finish, and building the Docker image. There
  was no Docker on the machine this was written on.
- A real Steam Deck or a physical controller.
- A live Pocket ID. The tests use a stand-in.
- Tailscale itself. Signing in through something that behaves like its proxy was
  checked, and found the bug that `allowedActionOrigins` in
  `react-router.config.ts` now fixes: every form was refused.

## Worth doing after that

- Finished import jobs keep a second copy of every ROM in the `metadata_job`
  table, which about doubles the database. Drop the copy when a job completes
  (`app/lib/jobs.ts`), and keep it for failed jobs so they can be retried.

## Getting it running for development

`.env` and the database aren't in the repository. Any new database will do.

```sh
git clone -b feat/household-cloud https://github.com/KhalidAdan/rom-manager.git
cd rom-manager
npm install
printf 'DATABASE_URL="file:./prisma/dev.db"\nSESSION_SECRET="%s"\nTWITCH_CLIENT_ID=""\nTWITCH_SECRET=""\n' "$(openssl rand -base64 32)" > .env
npx prisma migrate deploy
npx prisma generate --sql
npm run dev
```

Games can't be looked up until the Twitch lines are filled in.

## Easy to trip over

- `npx prisma generate --sql` needs a migrated database, so run it after
  `migrate deploy`, and again after pulling a schema change.
- Offline play only works in a production build (`npm run build && npm start`)
  and on `https` or `localhost`.
- Set `APP_URL` before building for a server. It's built into the app.
- Read section 0 of the [testing bible](testing-bible.md) before writing tests.
- Games make noise. Test them in a headless browser started with `--mute-audio`.
