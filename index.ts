/*
    Copyright (C) 2022 Alexander Emanuelsson (alexemanuelol)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.

    https://github.com/alexemanuelol/rustplusplus

*/

const Discord = require('discord.js');
const Fs = require('fs');
const Path = require('path');

const DiscordBot = require('./src/structures/DiscordBot');

createMissingDirectories();

const client = new DiscordBot({
    intents: [
        Discord.GatewayIntentBits.Guilds,
        Discord.GatewayIntentBits.GuildMessages,
        Discord.GatewayIntentBits.MessageContent,
        Discord.GatewayIntentBits.GuildMembers,
        Discord.GatewayIntentBits.GuildVoiceStates],
    retryLimit: 2,
    restRequestTimeout: 60000,
    disableEveryone: false
});

/* MF CLNX: сначала восстанавливаем состояние из БД (если задан DATABASE_URL),
   и только потом входим в Discord и подключаемся к Rust+ - иначе после деплоя бот стартовал бы "с нуля". */
(async () => {
    try {
        await require('./src/persistence/Persistence').init((msg: string) => console.log(msg));
    }
    catch (error) {
        console.log(`MF CLNX persistence failed to init: ${error}`);
    }

    /* Graceful shutdown: отключаемся от Rust+ и Discord до финальной записи состояния */
    require('./src/util/shutdown.js').register('rust+ and discord disconnect', async () => {
        for (const guildId of Object.keys(client.rustplusInstances || {})) {
            try { client.rustplusInstances[guildId].disconnect(); }
            catch (e) { /* уже отключён */ }
        }
        try { await client.destroy(); }
        catch (e) { /* уже закрыт */ }
    }, 50);

    client.build();

    /* MF CLNX Panel Bridge - веб-панель, синхронизированная с Discord и Rust+ */
    try {
        await require('./src/panel/PanelBridge').start(client);
    }
    catch (error) {
        console.log(`MF CLNX Panel Bridge failed to start: ${error}`);
    }
})();

function createMissingDirectories() {
    if (!Fs.existsSync(Path.join(__dirname, 'logs'))) {
        Fs.mkdirSync(Path.join(__dirname, 'logs'));
    }

    if (!Fs.existsSync(Path.join(__dirname, 'instances'))) {
        Fs.mkdirSync(Path.join(__dirname, 'instances'));
    }

    if (!Fs.existsSync(Path.join(__dirname, 'credentials'))) {
        Fs.mkdirSync(Path.join(__dirname, 'credentials'));
    }

    if (!Fs.existsSync(Path.join(__dirname, 'maps'))) {
        Fs.mkdirSync(Path.join(__dirname, 'maps'));
    }

    if (!Fs.existsSync(Path.join(__dirname, 'data'))) {
        Fs.mkdirSync(Path.join(__dirname, 'data'));
    }
}

process.on('unhandledRejection', error => {
    client.log(client.intlGet(null, 'errorCap'), client.intlGet(null, 'unhandledRejection', {
        error: error
    }), 'error');
    console.log(error);
});

exports.client = client;
