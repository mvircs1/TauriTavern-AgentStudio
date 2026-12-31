// Aparência em partes: cada uma tem um nome e, se quiser, detalhes ("Cabelo: azul, 50cm"). Tudo é livre.

import { changeList, clip, fold, isNothing, splitList } from './traits.js';

export const MAX_PARTS = 40;
const MAX_DETAILS = 20;
const MAX_NAME = 60;

/** Sugestões do formulário. Qualquer outro nome também vale. */
export const COMMON_PARTS = Object.freeze(['Cabelo', 'Olhos', 'Altura', 'Corpo', 'Pele', 'Rosto', 'Roupa', 'Marcas', 'Acessórios', 'Voz']);
const COMMON = new Set(COMMON_PARTS.map(fold));

export function normalizeBody(list) {
    const result = [];
    for (const item of Array.isArray(list) ? list : []) {
        const name = clip(item?.name, MAX_NAME);
        if (!name || result.some(other => fold(other.name) === fold(name))) continue;
        result.push({ name, details: splitList(item.details).slice(0, MAX_DETAILS) });
    }
    return result.slice(0, MAX_PARTS);
}

/** "Cabelo, cor azul, 50cm", "Cabelo: azul, 50cm", "Olhos verdes" ou só "Sardas" → { name, details }. */
function readPart(text) {
    const colon = /^([^:=,]+)[:=]\s*(.*)$/.exec(text);
    if (colon) return { name: colon[1], details: colon[2] };
    const [first = '', ...details] = splitList(text);
    const [word, ...others] = first.split(' ');
    // "Cabelo azul, 50cm" é o cabelo; "Mão direita, queimada" é a mão direita.
    if (others.length && (!details.length || COMMON.has(fold(word)))) return { name: word, details: [others.join(' '), ...details] };
    return { name: first, details };
}

/** Aceita o texto que a pessoa ou a IA escreve, [{ name, details }] ou { Cabelo: "azul" }. */
export function readBody(input) {
    if (input === undefined || input === null) return [];
    if (typeof input === 'string') {
        const text = input.trim();
        if (/^[[{]/.test(text)) {
            try { return readBody(JSON.parse(text)); } catch { /* segue como texto */ }
        }
        return text.split(/[;\n]+|,(?=[^,;:]+:)/).map(part => part.trim().replace(/^[-•*]\s+/, '')).filter(Boolean).map(readPart).filter(part => clip(part.name, MAX_NAME));
    }
    if (Array.isArray(input)) {
        return input.flatMap(item => (typeof item === 'string' ? readBody(item) : item && typeof item === 'object' ? [{ name: item.name ?? item.part, details: item.details ?? item.values ?? item.value ?? item.description ?? item.text ?? '' }] : []))
            .filter(part => clip(part.name, MAX_NAME));
    }
    if ('name' in input) return readBody([input]);
    return Object.entries(input).map(([name, details]) => ({ name, details }));
}

/** Muda só as partes citadas. "Barba: none" tira a parte; "Cabelo: +preso" acrescenta um detalhe. */
export function changeBody(current, input) {
    if (typeof input === 'string' && input.trim() && isNothing(input)) return [];
    let body = normalizeBody(current);
    for (const change of readBody(input)) {
        const name = clip(change.name, MAX_NAME);
        const existing = body.find(part => fold(part.name) === fold(name));
        const given = splitList(change.details);
        if (given.length === 1 && isNothing(given[0])) {
            body = body.filter(part => part !== existing);
            continue;
        }
        const details = (given.length ? changeList(existing?.details ?? [], change.details) : existing?.details ?? []).slice(0, MAX_DETAILS);
        if (existing) existing.details = details;
        else if (body.length >= MAX_PARTS) throw new Error(`At most ${MAX_PARTS} body parts per sheet.`);
        else body.push({ name, details });
    }
    return body;
}

/** O que a pessoa digitou no +: uma parte que já existe ganha os detalhes, sem perder os que tinha. */
export function addToBody(current, text) {
    const body = normalizeBody(current);
    for (const { name, details } of readBody(text)) {
        const existing = body.find(part => fold(part.name) === fold(clip(name, MAX_NAME)));
        if (existing) existing.details = splitList([...existing.details, ...splitList(details)]);
        else body.push({ name, details });
    }
    return normalizeBody(body);
}

/** "Cabelo: azul, 50cm; Sardas" */
export function bodyText(body) {
    return body.map(part => (part.details.length ? `${part.name}: ${part.details.join(', ')}` : part.name)).join('; ');
}
