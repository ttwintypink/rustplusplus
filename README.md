# MF CLNX — Rust+ Discord Bot

Custom build of [rustplusplus](https://github.com/alexemanuelol/rustplusplus) for the **MF** clan.

* **Clan:** MF
* **Bot:** MF CLNX
* **Developer / owner:** [x3aswa](https://github.com/x3aswa)
* **In-game tag:** `[MF CLNX]`
* **Repository:** [ttwintypink/rustplusplus](https://github.com/ttwintypink/rustplusplus)

The bot does not change its own Discord name, username, avatar or server nickname — these are configured manually in the Discord Developer Portal and server settings.

---

<p align="center">
<img src="./mf_clnx_logo.png" width="500">
</p>

<h1 align="center"><em><b>MF CLNX</b> ~ Rust+ Discord Bot for the MF clan</em></h1>

A NodeJS Discord Bot that uses the [rustplus.js](https://github.com/liamcottle/rustplus.js) library to utilize the power of the [Rust+ Companion App](https://rust.facepunch.com/companion) with additional Quality-of-Life features.


## **How-to Setup Video**

[![Image of setup video](https://www.youtube.com/s/desktop/4a88d8c6/img/favicon_144x144.png)](https://youtu.be/GX03brJiMZg)

## **Features**

* Receive notifications for [In-Game Events](docs/discord_text_channels.md#events-channel) (Patrol Helicopter, Cargo Ship, Chinook 47, Oil Rigs triggered).
* Control [Smart Switches](docs/smart_devices.md#smart-switches) or Groups of Smart Switches via Discord or In-Game Team Chat.
* Setup [Smart Alarms](docs/smart_devices.md#smart-alarms) to notify in Discord or In-Game Team Chat whenever they are triggered.
* Use [Storage Monitors](docs/smart_devices.md#storage-monitors) to keep track of Tool Cupboard Upkeep or Large Wooden Box/Vending Machine content.
* Head over to the [Information Text Channel](docs/images/information_channel.png) to see all sorts of information about the server, ongoing events and team member status.
* Communicate with teammates from [Discord to In-Game](docs/discord_text_channels.md#teamchat-channel) and vice versa.
* Keep track of other teams on the server with the [Battlemetrics Player Tracker](docs/discord_text_channels.md#trackers-channel).
* Alot of [QoL Commands](docs/commands.md) that can be used In-Game or from Discord.
* View the [Full list of features](docs/full_list_features.md).


## **Documentation**

> Documentation can be found [here](https://github.com/ttwintypink/rustplusplus/blob/master/docs/documentation.md). The documentation explains the features as well as `how to setup the bot`, so make sure to take a look at it 😉

## **Credentials**

> You can get your credentials by running the `rustplusplus credential application`. Download it [here](https://github.com/alexemanuelol/rustplusplus-credential-application/releases/download/v1.4.0/rustplusplus-1.4.0-win-x64.exe)


## **How to run the bot**

> To run the bot, simply open the terminal of your choice and run the following from repository root:

    $ npm start run


## **MF CLNX Web Panel**

The bot ships with a built-in **web panel** (no extra hosting). While the bot runs, open `http://<bot-ip>:3010`.

* **Login screen**: password `MF-CLNX` by default, change it with `PANEL_PASSWORD`. The password is checked only on the server; after a correct login the browser gets an httpOnly signed cookie for 30 days (renewed while you use the site). Sessions are stored in PostgreSQL and survive redeploys. Changing `PANEL_PASSWORD` logs everybody out. Failed attempts are rate-limited per IP. Everything except `/login` and `/healthz` is closed.
* **Server** (`/`): players / queue, wipe age, in-game time, map size and seed, active map events (cargo, patrol heli, Chinook, oil rig crates, vendor), clan timers, sound + browser notifications for raids and alarms.
* **Team** (`/team`): online / dead / offline, leader, grid square.
* **Devices** (`/devices`): smart switches and switch groups (toggle from the site), smart alarms, storage monitors (TC upkeep countdown, decaying warning).
* **Events and chat** (`/events`): one live feed for map events, alarms, switches and the team chat. A message sent from the site goes to the game *and* to the Discord `teamchat` channel.
* **Instant sync**: Rust+ events, Discord buttons and site actions go through one event bus (`src/bus/EventBus.js`); the site receives a snapshot on connect and then changes over WebSocket (no polling), usually within ~100 ms. Site actions use exactly the same logic as the Discord buttons and update the Discord messages.
* **Raid calculator** (`/raid`): walls / foundations / ceilings of every tier, doors, windows, gates, turrets; several targets with counts; for every explosive the amount, sulfur, gun powder, metal fragments, tech trash and craft time; the cheapest combination by sulfur is highlighted; "Copy for Discord"; the state lives in the URL (share the link) and in localStorage.
* **Craft calculator** (`/craft`): *I want to make* (full resource tree with workbench and batch sizes, ordered crafting steps with time) and *What I have* (max of every raid item from your stock, the bottleneck, a step-by-step plan and how many walls/doors you can break).

All game data is in one file, `src/staticFiles/tools/data/rust-data.json` (version + date), generated from the bundled RustLabs tables:

    $ npm run build:tools

Formula tests: `npm run test:unit`.

### Surviving redeploys (PostgreSQL)

Set `DATABASE_URL` and PostgreSQL becomes the primary storage for the whole state (servers, channels, settings, smart devices, FCM credentials / pairing, panel sessions, timers):

* on start the schema is migrated (`mf_schema_version`) and the state is **restored before logging in to Discord and connecting to Rust+**;
* every change is saved (1.5 s debounce) plus a safety scan every 30 s;
* on `SIGTERM`/`SIGINT` the bot disconnects, writes the last changes and closes the pool;
* while the restore has not succeeded nothing is written, so an empty fresh state can never overwrite the saved one.

Without `DATABASE_URL` the bot works with files (mount `instances/`, `credentials/`, `data/` as volumes) and prints a warning.

`GET /healthz` returns the status of Discord, Rust+ and the database (200 / 503); the Docker image has a `HEALTHCHECK` on it.

### Environment variables

See `.env.example`.

| Variable | Default | Description |
|---|---|---|
| `RPP_DISCORD_CLIENT_ID`, `RPP_DISCORD_TOKEN` | | Discord application (required) |
| `PANEL_PORT` / `PANEL_HOST` | `3010` / `0.0.0.0` | Panel address |
| `PANEL_PASSWORD` | `MF-CLNX` | Website password (old name `PANEL_TOKEN` also works) |
| `PANEL_SESSION_SECRET` | generated | Cookie signing secret (generated and stored in `data/` + DB if unset) |
| `PANEL_COOKIE_SECURE` | `auto` | `auto` = Secure when the request is HTTPS; `true` / `false` to force |
| `PANEL_TRUST_PROXY` | `false` | `true` behind a reverse proxy (uses `X-Forwarded-For` / `X-Forwarded-Proto`) |
| `DATABASE_URL` | | `postgres://user:password@host:5432/db` |
| `DATABASE_SSL` | auto | `true` for hosted databases that require TLS |
| `PERSIST_DEBOUNCE_MS` / `PERSIST_INTERVAL_MS` | `1500` / `30000` | Save delay / safety scan |


## **How to update the repository**

> Depending on your OS / choice of terminal you can run:

    $ update.bat

or

    $ ./update.sh


## **Running via docker**

    $ docker run --rm -it -p 3010:3010 -v ${pwd}/credentials:/app/credentials -v ${pwd}/instances:/app/instances -v ${pwd}/logs:/app/logs -e RPP_DISCORD_CLIENT_ID=111....1111 -e RPP_DISCORD_TOKEN=token -e PANEL_PASSWORD=MF-CLNX --name rpp ghcr.io/ttwintypink/rustplusplus

or

    $ docker-compose up -d --build

`docker-compose.yml` builds this repository (not the upstream image) and publishes the web panel on port `3010`. Put RPP_DISCORD_CLIENT_ID, RPP_DISCORD_TOKEN, PANEL_PASSWORD and DATABASE_URL into `.env` (template: `.env.example`). When using plain `docker run`, add `-p 3010:3010 -e PANEL_PASSWORD=...` to reach the panel.

## **Thanks to**

**liamcottle**@GitHub - for the [rustplus.js](https://github.com/liamcottle/rustplus.js) library.
<br>
**.Vegas.#4844**@Discord - for the awesome icons!
