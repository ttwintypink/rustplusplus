/*
    MF CLNX - единая шина событий бота.

    Все источники (Rust+, Discord, веб-панель) публикуют сюда, все потребители
    (веб-панель через WebSocket, Discord-сообщения, логика бота) подписываются.
    Синхронный EventEmitter: доставка мгновенная, ошибка подписчика не ломает источник.

    Топики:
      state:changed   { guildId, reason }         - изменилось состояние (устройства, команда, сервер)
      game:event      { guildId, serverId, kind, text }   - событие карты (cargo, heli, chinook, crates...)
      team:message    { guildId, serverId, name, message, steamId }  - сообщение тимчата игры
      discord:chat    { guildId, serverId, username, text }          - сообщение из Discord teamchat в игру
      alarm:fcm       { guildId, serverId, title, message }          - алярм через FCM (без пары)
      switch:changed  { guildId, serverId, entityId, active, source, actor } - переключатель изменён
*/

const EventEmitter = require('events');

class EventBus extends EventEmitter {
    publish(topic, payload) {
        const listeners = this.listeners(topic);
        for (const listener of listeners) {
            try {
                listener(payload || {});
            }
            catch (e) {
                console.log(`[event-bus] listener for "${topic}" failed: ${e && e.stack ? e.stack : e}`);
            }
        }
        return listeners.length > 0;
    }

    subscribe(topic, listener) {
        this.on(topic, listener);
        return () => this.off(topic, listener);
    }
}

const bus = new EventBus();
bus.setMaxListeners(50);

module.exports = bus;
