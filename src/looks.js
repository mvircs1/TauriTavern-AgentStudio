// Aparência em partes: cada uma tem um nome e uma descrição livre ("Cabelo" / "Azul-escuro, 50cm, preso").

import { clip, fold, isNothing, splitList } from './traits.js';

export const MAX_PARTS = 40;
export const MAX_NAME = 60;
export const MAX_DESCRIPTION = 1000;

/** Sugestões de nome. Qualquer outro também vale. */
export const COMMON_PARTS = Object.freeze(['Cabelo', 'Olhos', 'Altura', 'Corpo', 'Pele', 'Rosto', 'Roupa', 'Marcas', 'Acessórios', 'Voz']);
const COMMON = new Set(COMMON_PARTS.map(fold));

/** O texto fica como a pessoa escreveu, com as quebras de linha; só saem espaços sobrando. */
function cleanDescription(value) {
    const text = Array.isArray(value) ? value.map(item => String(item ?? '').trim()).filter(Boolean).join(', ') : String(value ?? '');
    return text.normalize('NFC').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_DESCRIPTION);
}

/** Até a 0.15.2 a descrição era uma lista (`details`). */
const descriptionOf = item => item.description ?? item.details ?? item.values ?? item.value ?? item.text ?? '';

export function normalizeBody(list) {
    const result = [];
    for (const item of Array.isArray(list) ? list : []) {
        const name = clip(item?.name, MAX_NAME);
        if (!name || result.some(other => fold(other.name) === fold(name))) continue;
        result.push({ name, description: cleanDescription(descriptionOf(item)) });
    }
    return result.slice(0, MAX_PARTS);
}

/** Onde está a parte com este nome, ou -1. */
export function findPart(body, name) {
    return body.findIndex(part => fold(part.name) === fold(clip(name, MAX_NAME)));
}

/** "Cabelo, azul", "Olhos verdes" ou só "Sardas": o que a IA às vezes manda no lugar de "Cabelo: azul". */
function readLoosePart(text) {
    const [first = '', ...details] = splitList(text);
    const [word, ...others] = first.split(' ');
    // "Cabelo azul, 50cm" é o cabelo; "Mão direita, queimada" é a mão direita.
    if (others.length && (!details.length || COMMON.has(fold(word)))) return { name: word, description: [others.join(' '), ...details].join(', ') };
    return { name: first, description: details.join(', ') };
}

function readText(text) {
    const parts = [];
    for (const piece of text.split(/[;\n]+|,(?=[^,;:]+:)/).map(part => part.trim().replace(/^[-•*]\s+/, '')).filter(Boolean)) {
        const match = /^([^:=,]+)[:=]\s*(.*)$/.exec(piece);
        const last = parts.at(-1);
        if (match) parts.push({ name: match[1], description: match[2], open: true });
        // "Cabelo: azul; com mechas brancas": o segundo pedaço ainda é do cabelo.
        else if (last?.open && /\s/.test(piece) && !COMMON.has(fold(piece.split(/[\s,]/)[0]))) last.description += `; ${piece}`;
        else parts.push(readLoosePart(piece));
    }
    return parts.map(({ name, description }) => ({ name, description }));
}

/** Aceita "Cabelo: azul; Olhos: verdes", [{ name, description }] ou { Cabelo: "azul" }. */
export function readBody(input) {
    if (input === undefined || input === null) return [];
    const named = list => list.filter(part => clip(part.name, MAX_NAME));
    if (typeof input === 'string') {
        const text = input.trim();
        if (/^[[{]/.test(text)) {
            try { return readBody(JSON.parse(text)); } catch { /* segue como texto */ }
        }
        return named(readText(text));
    }
    if (Array.isArray(input)) {
        return named(input.flatMap(item => (typeof item === 'string' ? readBody(item) : item && typeof item === 'object' ? [{ name: item.name ?? item.part, description: descriptionOf(item) }] : [])));
    }
    if ('name' in input) return readBody([input]);
    return named(Object.entries(input).map(([name, description]) => ({ name, description })));
}

/** Muda só as partes citadas. "Barba: none" tira a parte; "Cabelo: +preso" acrescenta à descrição. */
export function changeBody(current, input) {
    if (typeof input === 'string' && input.trim() && isNothing(input)) return [];
    const body = normalizeBody(current);
    for (const change of readBody(input)) {
        const index = findPart(body, change.name);
        const text = cleanDescription(change.description);
        if (text && isNothing(text)) {
            if (index >= 0) body.splice(index, 1);
        } else if (index < 0) {
            if (body.length >= MAX_PARTS) throw new Error(`At most ${MAX_PARTS} body parts per sheet.`);
            body.push({ name: clip(change.name, MAX_NAME), description: text.replace(/^\+\s*/, '') });
        } else if (text.startsWith('+')) {
            const added = text.slice(1).replace(/,\s*\+/g, ',').trim();
            const old = body[index].description;
            if (!fold(old).includes(fold(added))) body[index].description = cleanDescription(old ? `${old.replace(/[.,;\s]+$/, '')}, ${added}` : added);
        } else if (text) {
            body[index].description = text;
        }
    }
    return body;
}

/**
 * "Cabelo: azul, 50cm; Sardas", numa linha só. Com `max`, encurta as descrições maiores em vez de perder as
 * últimas partes.
 */
export function bodyText(body, { max = Infinity } = {}) {
    const write = limit => body.map(({ name, description }) => {
        const text = description.replace(/\s*\n\s*/g, ' ').replace(/[.;,\s]+$/, '');
        if (!text) return name;
        return `${name}: ${text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text}`;
    }).join('; ');
    let text = write(Infinity);
    for (const limit of [300, 200, 140, 100, 70, 45, 25]) {
        if (text.length <= max) break;
        text = write(limit);
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}
