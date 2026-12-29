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

## The money plan, the first time

1. **Settings, Paid with:** add each lender, then mark each card debit or credit. A credit card needs its lender. Confirming a receipt on an unmarked card asks once.
2. **Settings, Budgets:** under "In the money plan", choose which budgets are groceries, leisure, pets and car charging, and the home charger.
3. **Budget:** start the month. The first one starts empty: add pay, bills and automatic savings, choose the advance card, and type each opening balance. Later months copy the last one.
4. **A chat** sees the money plan only if the person who connected it turns on Full budget access in Settings, Agent. It can preview a change but never make one.

## Reading receipt photos

A second container, `household-planner-ocr`, reads the text in receipt photos on your own server. No photo leaves it, and nothing has to be paid for or signed up to. It needs no graphics card. A receipt takes about a minute on a recent desktop processor.

It starts with `docker compose up -d`. The first start downloads its model, about 1.4 GB, and checks it. Until then, Receipts in the app says that the reader isn’t running. Photos added before that wait for it.

- **Is it ready?** `docker logs household-planner-ocr` shows "listening on", and the message on the Receipts page is gone.
- **Memory:** up to about 4 GB while it reads, and little after five quiet minutes. It can never use more than 6 GB.
- **Turn it off:** put an empty `READER_URL=` in `.env`, run `docker compose up -d`, then `docker compose stop household-planner-ocr`. Receipts can still be typed in.

Did you install the app before it could read photos? Put the new `docker-compose.yml` in place of yours, keep your `.env`, then run `docker compose pull` and `docker compose up -d`.

## Backups

Everything is in the `DATA_FOLDER` folder. The reader's model is not, because it can be downloaded again. Let your server's own backup copy it, with the container stopped while it copies. Anyone who has the copy can read your records.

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

## License

Household Planner is licensed under the [GNU Affero General Public License, version 3 only](LICENSE).

The published Docker image includes the license and records the source repository and exact commit in its OCI labels.

If you modify the app and let people use it over a network, offer those users the corresponding source for the version they're using. Pull requests with improvements are welcome.
