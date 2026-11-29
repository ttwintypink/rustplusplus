/*
    Copyright (C) 2026 MF CLNX (x3aswa)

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

    https://github.com/ttwintypink/rustplusplus
*/

/*
    Central branding of the MF CLNX clan bot.
    Change these values to rebrand the bot without touching the rest of the code.
*/
module.exports = {
    clanName: 'MF',
    botName: 'MF CLNX',
    tag: '[MF CLNX]',
    developer: 'x3aswa',
    developerUrl: 'https://github.com/x3aswa',
    repository: 'https://github.com/ttwintypink/rustplusplus',
    documentation: 'https://github.com/ttwintypink/rustplusplus/blob/master/docs/documentation.md',
    credentials: 'https://github.com/alexemanuelol/rustplusplus-Credential-Application/releases/v1.4.0',
    embedFooter: 'MF CLNX • Developer: x3aswa',

    getInGamePrefix(trademark) {
        return (trademark === 'NOT SHOWING') ? '' : `${trademark} `;
    },

    getFooter(options) {
        if (options && options.text) {
            const text = `${options.text} • ${module.exports.botName}`;
            return options.iconURL ? { text: text, iconURL: options.iconURL } : { text: text };
        }
        return { text: module.exports.embedFooter };
    }
};
