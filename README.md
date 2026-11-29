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
* **Calculators** (`/tools/`, also linked from the panel): a *raid calculator* (what to use, how much, total sulfur, time, with a safety reserve) and a *craft calculator* (raw materials, intermediate crafts, workbench level, time). Results can be copied, shared as a link or sent to the in-game team chat.

The calculator data is generated from the bundled RustLabs tables. After updating `src/staticFiles` run:

    $ npm run build:tools

### Panel environment variables

| Variable | Default | Description |
|---|---|---|
| `PANEL_PORT` | `3010` | Port the panel listens on |
| `PANEL_HOST` | `0.0.0.0` | Bind address |
| `PANEL_TOKEN` | *(empty)* | Access token. **Strongly recommended** when the panel is reachable from the internet. If set, the panel will ask for the token on first open |

Example:

    $ PANEL_TOKEN=my-secret PANEL_PORT=3010 npm start


## **How to update the repository**

> Depending on your OS / choice of terminal you can run:

    $ update.bat

or

    $ ./update.sh


## **Running via docker**

    $ docker run --rm -it -p 3010:3010 -v ${pwd}/credentials:/app/credentials -v ${pwd}/instances:/app/instances -v ${pwd}/logs:/app/logs -e RPP_DISCORD_CLIENT_ID=111....1111 -e RPP_DISCORD_TOKEN=token -e PANEL_TOKEN=change-me --name rpp ghcr.io/ttwintypink/rustplusplus

or

    $ docker-compose up -d --build

`docker-compose.yml` builds this repository (not the upstream image) and publishes the web panel on port `3010`. Make sure you use the correct values for DISCORD_CLIENT_ID, DISCORD_TOKEN and PANEL_TOKEN in the docker command/docker-compose.yml. When using plain `docker run`, add `-p 3010:3010 -e PANEL_TOKEN=...` to reach the panel.

## **Thanks to**

**liamcottle**@GitHub - for the [rustplus.js](https://github.com/liamcottle/rustplus.js) library.
<br>
**.Vegas.#4844**@Discord - for the awesome icons!
