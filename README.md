# Household planner

A self-hosted app for two people to plan dinners, shop, keep a pantry and track receipts. `household-planner` is a working name.

How it works inside: [docs/design.md](docs/design.md)

## Try it

```sh
nix develop          # or run `direnv allow` once
pnpm install && pnpm demo
```

It builds the app, makes a made-up household and prints a link for each person. Open one, then make a passkey. Press Ctrl+C to stop. Each `pnpm demo` starts again with a new household in `data/demo`.

Use a computer for this. Phones need an https address, so they come after the app is on your server.

## Put it on your server

It needs Docker and two files from here in one folder: `docker-compose.yml`, and `.env.example` saved as `.env`. The image is for Intel and AMD processors.

```sh
docker compose up -d
docker compose exec household-planner planner install --name "Our house" --time-zone America/Toronto
```

The last command prints the link for the first person. That person invites the other one in Settings, Household.

- Choose `APP_URL` first. Passkeys stop working if it changes.
- While the image is private, sign in first with `docker login ghcr.io`: your GitHub name, and a classic token that has only `read:packages`.
- The app opens no port on the server. It joins the Docker network `cloud`, where cloudflared has to be too. Point the tunnel to `http://household-planner:3000` and set `CLIENT_IP_HEADER=cf-connecting-ip`.
- Keep the data on a local disk, not a network share. SQLite needs that.

To update, run `docker compose pull` and then `docker compose up -d`. Every change on `main` makes a new image once its tests pass.

## Backups

Everything is in the `DATA_FOLDER` folder. Let your server's own backup copy it, with the container stopped while it copies. Anyone who has the copy can read your records.

After you put an older copy back, run this once before you start the app. Otherwise the phones refuse data that is older than what they have.

```sh
docker compose run --rm household-planner planner restore /data/planner.db
```

## Move in from Notion

1. Everyone joins the app first.
2. In Notion, export the planner as "Markdown & CSV" with "Include subpages" on, and unzip it outside this repo.
3. Do a trial run. It saves nothing and lists what needs a look.

```sh
docker compose run --rm -v "/path/to/export:/notion:ro" household-planner planner import /notion --dry-run
```

4. If it looks right, stop the app and run the same command without `--dry-run`.

It only imports into a household with no records. It makes a copy first and prints how to go back to it.

## Other commands

| Command | What it does |
| --- | --- |
| `planner phone-code --email you@example.com` | A code for a new phone, when nobody can sign in |
| `planner backup` | A checked copy in `backups` in the data folder, also while the app runs |

On the server, put `docker compose exec household-planner` in front. In this folder, use `pnpm planner …`.

## Work on it

| Command | What it does |
| --- | --- |
| `pnpm dev` | The app with live reload |
| `pnpm types` | Type check |
| `pnpm test` | Rules, services, backup and import |
| `pnpm build && pnpm test:browser` | The real app in Chromium, with two phones and no signal |
