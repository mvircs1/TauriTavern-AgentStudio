// "Mexer na ficha com IA": pede a um modelo as mudanças de uma ficha, em JSON, e as separa uma a uma, para a
// pessoa ver o antes e o depois e escolher. Aqui não se grava nada: quem aplica é o SystemService.

import { sheetText } from './ai-text.js';
import { cleanAbility, cleanItem, isNumber, knownIn, LANGUAGE, messages, toList } from './generate.js';
import { formDetailsText, formEffectText } from './power-forms.js';
import { formatPower } from './power-number.js';
import { powerInfo, saveOwnForm } from './power.js';
import { normalizeName } from './system-definition.js';
import { findByName, formatModifier, normalizeCondition } from './system.js';
import { readBody } from './looks.js';
import { splitList } from './traits.js';

export const PLAN_MODES = Object.freeze({
    change: { label: 'Mudar só o que eu pedir', rule: 'Change ONLY what the user asks for. Leave every other key out of the JSON.' },
    fill: { label: 'Completar o que está vazio', rule: 'Fill in what is empty or still at its default value, coherent with what is already there and with the request. Do not change what is already filled.' },
    redo: { label: 'Refazer a ficha toda', rule: 'Redo the whole sheet to match the request: give a value for every attribute, skills with training, resources, abilities and items, and remove the abilities and items that no longer fit.' },
});

const FORMAT = `Reply with ONLY one JSON object, no commentary. Include ONLY the keys that change:
{
  "name": "...", "type": "short type: ninja, ferreiro", "description": "who they are", "appearance": "...", "personality": "...", "goal": "...", "notes": "...",
  "body": [{ "name": "Cabelo", "details": ["the full list of details after the change: azul, 50 cm"] }],
  "tags": ["the full list of tags after the change"],
  "traits": [{ "name": "Afinidades", "values": ["the full list of values after the change"] }],
  "attributes": [{ "name": "attribute name", "score": 0 }],
  "skills": [{ "name": "skill name", "training": "training level name, or none", "bonus": 0 }],
  "resources": [{ "name": "resource name", "max": 0, "current": 0 }],
  "stats": [{ "name": "stat name", "bonus": 0 }],
  "power": [{ "name": "value name", "value": 0 }],
  "money": 0,
  "abilities": [{ "action": "add | update | remove", "name": "...", "description": "...", "cost": 0, "cost_resource": "resource name", "check": "skill or attribute name, or empty", "effect": "2d6+2 or text", "effect_mode": "damage | heal | none", "fields": { "field name": "value" } }],
  "items": [{ "action": "add | update | remove", "name": "...", "kind": "weapon | armor | consumable | tool | other", "description": "...", "quantity": 1, "slot": "body slot name, natural, or mochila", "attack": "skill or attribute name", "damage": "1d8+2", "damage_type": "corte", "range": "...", "effect": "2d4+2", "bonus_target": "stat or skill name", "bonus_value": 0, "value": 0 }],
  "conditions": [{ "action": "add | remove", "name": "...", "target": "checks, or a skill, attribute or stat name", "value": -2, "rounds": 3 }],
  "transformations": [{ "name": "...", "total": "x2, +500 or +30%", "description": "..." }]
}
Use ONLY the attribute, skill, resource, stat, training and slot names of the rules. "body" is the character's look, one entry per part (Cabelo, Olhos, Altura, Pele, Roupa, Marcas, or any other): prefer it over "appearance", which is only the overall impression; add "action": "remove" to take a part out. "traits" can have any name; "tags" are single words or short names. A stat bonus is added to its formula: leave stats out unless asked. To change an ability or item that exists, use "update" with its exact name and only the fields that change. Never invent levels or XP.`;

/** Regras em uso, no tamanho que um modelo precisa para dar valores que combinam. */
function rulesForAi(definition) {
    const names = list => list.map(item => item.name).join(', ') || '(none)';
    const { dice } = definition;
    const scale = dice.countMode === 'attribute' ? 'from 0 to 5: number of dice rolled' : dice.attributeBonus === 'modifier' ? 'from 3 to 20, 10 is average' : `start at ${definition.defaultScore}`;
    return [
        `Attributes (${scale}): ${names(definition.attributes)}`,
        `Skills: ${names(definition.skills)}`,
        `Training levels: ${definition.trainingLevels.map(level => `${level.name} (+${level.bonus})`).join(', ') || '(none)'}`,
        `Resources: ${definition.resources.map(item => `${item.name} (usual maximum ${item.defaultMax})`).join(', ')}`,
        `Stats: ${names(definition.stats)}`,
        `Body slots: ${names(definition.slots)}`,
        definition.abilityFields.length ? `Ability fields: ${names(definition.abilityFields)}` : null,
        definition.traits.length ? `Characteristics every sheet has: ${definition.traits.map(item => `${item.name}${item.options.length ? ` (e.g. ${item.options.join(', ')})` : ''}${item.description ? `: ${item.description}` : ''}`).join('; ')}` : null,
        `Currency: ${definition.currency}`,
    ].filter(Boolean).join('\n');
}

/**
 * @param {{ definition: any, sheet: any, current: any, others?: string[], prompt: string, mode?: string, lore?: string, persona?: string, chat?: string }} input
 *   sheet: a ficha calculada (view); current: a mesma no formato das ferramentas (toolView)
 */
export function buildSheetMessages({ definition, current, others = [], prompt, mode = 'change', lore = '', persona = '', chat = '' }) {
    const { rule } = PLAN_MODES[mode] ?? PLAN_MODES.change;
    return messages(
        `You edit the sheet of one character of a role-play game, following the user's request. ${rule} ${LANGUAGE}\n\n${FORMAT}`,
        [
            `# What the user wants\n${prompt}`,
            `# Rules in use\n${rulesForAi(definition)}`,
            definition.power.enabled ? `# Power system (plain numbers, without separators)\n${JSON.stringify(powerInfo(definition.power))}${others.length ? `\nOther characters: ${others.join('; ')}` : ''}` : 'There is no power system: leave "power" and "transformations" out.',
            `# Current sheet\n${sheetText(current)}`,
            persona ? `# About this character\n${persona}` : null,
            lore ? `# World lore\n${lore}` : null,
            chat ? `# Latest messages of the story\n${chat}` : null,
        ],
    );
}

const TEXTS = { name: 'Nome', type: 'Tipo', description: 'Descrição', appearance: 'Aparência', personality: 'Personalidade', goal: 'O que quer', secret: 'Segredo', attitude: 'Disposição', notes: 'Notas' };
const isRemove = entry => ['remove', 'delete', 'remover', 'excluir', 'tirar'].includes(normalizeName(entry.action));

/** De onde vem cada campo do serviço: numa edição, só vale o que a IA mandou mesmo. */
const SOURCES = {
    costResource: ['cost_resource'], effectMode: ['effect_mode'], damageType: ['damage_type'], bonusTarget: ['bonus_target'], bonusValue: ['bonus_value'], effectResource: ['effect_resource'],
};
function onlyGiven(cleaned, entry) {
    return Object.fromEntries(Object.entries(cleaned).filter(([key]) => (SOURCES[key] ?? [key]).some(source => entry[source] !== undefined && entry[source] !== null)));
}

/**
 * Separa o plano em mudanças independentes. O que cita algo que não existe nas regras sai, com um aviso.
 * Cada uma: { title, data } para applyChanges, ou { title, kind, entry } para habilidades, itens etc.
 */
function splitPlan(plan, definition, sheet) {
    const problems = [];
    const known = knownIn(what => problems.push(what));
    const changes = [];
    for (const [key, title] of Object.entries(TEXTS)) {
        const text = typeof plan[key] === 'string' ? plan[key].trim() : '';
        if (text && !(key === 'secret' && sheet.kind === 'player') && !(key === 'attitude' && sheet.kind === 'player')) changes.push({ title, data: { [key]: text } });
    }
    for (const entry of Array.isArray(plan.body) || !plan.body ? plan.body ?? [] : readBody(plan.body)) {
        for (const part of readBody([entry])) changes.push({ title: String(part.name), data: { body: [{ name: part.name, details: isRemove(entry) ? 'none' : splitList(part.details) }] } });
    }
    if (plan.tags !== undefined && plan.tags !== null) changes.push({ title: 'Tags', data: { tags: splitList(plan.tags) } });
    for (const trait of toList(plan.traits, 'values')) {
        if (trait.name) changes.push({ title: String(trait.name), data: { traits: [{ name: trait.name, values: isRemove(trait) ? 'none' : splitList(trait.values ?? trait.value) }] } });
    }
    const numbers = (key, list, valueKey, label) => {
        for (const entry of toList(plan[key], valueKey)) {
            const name = known(list, entry.name, label);
            if (name) changes.push({ title: name, key, entry, name });
        }
    };
    numbers('attributes', definition.attributes, 'score', 'atributo');
    numbers('skills', definition.skills, 'training', 'perícia');
    numbers('resources', definition.resources, 'max', 'recurso');
    numbers('stats', definition.stats, 'bonus', 'estatística');
    for (const change of changes.filter(item => item.key)) {
        const { key, entry, name } = change;
        const given = value => isNumber(value) ? Math.trunc(Number(value)) : undefined;
        if (key === 'attributes') change.data = { attributes: [{ name, score: given(entry.score ?? entry.value) }] };
        if (key === 'stats') change.data = { stats: [{ name, bonus: given(entry.bonus ?? entry.value) }] };
        if (key === 'resources') {
            const now = sheet.resources.find(item => item.name === name);
            const max = given(entry.max ?? entry.value);
            // Quem estava com a Vida cheia continua cheio quando o máximo sobe.
            const current = given(entry.current) ?? (max !== undefined && now && now.current >= now.max ? max : undefined);
            change.data = { resources: [{ name, max, current }] };
        }
        if (key === 'skills') {
            const training = typeof entry.training === 'string' ? entry.training.trim() : '';
            const level = training ? findByName(definition.trainingLevels, training)?.name : null;
            const none = ['none', 'nenhum', 'destreinado', 'untrained'].includes(normalizeName(training));
            if (training && !level && !none) problems.push(`nível de treinamento "${training}"`);
            change.data = { skills: [{ name, training: level ?? (none ? 'none' : undefined), bonus: given(entry.bonus) }] };
        }
        const [values] = Object.values(change.data);
        if (Object.entries(values[0]).every(([field, value]) => field === 'name' || value === undefined)) change.data = null;
    }
    if (definition.power.enabled) {
        const list = typeof plan.power === 'object' && plan.power ? toList(plan.power, 'value') : isNumber(plan.power) || typeof plan.power === 'string' ? [{ value: plan.power }] : [];
        for (const entry of list) if (entry.value !== undefined && entry.value !== null && entry.value !== '') changes.push({ title: entry.name ?? definition.power.name, data: { power: [entry] } });
    }
    if (isNumber(plan.money)) changes.push({ title: definition.currency, data: { money: Math.max(0, Math.trunc(Number(plan.money))) } });

    for (const entry of toList(plan.abilities, 'description').filter(item => item.name)) changes.push({ title: 'Habilidade', kind: 'ability', entry, input: cleanAbility(entry, definition, known) });
    for (const entry of toList(plan.items, 'description').filter(item => item.name)) changes.push({ title: 'Item', kind: 'item', entry, input: cleanItem(entry, definition, known) });
    for (const entry of toList(plan.conditions, 'description').filter(item => item.name)) changes.push({ title: 'Condição', kind: 'condition', entry });
    if (definition.power.enabled && definition.power.forms) {
        for (const entry of toList(plan.transformations, 'total').filter(item => item.name)) changes.push({ title: 'Transformação', kind: 'form', entry });
    }
    return { changes: changes.filter(change => change.kind || change.data), problems };
}

/** Aplica uma mudança numa ficha (uma cópia, na prévia). Erra se ela não servir. */
export function applySheetChange(system, sheet, change) {
    const { kind, entry, input } = change;
    if (!kind) {
        system.applyChanges(sheet, change.data);
        return;
    }
    const same = item => normalizeName(item.name) === normalizeName(entry.name);
    if (kind === 'ability' || kind === 'item') {
        const list = kind === 'ability' ? sheet.abilities : sheet.items;
        const existing = list.find(same) ?? null;
        if (isRemove(entry)) {
            if (!existing) throw new Error('não está na ficha');
            list.splice(list.indexOf(existing), 1);
            return;
        }
        const build = kind === 'ability' ? system.buildAbility : system.buildItem;
        const built = build.call(system, existing, existing ? onlyGiven(input, entry) : { ...(kind === 'item' ? { quantity: 1 } : {}), ...input });
        if (existing) list[list.indexOf(existing)] = built;
        else list.push(built);
        return;
    }
    if (kind === 'condition') {
        const others = sheet.conditions.filter(item => !same(item));
        if (isRemove(entry)) {
            if (others.length === sheet.conditions.length) throw new Error('não está na ficha');
            sheet.conditions = others;
            return;
        }
        const value = isNumber(entry.value) ? Math.trunc(Number(entry.value)) : 0;
        const target = value ? system.bonusTarget(entry.target || 'checks') : null;
        if (value && !target) throw new Error(`"${entry.target}" não existe nas suas regras`);
        sheet.conditions = [...others, normalizeCondition({ name: entry.name, description: entry.description, target, value, rounds: isNumber(entry.rounds) && Number(entry.rounds) > 0 ? Number(entry.rounds) : null })];
        return;
    }
    const own = sheet.power?.own?.find(same);
    sheet.power = saveOwnForm(system.definition.power, sheet.power, { ...system.buildForm(entry, 'own-'), ...(own ? { id: own.id } : { id: undefined }) }).power;
}

// ---------- o antes e o depois ----------

const abilityLine = ability => [ability.cost ? `${ability.cost.amount} ${ability.cost.resource}` : null, ability.checkName ? `teste ${ability.checkName}` : null, ability.effect ? `${{ damage: 'dano ', heal: 'cura ' }[ability.effectMode] ?? ''}${ability.effect}` : null, ability.description, ...ability.fields.filter(field => field.value).map(field => `${field.name}: ${field.value}`)].filter(Boolean).join(' · ');
const itemLine = item => [item.quantity !== 1 ? `×${item.quantity}` : null, item.natural ? 'arma natural' : item.slotName ?? 'mochila', item.damage ? `${[item.attackName, item.damage, item.damageType].filter(Boolean).join(' ')}` : null, item.bonus ? `${formatModifier(item.bonus.value)} ${item.bonus.targetName}` : null, item.effect || null, item.description].filter(Boolean).join(' · ');
const conditionLine = item => [item.value ? `${formatModifier(item.value)} ${item.targetName ?? ''}`.trim() : null, item.rounds ? `${item.rounds} rodadas` : null, item.description].filter(Boolean).join(' · ') || 'sem modificador';
const formLine = form => [formEffectText(form, []), formDetailsText(form), form.description].filter(Boolean).join(' · ') || 'sem efeito no poder';

/** Tudo que aparece na ficha, como { chave: [título, texto] }, para comparar antes e depois. */
function snapshotOf(view) {
    const rows = {};
    const row = (key, title, value) => { rows[key] = [title, String(value ?? '')]; };
    row('name', 'Nome', view.name);
    for (const key of ['type', 'description', 'appearance', 'personality', 'goal', 'secret']) row(key, TEXTS[key], view.profile[key]);
    row('attitude', TEXTS.attitude, view.attitude);
    row('notes', TEXTS.notes, view.notes);
    for (const part of view.body) row(`body:${normalizeName(part.name)}`, part.name, part.details.join(', '));
    row('tags', 'Tags', view.tags.join(', '));
    for (const trait of view.traits) row(`trait:${normalizeName(trait.name)}`, trait.name, trait.values.join(', '));
    for (const item of view.attributes) row(`attribute:${item.id}`, item.name, item.score);
    for (const item of view.skills) row(`skill:${item.id}`, item.name, [item.trainingName ?? 'sem treino', item.bonus ? formatModifier(item.bonus) : null].filter(Boolean).join(' '));
    for (const item of view.resources) row(`resource:${item.id}`, item.name, `${item.current}/${item.max}`);
    for (const item of view.stats) row(`stat:${item.id}`, `${item.name} (bônus)`, formatModifier(item.bonus));
    for (const field of view.power?.fields ?? []) row(`power:${field.id}`, field.name, field.value === null ? '' : formatPower(field.value));
    row('money', view.currency, view.money);
    for (const item of view.abilities) row(`ability:${item.id}`, item.name, abilityLine(item));
    for (const item of view.items) row(`item:${item.id}`, item.name, itemLine(item));
    for (const item of view.conditions) row(`condition:${normalizeName(item.name)}`, item.name, conditionLine(item));
    return rows;
}

function compare(before, after, change) {
    const rows = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const [title, old = ''] = before[key] ?? [];
        const [nextTitle, next = ''] = after[key] ?? [];
        // Os outros números que mudam junto (perícias depois do atributo) são consequência, não a mudança.
        if (old === next && title === nextTitle) continue;
        rows.push({ title: nextTitle ?? title, before: key in before ? old : '', after: key in after ? next : '', removed: !(key in after), added: !(key in before) });
    }
    if (change.kind === 'form') rows.push({ title: change.entry.name, before: '', after: formLine(change.preview), added: true });
    return rows;
}

/**
 * Confere o plano numa cópia da ficha. Devolve as mudanças que servem, já com o antes e o depois, e o que ficou
 * de fora.
 * @param {{ system: import('./system.js').SystemService, item: { sheet: any, location: string }, plan: any }} input
 */
export function checkSheetPlan({ system, item, plan }) {
    const source = plan?.sheet && typeof plan.sheet === 'object' ? plan.sheet : plan;
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('A resposta veio sem mudanças. Tente de novo.');
    const viewOf = sheet => system.view({ sheet, location: item.location });
    const { changes, problems } = splitPlan(source, system.definition, viewOf(item.sheet));
    let draft = structuredClone(item.sheet);
    const result = [];
    for (const change of changes) {
        const attempt = structuredClone(draft);
        try {
            if (change.kind === 'form') change.preview = system.buildForm(change.entry, 'own-');
            applySheetChange(system, attempt, change);
        } catch (error) {
            problems.push(`${change.entry?.name ?? change.title}: ${error.message}`);
            continue;
        }
        const rows = compare(snapshotOf(viewOf(draft)), snapshotOf(viewOf(attempt)), change);
        if (!rows.length) continue;
        draft = attempt;
        result.push({ title: change.title, kind: change.kind ?? 'values', rows, change });
    }
    if (!result.length) throw new Error(problems.length ? `Nada para mudar. Ficou de fora: ${problems.slice(0, 4).join('; ')}.` : 'A IA não propôs nenhuma mudança. Explique melhor o que você quer.');
    return { changes: result, problems: [...new Set(problems)] };
}

