// Transformações do sistema de poder: criadas pelo usuário para todos (no sistema) ou só de um personagem
// (na ficha). Cada uma muda o poder total e/ou valores, e pode ter custo, duração, bônus e consequência.

import { applyEffect, clip, fold, formatEffect, formatPower, parseEffect, parsePowerNumber, powerForAi, round } from './power-number.js';

export const MAX_FORMS = 100;
export const MAX_OWN_FORMS = 40;
const MAX_BONUSES = 12;
/** Nomes que querem dizer "voltou ao normal". */
const BASE_FORMS = new Set(['', 'base', 'normal', 'none', 'nenhuma', 'forma base', 'forma normal']);

export const isBaseForm = name => BASE_FORMS.has(fold(name));
const slug = value => fold(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const whole = (value, max) => Math.min(max, Math.max(0, Math.trunc(Number(value)) || 0));

/**
 * Confere uma transformação. `fields` são os valores do sistema (os efeitos por valor aceitam nome ou id).
 * Recurso e alvos de bônus ficam como vieram (id ou nome): quem conhece as regras resolve na hora de usar.
 */
export function normalizeForm(input, fields = [], prefix = 'f-') {
    const name = clip(input?.name, 60);
    if (!name) return null;
    const values = {};
    for (const [key, raw] of Object.entries(input.values ?? {})) {
        const field = fields.find(item => item.id === key) ?? fields.find(item => fold(item.name) === fold(key));
        const effect = parseEffect(raw);
        if (effect && (field || !fields.length)) values[field?.id ?? key] = effect;
    }
    const min = parsePowerNumber(input.min);
    const after = clip(input.after?.name, 60);
    return {
        id: clip(input.id, 60) || `${prefix}${slug(name) || 'forma'}`,
        name,
        description: clip(input.description, 600),
        total: parseEffect(input.total) ?? null,
        // Efeito que muda a cada uso: Kaioken ×2, ×3, ×10. `total` é só o padrão.
        variable: input.variable === true,
        values,
        resource: clip(input.resource, 60),
        cost: whole(input.cost, 1e6),
        upkeep: whole(input.upkeep, 1e6),
        rounds: whole(input.rounds, 1000) || null,
        min: min > 0 ? min : null,
        bonuses: (Array.isArray(input.bonuses) ? input.bonuses : [])
            .map(item => ({ target: clip(item?.target, 60), value: Math.max(-1000, Math.min(1000, Math.trunc(Number(item?.value)) || 0)) }))
            .filter(item => item.target && item.value).slice(0, MAX_BONUSES),
        after: after ? { name: after, value: Math.max(-1000, Math.min(1000, Math.trunc(Number(input.after.value)) || 0)), rounds: whole(input.after.rounds, 1000) || null } : null,
    };
}

/** Lista sem ids repetidos. */
export function normalizeForms(list, fields, { prefix, limit = MAX_FORMS } = {}) {
    const taken = new Set();
    return (Array.isArray(list) ? list : []).map(item => normalizeForm(item, fields, prefix)).filter(Boolean).slice(0, limit).map(form => {
        let { id } = form;
        for (let n = 2; taken.has(id); n++) id = `${form.id}-${n}`;
        taken.add(id);
        return { ...form, id };
    });
}

/** Tudo que este personagem pode usar: as dele e as do sistema. As dele valem mais se o nome repetir. */
export function formsOf(config, sheetPower) {
    if (!config?.forms) return [];
    const own = sheetPower.own.map(form => ({ ...form, own: true, locked: false }));
    const names = new Set(own.map(form => fold(form.name)));
    return [
        ...own,
        ...config.formList.filter(form => !names.has(fold(form.name)))
            .map(form => ({ ...form, own: false, locked: config.unlockForms && !sheetPower.known.includes(form.id) })),
    ];
}

/** Pelo id ou nome. "Super Saiyajin 2" não pode virar "Super Saiyajin": só aceita começo de nome se for único. */
export function findForm(forms, reference, { exact = false } = {}) {
    const wanted = fold(reference);
    if (!wanted) return null;
    const found = forms.find(form => form.id === reference) ?? forms.find(form => fold(form.name) === wanted);
    if (found || exact || wanted.length < 3) return found ?? null;
    const similar = forms.filter(form => fold(form.name).startsWith(wanted));
    return similar.length === 1 ? similar[0] : null;
}

/**
 * Aplica as transformações, na ordem em que foram ativadas. Sem total (`base` null), o efeito do total
 * vale para cada valor.
 */
export function applyForms(fields, forms, combine) {
    const now = fields.map(field => {
        if (field.value === null) return null;
        return round(forms.reduce((value, form) => applyEffect(value, form.values[field.id]), field.value));
    });
    const known = now.filter(value => value !== null);
    const base = known.length ? combine(known) : null;
    const change = value => round(forms.reduce((result, form) => applyEffect(result, form.total), value));
    if (base === null) return { now: now.map(value => (value === null ? null : change(value))), total: null };
    return { now, total: change(base) };
}

/** "×50, Ninjutsu +1" */
export function formEffectText(form, fields, options) {
    return [
        [formatEffect(form.total, options), form.variable && !form.chosen ? '(variável)' : ''].filter(Boolean).join(' '),
        ...fields.filter(field => form.values[field.id]).map(field => `${field.name} ${formatEffect(form.values[field.id], options)}`),
    ].filter(Boolean).join(', ');
}

const signed = value => `${value < 0 ? '-' : '+'}${Math.abs(value)}`;

/**
 * Custo, duração, requisito, bônus e consequência, em poucas palavras.
 * @param {{ resourceName?: (form: any) => string|null, targetName?: (id: string) => string|null, ai?: boolean }} names
 */
export function formDetailsText(form, { resourceName = item => item.resource, targetName = id => id, ai = false } = {}) {
    const resource = resourceName(form) ?? '';
    const bonuses = form.bonuses.map(item => [targetName(item.target), item.value]).filter(([name]) => name).map(([name, value]) => `${name} ${signed(value)}`);
    const parts = [
        form.cost && resource ? `custa ${form.cost} ${resource}` : null,
        form.upkeep && resource ? `${form.upkeep} ${resource} por rodada` : null,
        form.rounds ? `dura ${form.rounds} rodada${form.rounds === 1 ? '' : 's'}` : null,
        form.min ? `exige ${ai ? powerForAi(form.min) : formatPower(form.min)} de base` : null,
        ...bonuses,
        form.after ? `ao terminar: ${form.after.name}${form.after.value ? ` ${signed(form.after.value)}` : ''}${form.after.rounds ? ` por ${form.after.rounds} rodada${form.after.rounds === 1 ? '' : 's'}` : ''}` : null,
    ];
    return parts.filter(Boolean).join(', ');
}
