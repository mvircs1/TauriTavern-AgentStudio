// Rolagens do jogador que vão para o chat: o resultado entra na caixa de mensagem (para a IA ver e usar)
// e os comandos /teste e /dado rolam sem abrir o painel.

import { getSettings } from './settings-store.js';
import { errorMessage, foldText, LOG_PREFIX } from './util.js';

/** Coloca o texto no fim da caixa de mensagem do SillyTavern/TauriTavern. Devolve se conseguiu. */
export function insertIntoInput(text) {
    const box = document.getElementById('send_textarea');
    if (!box) return false;
    const current = box.value.trimEnd();
    box.value = current ? `${current}\n${text}` : text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

/** "[🎲 Furtividade de Aria: 1d20: 14 + 2 (Destreza) = 16 vs CD 15 → SUCESSO (margem +1)]" */
export function rollLine(result) {
    return `[🎲 ${result.summary}]`;
}

/** Depois de uma rolagem feita pelo jogador: põe na caixa de mensagem, se a opção estiver ligada. */
export function sharePlayerRoll(result) {
    if (getSettings().rollToChat === false) return false;
    return insertIntoInput(rollLine(result));
}

/** "/teste Furtividade 15", "/teste Atletismo vantagem". A ficha pode vir antes: veja splitSheet. */
export function parseCheckArgs(text) {
    const parts = String(text ?? '').trim().split(/\s+/).filter(Boolean);
    let dc;
    if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) dc = Number(parts.pop());
    let mode = 'normal';
    const last = (parts[parts.length - 1] ?? '').toLowerCase();
    if (['vantagem', 'advantage', 'adv'].includes(last)) { mode = 'advantage'; parts.pop(); }
    else if (['desvantagem', 'disadvantage', 'dis'].includes(last)) { mode = 'disadvantage'; parts.pop(); }
    return { check: parts.join(' '), dc, mode };
}

/** "Lyra Percepção" → a ficha da Lyra e a perícia, se houver uma ficha com esse começo; senão, o jogador. */
export function splitSheet(text, sheetNames) {
    const wanted = foldText(text);
    const name = [...sheetNames].sort((a, b) => b.length - a.length).find(item => wanted.startsWith(`${foldText(item)} `));
    if (!name) return { sheet: '', check: text };
    return { sheet: name, check: text.trim().split(/\s+/).slice(name.trim().split(/\s+/).length).join(' ') };
}

export function registerRollCommands({ system, activity }) {
    const context = SillyTavern.getContext();
    if (!context.SlashCommandParser?.addCommandObject || !context.SlashCommand?.fromProps) return false;
    const run = async (label, task) => {
        try {
            const result = await task();
            activity.add({ tool: 'ui_roll', ok: true, summary: result.summary });
            const placed = insertIntoInput(rollLine(result));
            toastr.info(result.summary, label);
            return placed ? '' : rollLine(result);
        } catch (error) {
            console.warn(LOG_PREFIX, error);
            toastr.error(errorMessage(error), label);
            return '';
        }
    };
    try {
        context.SlashCommandParser.addCommandObject(context.SlashCommand.fromProps({
            name: 'teste',
            aliases: ['check', 'pericia'],
            helpString: 'Rola um teste da sua ficha (Agent Studio) e põe o resultado na caixa de mensagem. Ex.: /teste Furtividade 15, /teste Atletismo vantagem, /teste Lyra Percepção 12.',
            callback: async (named, unnamed) => {
                const { check, dc, mode } = parseCheckArgs(unnamed);
                if (!check) {
                    toastr.info('Use: /teste Perícia [CD], por exemplo /teste Furtividade 15.');
                    return '';
                }
                return run('Teste', async () => {
                    const { sheets } = await system.listSheets();
                    const target = splitSheet(check, sheets.map(sheet => sheet.name));
                    return system.roll(target.sheet, { check: target.check, dc, mode });
                });
            },
        }));
        context.SlashCommandParser.addCommandObject(context.SlashCommand.fromProps({
            name: 'dado',
            aliases: ['dados'],
            helpString: 'Rola uma expressão de dados (Agent Studio) e põe o resultado na caixa de mensagem. Ex.: /dado 2d6+3, /dado 1d8+FOR.',
            callback: async (named, unnamed) => {
                const expression = String(unnamed ?? '').trim();
                if (!expression) {
                    toastr.info('Use: /dado 2d6+3');
                    return '';
                }
                return run('Dados', () => system.rollDice({ expression }));
            },
        }));
        return true;
    } catch (error) {
        console.warn(LOG_PREFIX, 'Não consegui registrar /teste e /dado', error);
        return false;
    }
}
