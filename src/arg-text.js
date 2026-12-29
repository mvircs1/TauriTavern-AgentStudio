// Listas escritas como texto curto nos argumentos das ferramentas: "Força 14, Destreza 12".
//
// Listas de objetos dentro de listas são onde os modelos mais erram chaves e aspas, e um JSON
// quebrado derruba a run inteira (o provedor recusa a chamada antes de ela chegar aqui). Por isso os
// schemas pedem texto. As listas de objetos continuam aceitas: tudo que não é texto passa direto.

import { parsePowerNumber } from './power-number.js';
import { foldText } from './util.js';

const NOTHING = new Set(['', 'none', 'nenhum', 'nenhuma', 'null', 'n/a', '-', '[]', '{}']);

/** Texto (ou lista de textos) → parse(texto). JSON em texto vira JSON; o resto fica como veio. */
function readText(value, example, parse) {
    let text = value;
    if (Array.isArray(text) && text.length && text.every(item => typeof item === 'string')) text = text.join('; ');
    if (typeof text !== 'string') return value;
    text = text.trim();
    if (NOTHING.has(foldText(text))) return undefined;
    if (/^[[{]/.test(text)) {
        let parsed;
        try { parsed = JSON.parse(text); } catch { throw new Error(`Could not read "${text.slice(0, 80)}". Write it as plain text: ${example}.`); }
        return readText(parsed, example, parse);
    }
    return parse(text);
}

const clean = items => items.map(item => item.trim().replace(/^[-•*]\s+/, '')).filter(Boolean);
/** Separa por ";", quebra de linha ou vírgula (menos a decimal: "4,5"). */
const splitValues = text => clean(text.split(/[;\n]+|,(?!\d)/));
/** Separa "Nome: texto" sem quebrar nas vírgulas do próprio texto. */
const splitPairs = text => clean(/[:;\n(]|\s[—–-]\s/.test(text) ? text.split(/[;\n]+|,(?=[^,;:()]+:)/) : text.split(','));

function unreadable(item, example) {
    return new Error(`Could not read "${item}". Write it like ${example}.`);
}

/** "Força 14, Destreza: 12" → [{ name, [key]: número }] */
export function readNumbers(value, key, example) {
    return readText(value, example, text => splitValues(text).map(item => {
        // "Força 14 (+2)" é como as ferramentas mostram o valor: o parêntese é só o modificador.
        const match = /^(.+?)\s*[:=]?\s*([+-]?\s*\d+)$/.exec(item.replace(/\s*\([^)]*\)$/, ''));
        if (!match) throw unreadable(item, example);
        return { name: match[1], [key]: Number(match[2].replace(/\s/g, '')) };
    }));
}

/** "Vida 30, Mana 5/20" → [{ name, max }, { name, current, max }] */
export function readResources(value, example) {
    return readText(value, example, text => splitValues(text).map(item => {
        const match = /^(.+?)\s*[:=]?\s*(?:(\d+)\s*\/\s*)?(\d+)$/.exec(item);
        if (!match) throw unreadable(item, example);
        return { name: match[1], max: Number(match[3]), ...(match[2] ? { current: Number(match[2]) } : {}) };
    }));
}

/**
 * "Luta: Veterano +1, Percepção: +2" → [{ name, training, bonus }]. Sem os dois-pontos ("Luta
 * Veterano") só o sistema sabe onde acaba a perícia: vai com `loose` e ele separa.
 */
export function readSkills(value, example) {
    return readText(value, example, text => splitValues(text).map(item => {
        const [, head, tail] = /^([^:=]+)(?:[:=]\s*(.*))?$/.exec(item) ?? [];
        if (!head) throw unreadable(item, example);
        const [, words, number] = /^(.*?)\s*([+-]?\s*\d+)?$/.exec((tail ?? head).trim());
        const change = tail === undefined ? { name: words, loose: true } : { name: head.trim(), ...(words ? { training: words } : {}) };
        if (number) change.bonus = Number(number.replace(/\s/g, ''));
        return change;
    }));
}

/**
 * "9000", "9 mil" ou "Ninjutsu 4, Taijutsu 3,5" → [{ name, value }]. "+500", "-10%" e "Ninjutsu +1" mudam o
 * valor atual e seguem como texto. O que não der para ler vai como veio.
 */
export function readPower(value) {
    return readText(value, '"9000" or "Ninjutsu 4, Taijutsu 3.5"', text => {
        const whole = parsePowerNumber(text);
        if (whole !== null) return [{ value: whole }];
        return splitValues(text).map(item => {
            const change = /^(.*?)\s*[:=]?\s*((?:[+-]|[x×](?=\s*\d))\s*\d[\d.,]*\s*(?:%|[a-zà-ú]*))$/i.exec(item);
            if (change) return { ...(change[1] ? { name: change[1] } : {}), value: change[2] };
            const match = /^(.+?)\s*[:=]?\s*(\d[\d.,]*\s*[a-zà-ú]*)$/i.exec(item);
            const number = parsePowerNumber(match ? match[2] : item);
            return match && number !== null ? { name: match[1], value: number } : { value: number ?? item };
        });
    });
}

/** "Mira: taverneira; Bento: guarda" (ou "Mira (taverneira)", "Mira — taverneira") → [{ name, [key]: texto }] */
export function readPairs(value, key, example) {
    return readText(value, example, text => splitPairs(text).map(item => {
        const [, name, detail] = /^([^:]+?)\s*:\s*(.+)$/.exec(item)
            ?? /^(.+?)\s+[—–-]\s+(.+)$/.exec(item)
            ?? /^(.+?)\s*\(([^()]+)\)$/.exec(item)
            ?? [null, item.replace(/\s*:$/, ''), ''];
        return { name, [key]: detail };
    }));
}

const LINK_MARKS = [
    ['locked', true, /\s*\((?:locked|trancad[oa]|bloquead[oa])\)/i],
    ['hidden', true, /\s*\((?:hidden|secret|ocult[oa]|secret[oa]|escondid[oa])\)/i],
    ['two_way', false, /\s*\((?:one[ -]way|m[ãa]o [úu]nica|s[óo] ida)\)/i],
];

/** "Rua do Mercado: porta da frente; Porão: alçapão (locked)" → [{ place, description, locked }] */
export function readConnections(value, example) {
    return readText(value, example, text => {
        const marks = [];
        // Tira as marcas antes, para "Porão (locked)" não virar um lugar com a descrição "locked".
        const items = text.split(/[;\n]+/).flatMap(part => splitPairs(part)).map(item => {
            const found = {};
            let rest = item;
            for (const [field, on, pattern] of LINK_MARKS) {
                if (!pattern.test(rest)) continue;
                found[field] = on;
                rest = rest.replace(pattern, '');
            }
            marks.push(found);
            return rest.trim();
        });
        return items.map((item, index) => {
            const [pair] = readPairs(item, 'description', example) ?? [];
            if (!pair) throw unreadable(item, example);
            return { place: pair.name, ...(pair.description ? { description: pair.description } : {}), ...marks[index] };
        });
    });
}

/** "Aetheria #3, #7; Outro #1" → [{ book, uid }] */
export function readLoreRefs(value, example = '"Lorebook name #3"') {
    return readText(value, example, text => {
        const refs = [];
        let pending = '';
        for (const part of clean(text.split(/[;,\n]/))) {
            const item = pending ? `${pending}, ${part}` : part;
            const match = /^(.*?)\s*(?:#|:|\buid\b|\s)\s*#?(\d+)$/i.exec(item);
            const book = match?.[1].replace(/[\s:#]+$/, '') || refs.at(-1)?.book;
            if (match && book) {
                refs.push({ book, uid: Number(match[2]) });
                pending = '';
            } else pending = item; // o nome do lorebook pode ter vírgula
        }
        if (pending) throw unreadable(pending, example);
        return refs;
    });
}

/** "Lobo: 12" ou "Lobo (iniciativa 12)" → { name, initiative }. "Goblin 1" continua sendo um nome. */
export function readParticipant(value) {
    if (typeof value !== 'string') return value;
    const match = /^(.+?)\s*(?:[:=]|\(\s*(?:ini\w*)?\s*:?)\s*(\d+)\s*\)?$/i.exec(value.trim());
    return match ? { name: match[1], initiative: Number(match[2]) } : value;
}
