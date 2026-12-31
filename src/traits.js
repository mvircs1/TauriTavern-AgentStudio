// Características e tags de uma ficha. Característica é um nome com um ou mais valores ("Afinidades: Elétrico,
// Vento"): as do sistema aparecem em todas as fichas, e cada ficha pode ter as suas. Tag é uma palavra solta
// ("Konoha", "Genin"), para marcar, achar e agrupar.

import { foldText } from './util.js';

export const MAX_TRAITS = 40;
export const MAX_TAGS = 40;
const MAX_VALUES = 40;
const MAX_NAME = 60;
const MAX_VALUE = 200;

const NOTHING = new Set(['', 'none', 'nenhum', 'nenhuma', 'null', 'vazio', 'remove', 'remover', '-']);
export const fold = value => foldText(value).trim();
export const isNothing = value => NOTHING.has(fold(value));
export const clip = (value, max) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);

function unique(list) {
    const seen = new Set();
    return list.filter(item => {
        const key = fold(item);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** "Elétrico, Vento" ou ["Elétrico", "Vento"] → lista sem repetidos. A vírgula decimal ("1,80 m") não separa. */
export function splitList(value) {
    // Vírgula entre dois números é decimal; em "azul,50cm" ela separa.
    const parts = Array.isArray(value) ? value.flatMap(splitList) : String(value ?? '').replace(/(\d),(?=\d)/g, '$1\u0001').split(/[;,\n]+/).map(part => part.replaceAll('\u0001', ','));
    return unique(parts.map(item => clip(item, MAX_VALUE)));
}

/** Uma lista simples troca tudo; com "+Fogo" ou "-Vento", acrescenta e tira. "none" esvazia. */
export function changeList(current, input) {
    const items = splitList(input);
    if (!items.length || (items.length === 1 && NOTHING.has(fold(items[0])))) return [];
    // "+2" e "-5 anos" são valores; "+Fogo" e "-Vento" são mudanças.
    const isChange = item => /^[+-]\s*[^\d\s+-]/.test(item);
    if (!items.some(isChange)) return items;
    let next = [...current];
    for (const item of items) {
        const text = isChange(item) ? clip(item.slice(1), MAX_VALUE) : item;
        next = next.filter(other => fold(other) !== fold(text));
        if (!(isChange(item) && item.startsWith('-'))) next.push(text);
    }
    return next;
}

const cleanTag = tag => clip(String(tag).replace(/^([+-]?)\s*#+/, '$1'), MAX_NAME);

export function normalizeTags(list) {
    return unique((Array.isArray(list) ? list : []).filter(tag => typeof tag === 'string').map(cleanTag)).slice(0, MAX_TAGS);
}

export function changeTags(current, input) {
    return normalizeTags(changeList(current ?? [], splitList(input).map(cleanTag)));
}

export function normalizeTraits(list) {
    const result = [];
    for (const item of Array.isArray(list) ? list : []) {
        const name = clip(item?.name, MAX_NAME);
        const values = splitList(item?.values).slice(0, MAX_VALUES);
        if (!name || !values.length || result.some(other => fold(other.name) === fold(name))) continue;
        result.push({ id: item.id ? String(item.id) : null, name, values });
    }
    return result.slice(0, MAX_TRAITS);
}

/** Aceita "Afinidades: Elétrico, Vento; Clã: Uchiha", [{ name, values }] ou { Afinidades: ["Elétrico"] }. */
function readTraits(input) {
    if (input === undefined || input === null) return [];
    if (typeof input === 'string') {
        const text = input.trim();
        if (/^[[{]/.test(text)) {
            try { return readTraits(JSON.parse(text)); } catch { /* segue como texto */ }
        }
        return text.split(/[;\n]+|,(?=[^,;:]+:)/).map(part => part.trim().replace(/^[-•*]\s+/, '')).filter(Boolean).map(part => {
            const match = /^([^:=]+)[:=]\s*(.*)$/.exec(part);
            if (!match) throw new Error(`Could not read the characteristic "${part.slice(0, 80)}". Write it like "Afinidades: Elétrico, Vento; Clã: Uchiha" (for single words use tags).`);
            return { name: match[1], values: match[2] };
        });
    }
    if (Array.isArray(input)) {
        if (input.every(item => typeof item === 'string')) return readTraits(input.join('; '));
        return input.filter(item => item && typeof item === 'object').map(item => ({ id: item.id, name: item.name, values: item.values ?? item.value ?? item.text ?? '' }));
    }
    if ('name' in input) return readTraits([input]);
    return Object.entries(input).map(([name, values]) => ({ name, values }));
}

/** Muda só as características citadas; as outras ficam. */
export function changeTraits(current, input, fields = []) {
    let traits = normalizeTraits(current);
    for (const change of readTraits(input)) {
        const field = fields.find(item => item.id === change.id) ?? fields.find(item => fold(item.name) === fold(change.name));
        const name = field?.name ?? clip(change.name, MAX_NAME);
        if (!name) continue;
        const matches = item => (field && item.id === field.id) || fold(item.name) === fold(name);
        const existing = traits.find(matches);
        const values = changeList(existing?.values ?? [], change.values).slice(0, MAX_VALUES);
        const next = { id: field?.id ?? existing?.id ?? null, name, values };
        if (!values.length) traits = traits.filter(item => !matches(item));
        else if (existing) traits = traits.map(item => (item === existing ? next : item));
        else if (traits.length >= MAX_TRAITS) throw new Error(`At most ${MAX_TRAITS} characteristics per sheet.`);
        else traits.push(next);
    }
    return traits;
}

/** As do sistema primeiro (mesmo vazias, para preencher), depois as que são só desta ficha. */
export function traitsView(fields, traits) {
    const left = [...traits];
    const take = field => {
        const index = left.findIndex(item => item.id === field.id || fold(item.name) === fold(field.name));
        return index < 0 ? [] : left.splice(index, 1)[0].values;
    };
    return [
        ...fields.map(field => ({ id: field.id, name: field.name, description: field.description, options: field.options ?? [], values: take(field), own: false })),
        ...left.map(item => ({ id: null, name: item.name, description: '', options: [], values: [...item.values], own: true })),
    ];
}

/** "Afinidades: Elétrico, Vento; Clã: Uchiha" */
export function traitsText(view) {
    return view.filter(trait => trait.values.length).map(trait => `${trait.name}: ${trait.values.join(', ')}`).join('; ');
}

/** Se a ficha tem esta tag ou este valor de característica (para filtrar). */
export function hasMark(view, wanted) {
    const text = fold(String(wanted).replace(/^#+/, ''));
    if (!text) return true;
    return view.tags.some(tag => fold(tag) === text) || view.traits.some(trait => trait.values.some(value => fold(value) === text));
}
