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

const BattlemetricsHandler = require('../handlers/battlemetricsHandler.js');
const Branding = require('../util/branding.js');
const Config = require('../../config');

module.exports = {
    name: 'ready',
    once: true,
    async execute(client) {
        for (const guild of client.guilds.cache) {
            require('../util/CreateInstanceFile')(client, guild[1]);
            require('../util/CreateCredentialsFile')(client, guild[1]);
            client.fcmListenersLite[guild[0]] = new Object();
        }

        client.loadGuildsIntl();
        client.log(client.intlGet(null, 'infoCap'), client.intlGet(null, 'loggedInAs', {
            name: client.user.tag
        }));

        /* The bot never changes its own username, avatar or server nickname.
           Name, username and avatar are managed manually in the Discord Developer
           Portal, the nickname is managed in the server settings. */

        client.user.setPresence({
            activities: [{
                name: 'Custom Status',
                type: Discord.ActivityType.Custom,
                state: `${Branding.botName} | /help`
            }],
            status: 'online'
        });

        client.uptimeBot = new Date();

        for (let guildArray of client.guilds.cache) {
            const guild = guildArray[1];

            await client.syncCredentialsWithUsers(guild);
            await client.setupGuild(guild);
        }

        if (Config.battlemetrics.token !== '') {
            await client.updateBattlemetricsInstances();
            BattlemetricsHandler.handler(client, true);
            client.battlemetricsIntervalId = setInterval(BattlemetricsHandler.handler, 60000, client, false);
        }

        client.createRustplusInstancesFromConfig();
    },
};