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

The bot ships with a built-in **web panel** — no extra hosting needed. While the bot is running, open:

    $ http://<bot-ip>:3010

What you get (live sync **Web Panel + Discord + Rust+**):

* Real-time server status: players, queue, map size and seed, wipe time, connection state.
* Live event feed: Cargo Ship, Patrol Helicopter, Chinook 47, oil rig crates, traveling vendor, explosions, smart alarm triggers.
* Team list: online / offline / alive, team leader.
* Smart devices: toggle switches right from the panel, storage monitor expiry.
* Chat: the in-game team chat, the Discord `teamchat` channel and the panel are one chat. Messages sent from the panel are posted in-game (the `[MF CLNX]` tag is added automatically) **and** mirrored into Discord.
* **Instant sync**: every change (a switch toggled in Discord, in-game or in the panel, an alarm, a team change, a game event) is pushed to the panel within ~50 ms. A 3 second background poll only acts as a safety net.
* **Password gate**: the site asks for a password (default `MF-CLNX`, change it with `PANEL_PASSWORD`). After the first successful login the device is remembered (a long-lived session token is stored, never the password itself). Failed attempts are rate-limited.
* **New design** with server card (players, wipe age, map), smart devices, team, event feed, chat, sound / browser notifications for alarms and raids. The previous compiled UI is still available at `/classic`.
* **Shared clan timers**: any player starts a timer (raid, cargo, upkeep...), everybody sees it, it fires in the panel *and* in the in-game team chat, and survives bot restarts.
* **Calculators** (`/tools/`, also linked from the panel):
  * *Raid calculator*: what to use, how much, total sulfur, time, with a safety reserve, plus "do I have enough" against your stock.
  * *Craft calculator*: raw materials, intermediate crafts, workbench level, time.
  * *Stock*: type what you have (`сера 5000, порох 2000, уголь 8к`), see how many rockets / C4 / satchels / ammo you can make, what is missing and a step-by-step crafting order.
  * Results can be copied, shared as a link or sent to the in-game team chat.

The calculator data is generated from the bundled RustLabs tables. After updating `src/staticFiles` run:

    $ npm run build:tools

### Surviving redeploys (database)

The bot keeps its state (servers, smart devices, settings, FCM credentials, panel sessions and timers) in JSON files. Hosts with an ephemeral disk wipe them on every deploy. Set `DATABASE_URL` (any PostgreSQL) and the bot mirrors those files into the database: on start it **restores them before logging in to Discord**, afterwards it saves changes every few seconds and on shutdown (SIGTERM). Without `DATABASE_URL` nothing changes (files/volumes as before).

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | `postgres://user:password@host:5432/db` |
| `DATABASE_SSL` | `true` for hosted databases that require TLS (auto when the URL has `sslmode=require`) |
| `PERSIST_INTERVAL_MS` | how often changes are saved, default `5000` |
| `PANEL_PASSWORD` | website password, default `MF-CLNX` |
| `PANEL_TRUST_PROXY` | `true` when behind a reverse proxy (uses `X-Forwarded-For` for the login rate limit) |

Safety: while the restore has not succeeded, nothing is written to the database, so an empty fresh state can never overwrite the saved one.

### Panel environment variables

| Variable | Default | Description |
|---|---|---|
| `PANEL_PORT` | `3010` | Port the panel listens on |
| `PANEL_HOST` | `0.0.0.0` | Bind address |
| `PANEL_PASSWORD` | `MF-CLNX` | Website password (the old name `PANEL_TOKEN` still works). **Change it** when the panel is reachable from the internet. The site asks for it once and remembers the device |

Example:

    $ PANEL_PASSWORD=my-secret PANEL_PORT=3010 npm start


## **How to update the repository**

> Depending on your OS / choice of terminal you can run:

    $ update.bat

or

    $ ./update.sh


## **Running via docker**

    $ docker run --rm -it -p 3010:3010 -v ${pwd}/credentials:/app/credentials -v ${pwd}/instances:/app/instances -v ${pwd}/logs:/app/logs -e RPP_DISCORD_CLIENT_ID=111....1111 -e RPP_DISCORD_TOKEN=token -e PANEL_PASSWORD=MF-CLNX --name rpp ghcr.io/ttwintypink/rustplusplus

or

    $ docker-compose up -d --build

`docker-compose.yml` builds this repository (not the upstream image) and publishes the web panel on port `3010`. Make sure you use the correct values for DISCORD_CLIENT_ID, DISCORD_TOKEN and PANEL_PASSWORD in the docker command/docker-compose.yml. When using plain `docker run`, add `-p 3010:3010 -e PANEL_PASSWORD=...` to reach the panel.

## **Thanks to**

**liamcottle**@GitHub - for the [rustplus.js](https://github.com/liamcottle/rustplus.js) library.
<br>
**.Vegas.#4844**@Discord - for the awesome icons!
