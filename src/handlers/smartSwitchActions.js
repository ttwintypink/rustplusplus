/*
    MF CLNX - общая логика переключения Smart Switch.

    Используется и кнопками Discord (buttonHandler), и веб-панелью, чтобы поведение было
    одинаковым: состояние в instance, запрос к серверу Rust+, откат при ошибке, обновление
    Discord-сообщения и групп, уведомление в игре, событие в шину.
*/

const Client = require('../../index.ts');
const DiscordMessages = require('../discordTools/discordMessages.js');
const EventBus = require('../bus/EventBus.js');
const SmartSwitchGroupHandler = require('./smartSwitchGroupHandler.js');

module.exports = {
    /**
     * @param {object} opts { source: 'discord' | 'panel', user: string, interaction?: Interaction }
     * @returns {Promise<{ok: boolean, error?: string}>}
     */
    setSwitch: async function (guildId, serverId, entityId, active, opts = {}) {
        const client = Client.client;
        const instance = client.getInstance(guildId);
        const rustplus = client.rustplusInstances[guildId];
        const server = instance ? instance.serverList[serverId] : undefined;
        entityId = `${entityId}`;

        if (!server || !server.switches.hasOwnProperty(entityId)) return { ok: false, error: 'not_found' };
        if (!rustplus || rustplus.serverId !== serverId || !rustplus.isOperational) {
            return { ok: false, error: 'not_connected' };
        }

        clearTimeout(rustplus.currentSwitchTimeouts[entityId]);
        delete rustplus.currentSwitchTimeouts[entityId];

        const prevActive = server.switches[entityId].active;
        server.switches[entityId].active = active;
        client.setInstance(guildId, instance);

        /* Эхо entityChanged от сервера для этого переключателя игнорируем */
        rustplus.interactionSwitches.push(entityId);

        const response = await rustplus.turnSmartSwitchAsync(entityId, active);
        let ok = await rustplus.isResponseValid(response);
        if (!ok) {
            if (server.switches[entityId].reachable) {
                await DiscordMessages.sendSmartSwitchNotFoundMessage(guildId, serverId, entityId);
            }
            server.switches[entityId].reachable = false;
            server.switches[entityId].active = prevActive;
            client.setInstance(guildId, instance);
            rustplus.interactionSwitches = rustplus.interactionSwitches.filter(e => e !== entityId);
        }
        else {
            server.switches[entityId].reachable = true;
            client.setInstance(guildId, instance);
        }

        const name = server.switches[entityId].name;
        if (ok && instance.generalSettings.smartSwitchNotifyInGameWhenChangedFromDiscord) {
            const status = active ? client.intlGet(guildId, 'onCap') : client.intlGet(guildId, 'offCap');
            const key = opts.source === 'panel' ?
                'userTurnedOnOffSmartSwitchFromPanel' : 'userTurnedOnOffSmartSwitchFromDiscord';
            await rustplus.sendInGameMessage(client.intlGet(guildId, key, {
                user: opts.user || '?', name: name, status: status
            }));
        }

        client.log(client.intlGet(null, 'infoCap'),
            `Smart Switch ${name} (${entityId}) -> ${active ? 'ON' : 'OFF'} from ${opts.source || 'discord'}` +
            `${opts.user ? ` by ${opts.user}` : ''}${ok ? '' : ' FAILED'}`);

        await DiscordMessages.sendSmartSwitchMessage(guildId, serverId, entityId, opts.interaction);
        SmartSwitchGroupHandler.updateSwitchGroupIfContainSwitch(client, guildId, serverId, entityId);

        if (ok) {
            EventBus.publish('switch:changed', {
                guildId, serverId, entityId, active, name, source: opts.source || 'discord', actor: opts.user || ''
            });
        }
        EventBus.publish('state:changed', { guildId: guildId, reason: `switch:${opts.source || 'discord'}` });
        return ok ? { ok: true } : { ok: false, error: 'not_reachable' };
    },

    /* Группа переключателей - та же последовательность, что у кнопок GroupTurnOn/Off в Discord */
    setGroup: async function (guildId, serverId, groupId, active, opts = {}) {
        const client = Client.client;
        const instance = client.getInstance(guildId);
        const rustplus = client.rustplusInstances[guildId];
        const server = instance ? instance.serverList[serverId] : undefined;
        groupId = `${groupId}`;

        if (!server || !server.switchGroups.hasOwnProperty(groupId)) return { ok: false, error: 'not_found' };
        if (!rustplus || rustplus.serverId !== serverId || !rustplus.isOperational) {
            return { ok: false, error: 'not_connected' };
        }

        if (instance.generalSettings.smartSwitchNotifyInGameWhenChangedFromDiscord) {
            const status = active ? client.intlGet(guildId, 'onCap') : client.intlGet(guildId, 'offCap');
            await rustplus.sendInGameMessage(client.intlGet(guildId,
                opts.source === 'panel' ? 'userTurnedOnOffSmartSwitchGroupFromPanel' :
                    'userTurnedOnOffSmartSwitchGroupFromDiscord',
                { user: opts.user || '?', name: server.switchGroups[groupId].name, status: status }));
        }
        await SmartSwitchGroupHandler.TurnOnOffGroup(client, rustplus, guildId, serverId, groupId, active);
        EventBus.publish('switch:changed', {
            guildId, serverId, groupId, active, name: server.switchGroups[groupId].name,
            source: opts.source || 'discord', actor: opts.user || ''
        });
        return { ok: true };
    }
};
