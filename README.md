# OpenSolitaire

![OpenSolitaire: race your friends through the same deal](docs/banner.png)

Race your friends through the same game of Klondike solitaire. Create a game, share the link, everyone gets the identical deal, first to clear the board wins.

- Only winnable deals: the host's browser shuffles random deals and a built-in solver checks each one with the chosen settings until it finds one it can win.
- Settings: draw 1 or 3, and 1, 3 or unlimited passes through the deck.
- Live progress bars for every player, finish-time ranking, one-tap rematch.
- Auto-complete once every card is face up.
- Tap a card to send it to the best spot, or drag it. Works on phones and desktop.
- Cards drawn in code with big, readable indexes; no image downloads.

## Run it

Each version tag (`v1.0.0`, …) builds a multi-arch image (amd64 and arm64) and publishes it to `ghcr.io/timothyoesch/opensolitaire`. On your server you only need [docker-compose.yml](docker-compose.yml): set `SITE_URL` in it, then

```sh
docker compose up -d
```

`SITE_URL` is your public address. It is filled into the page when the container starts, so link previews (WhatsApp, iMessage, Slack…) can show the preview image; without it everything else still works.

The app runs on port 8090 and game data lives in `./pb_data`. Put it behind a reverse proxy with HTTPS (Caddy, Traefik, Coolify…).

**Right after the first start, create the PocketBase admin account**, or the first visitor to `/_/` can claim it:

```sh
docker compose exec opensolitaire /pb/pocketbase superuser upsert you@example.com 'a-long-password' --dir=/pb/pb_data
```

To update: `docker compose pull && docker compose up -d`.

### Release a new version

```sh
git tag v1.0.0 && git push origin v1.0.0
```

The [Release image](.github/workflows/release-image.yml) workflow tags the image `1.0.0`, `1.0` and `latest`.

### Build the image yourself

```sh
docker build -t ghcr.io/timothyoesch/opensolitaire:latest . && docker compose up -d
```

## Develop

```sh
# terminal 1: PocketBase (download the binary from pocketbase.io)
pocketbase serve --migrationsDir=pb/pb_migrations

# terminal 2: Nuxt
cd web && pnpm install
NUXT_PUBLIC_PB_URL=http://127.0.0.1:8090 pnpm dev

# solver sanity check: solves sample deals and replays each solution through the rules
cd web && pnpm solver-check
```

## How it fits together

- `web/`: Nuxt 4 single-page app. The game rules and solver are plain TypeScript in `web/app/lib/klondike/`.
- `pb/pb_migrations/`: the PocketBase schema (`games`, `players`). There are no accounts: game ids are unguessable, and anyone with the link can join.
- The Docker image builds the static app and serves it from PocketBase, so one container handles the app, the API and realtime.

## Credits

Fonts: [Sora](https://fonts.google.com/specimen/Sora) and [Inter](https://rsms.me/inter/) (SIL Open Font License), self-hosted via Fontsource.
