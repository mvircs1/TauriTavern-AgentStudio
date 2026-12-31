// "Mexer na ficha com IA": pede a um modelo as mudanças de uma ficha, em JSON, e as separa uma a uma, para a
// pessoa ver o antes e o depois e escolher. Aqui não se grava nada: quem aplica é o SystemService.

import { sheetText } from './ai-text.js';
import { attackCheckOf } from './creature.js';
import { cleanAbility, cleanItem, isNumber, knownIn, LANGUAGE, messages } from './generate.js';
import { shapePlan, toList } from './plan-shape.js';
import { formDetailsText, formEffectText } from './power-forms.js';
import { formatPower } from './power-number.js';
import { powerInfo, saveOwnForm } from './power.js';
import { normalizeName } from './system-definition.js';
import { findByName, formatModifier, normalizeCondition } from './system.js';
import { readBody } from './looks.js';
import { splitList } from './traits.js';

/** Um exemplo que vale nas regras em uso: é o que mais ajuda um modelo pequeno a acertar o formato. */
function exampleFor(definition) {
    const resource = definition.resources.find(item => item.id === 'mana') ?? definition.resources.at(-1);
    return JSON.stringify({
        reply: 'Criei o Punho em Brasa e tirei a faca velha.',
        abilities: [{
            action: 'add', name: 'Punho em Brasa', description: 'Cobre o punho de chamas e acerta de perto. A roupa do alvo pega fogo.',
            ...(resource ? { cost: 2, cost_resource: resource.name } : {}), check: attackCheckOf(definition)?.name ?? '', effect: '1d8+2', effect_mode: 'damage',
        }],
        items: [{ action: 'remove', name: 'Faca velha' }],
    });
}

const formatFor = (definition, npc) => `Reply with ONLY one JSON object, no commentary. "reply" always; of the others, ONLY the keys that change:
{
  "reply": "one short sentence telling the user what you did",
  "name": "only to rename the character", "type": "short type: ninja, ferreiro", "description": "who they are", "appearance": "overall impression", "personality": "...", "goal": "...",${npc ? ' "secret": "only the narrator knows", "attitude": "attitude to the player",' : ''} "notes": "...",
  "body": [{ "name": "Cabelo", "description": "the full description of this part after the change" }],
  "tags": ["the full list of tags after the change"],
  "traits": [{ "name": "Afinidades", "values": ["the full list of values after the change"] }],
  "attributes": [{ "name": "attribute name", "score": 0 }],
  "skills": [{ "name": "skill name from the rules", "training": "training level name, or none", "bonus": 0 }],
  "resources": [{ "name": "resource name", "max": 0, "current": 0 }],
  "stats": [{ "name": "stat name", "bonus": 0 }],
  "power": [{ "name": "value name", "value": 0 }],
  "money": 0,
  "abilities": [{ "action": "add | update | remove", "name": "...", "new_name": "only to rename it", "description": "...", "cost": 0, "cost_resource": "resource name", "check": "skill or attribute name, or empty", "effect": "2d6+2 or text", "effect_mode": "damage | heal | none", "fields": { "field name": "value" } }],
  "items": [{ "action": "add | update | remove", "name": "...", "new_name": "only to rename it", "kind": "weapon | armor | consumable | tool | other", "description": "...", "quantity": 1, "slot": "body slot name, natural, or mochila", "attack": "skill or attribute name", "damage": "1d8+2", "damage_type": "corte", "range": "...", "effect": "2d4+2", "bonus_target": "stat or skill name", "bonus_value": 0, "value": 0 }],
  "conditions": [{ "action": "add | remove", "name": "...", "target": "checks, or a skill, attribute or stat name", "value": -2, "rounds": 3 }],
  "transformations": [{ "name": "...", "total": "x2, +500 or +30%", "description": "..." }]
}

What goes where:
- "abilities": everything the character can DO that has a name: habilidades, técnicas, magias, jutsus, golpes, poderes, talentos. Players often call them "skills"; here they always go in "abilities", with any name you like.
- "skills": perícias, the fixed list of the rules. Only their training and bonus change.
- "items": what they carry, wear or attack with. A bite or claws are an item with "slot": "natural".
- "traits": characteristics with any name and values, like affinities, clan or languages. "tags": single words or short names.
- "body": the look, one entry per part (Cabelo, Olhos, Altura, Pele, Roupa, Marcas, or any other). To take a part out, add "action": "remove".
- "stats" are calculated: their "bonus" is added to the formula, so leave them out unless asked.
Use only the attribute, skill, resource, stat, training and slot names of the rules. Never invent levels or XP.

Example of the format, for the request "crie um golpe de fogo e tire a faca velha":
${exampleFor(definition)}`;

const HOW_TO_WORK = `- Do everything that was asked, and nothing that was not.
- Asked to create, add, give, teach or invent something: it MUST be in the JSON as a new entry with "action": "add", even though it is not on the sheet or in the rules yet. Make it complete: a vivid description of 1-3 sentences, plus the cost, check, effect and fields that make sense. Follow every detail the user gave and invent the rest to fit the character, the rules and the story, with numbers on the scale of what the sheet already has. Asked for several without a number, make 3.
- Asked to change or improve something that exists: "update" with its exact current name and only the fields that change.
- Asked to complete or fill in the sheet: give a value for everything listed under "Empty on the sheet" and do not touch what is already filled.
- Asked to redo the sheet: give a value for everything, and "remove" the abilities and items that no longer fit.
- If the request is vague, choose the most useful reading and do it. Never answer with questions or without changes.`;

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

/** O que está vazio. O texto da ficha só traz o que tem valor, então sem isto a IA não sabe o que completar. */
function emptyParts(view, definition) {
    const npc = view.kind !== 'player';
    const texts = ['type', 'description', 'personality', 'goal', ...(npc ? ['secret'] : [])].filter(key => !view.profile[key]);
    const traits = view.traits.filter(trait => !trait.values.length).map(trait => trait.name);
    return [
        ...texts.map(key => `"${key}"`),
        view.body.length ? null : '"body" (the look, part by part)',
        view.tags.length ? null : '"tags"',
        traits.length ? `"traits": ${traits.join(', ')}` : null,
        definition.attributes.length && view.attributes.every(item => item.score === definition.defaultScore) ? `"attributes" (all still at ${definition.defaultScore})` : null,
        definition.skills.length && !view.skills.some(item => item.trainingName) ? '"skills" (none trained)' : null,
        view.power && !view.power.set ? '"power"' : null,
        view.abilities.length ? null : '"abilities"',
        view.items.length ? null : '"items"',
    ].filter(Boolean);
}

/**
 * @param {{ definition: any, view: any, current: any, others?: string[], prompt: string, lore?: string, persona?: string, chat?: string }} input
 *   view: a ficha calculada; current: a mesma no formato das ferramentas (toolView)
 */
export function buildSheetMessages({ definition, view, current, others = [], prompt, lore = '', persona = '', chat = '' }) {
    return messages(
        `You are the assistant of a player or game master and work on the sheet of one character of a role-play game: you create, change, remove, complete or redo whatever they ask for. ${LANGUAGE}\n\nHow to work:\n${HOW_TO_WORK}\n\n${formatFor(definition, view.kind !== 'player')}`,
        [
            `# Rules in use\n${rulesForAi(definition)}`,
            definition.power.enabled ? `# Power system (plain numbers, without separators)\n${JSON.stringify(powerInfo(definition.power))}${others.length ? `\nOther characters: ${others.join('; ')}` : ''}` : 'There is no power system: leave "power" and "transformations" out.',
            `# Current sheet\n${sheetText(current)}\n\nEmpty on the sheet: ${emptyParts(view, definition).join(', ') || 'nothing'}`,
            persona ? `# About this character\n${persona}` : null,
            lore ? `# World lore\n${lore}` : null,
            chat ? `# Latest messages of the story\n${chat}` : null,
            // Por último, para não se perder no meio do contexto.
            `# What the user wants\n${prompt}`,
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
    const known = knownIn(what => problems.push(`${what} não existe nas suas regras (dá para criar na aba Regras)`));
    const changes = [];
    for (const [key, title] of Object.entries(TEXTS)) {
        const text = typeof plan[key] === 'string' ? plan[key].trim() : '';
        if (text && !(key === 'secret' && sheet.kind === 'player') && !(key === 'attitude' && sheet.kind === 'player')) changes.push({ title, data: { [key]: text } });
    }
    for (const entry of Array.isArray(plan.body) || !plan.body ? plan.body ?? [] : readBody(plan.body)) {
        for (const part of readBody([entry])) changes.push({ title: String(part.name), data: { body: [{ name: part.name, description: isRemove(entry) ? 'none' : part.description }] } });
    }
    if (plan.tags !== undefined && plan.tags !== null) changes.push({ title: 'Tags', data: { tags: splitList(plan.tags) } });
    for (const trait of plan.traits ?? []) {
        if (trait.name) changes.push({ title: String(trait.name), data: { traits: [{ name: trait.name, values: isRemove(trait) ? 'none' : splitList(trait.values ?? trait.value) }] } });
    }
    const numbers = (key, list, label) => {
        for (const entry of plan[key] ?? []) {
            const name = known(list, entry.name, label);
            if (name) changes.push({ title: name, key, entry, name });
        }
    };
    numbers('attributes', definition.attributes, 'atributo');
    numbers('skills', definition.skills, 'perícia');
    numbers('resources', definition.resources, 'recurso');
    numbers('stats', definition.stats, 'estatística');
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

    for (const entry of (plan.abilities ?? []).filter(item => item.name)) changes.push({ title: 'Habilidade', kind: 'ability', entry, input: cleanAbility(entry, definition, known) });
    for (const entry of (plan.items ?? []).filter(item => item.name)) changes.push({ title: 'Item', kind: 'item', entry, input: cleanItem(entry, definition, known) });
    for (const entry of (plan.conditions ?? []).filter(item => item.name)) changes.push({ title: 'Condição', kind: 'condition', entry });
    for (const entry of (plan.transformations ?? []).filter(item => item.name)) {
        if (definition.power.enabled && definition.power.forms) changes.push({ title: 'Transformação', kind: 'form', entry });
        else problems.push(`transformação "${entry.name}": as transformações estão desligadas (ligue na aba Poder)`);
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
        // Pedir de novo algo com o mesmo nome muda o que existe.
        const built = build.call(system, existing, existing ? { ...onlyGiven(input, entry), name: entry.new_name || existing.name } : { ...(kind === 'item' ? { quantity: 1 } : {}), ...input });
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

/** Uma habilidade ou item novo aparece como cartão: os números em etiquetas, a descrição embaixo. */
const detailOf = (item, line) => ({ facts: line({ ...item, description: '' }).split(' · ').filter(Boolean), text: item.description });

const GROUPS = {
    ability: 'Habilidades', item: 'Itens', form: 'Transformações', body: 'Aparência', trait: 'Características', attribute: 'Atributos', skill: 'Perícias',
    resource: 'Recursos', stat: 'Estatísticas', power: 'Poder', money: 'Dinheiro', condition: 'Condições',
};

/** Tudo que aparece na ficha, como { chave: [título, texto, detalhes] }, para comparar antes e depois. */
function snapshotOf(view) {
    const rows = {};
    const row = (key, title, value, detail = null) => { rows[key] = [title, String(value ?? ''), detail]; };
    row('name', 'Nome', view.name);
    for (const key of ['type', 'description', 'appearance', 'personality', 'goal', 'secret']) row(key, TEXTS[key], view.profile[key]);
    row('attitude', TEXTS.attitude, view.attitude);
    row('notes', TEXTS.notes, view.notes);
    for (const part of view.body) row(`body:${normalizeName(part.name)}`, part.name, part.description);
    row('tags', 'Tags', view.tags.join(', '));
    for (const trait of view.traits) row(`trait:${normalizeName(trait.name)}`, trait.name, trait.values.join(', '));
    for (const item of view.attributes) row(`attribute:${item.id}`, item.name, item.score);
    for (const item of view.skills) row(`skill:${item.id}`, item.name, [item.trainingName ?? 'sem treino', item.bonus ? formatModifier(item.bonus) : null].filter(Boolean).join(' '));
    for (const item of view.resources) row(`resource:${item.id}`, item.name, `${item.current}/${item.max}`);
    for (const item of view.stats) row(`stat:${item.id}`, `${item.name} (bônus)`, formatModifier(item.bonus));
    for (const field of view.power?.fields ?? []) row(`power:${field.id}`, field.name, field.value === null ? '' : formatPower(field.value));
    row('money', view.currency, view.money);
    for (const item of view.abilities) row(`ability:${item.id}`, item.name, abilityLine(item), detailOf(item, abilityLine));
    for (const item of view.items) row(`item:${item.id}`, item.name, itemLine(item), detailOf(item, itemLine));
    for (const item of view.conditions) row(`condition:${normalizeName(item.name)}`, item.name, conditionLine(item));
    return rows;
}

function compare(before, after, change) {
    const rows = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const [title, old = ''] = before[key] ?? [];
        const [nextTitle, next = '', detail = null] = after[key] ?? [];
        // Os outros números que mudam junto (perícias depois do atributo) são consequência, não a mudança.
        if (old === next && title === nextTitle) continue;
        const added = !(key in before);
        rows.push({
            title: nextTitle ?? title, before: added ? '' : old, after: key in after ? next : '', removed: !(key in after), added,
            group: GROUPS[key.split(':')[0]] ?? 'Quem é',
            ...(added && detail ? { detail } : {}), ...(!added && nextTitle && nextTitle !== title ? { oldTitle: title } : {}),
        });
    }
    if (change.kind === 'form') rows.push({ title: change.entry.name, before: '', after: formLine(change.preview), added: true, group: GROUPS.form });
    return rows;
}

/**
 * Confere o plano numa cópia da ficha. Devolve as mudanças que servem, já com o antes e o depois, e o que ficou
 * de fora.
 * @param {{ system: import('./system.js').SystemService, item: { sheet: any, location: string }, plan: any }} input
 * @returns {{ changes: object[], problems: string[], reply: string }}
 */
export function checkSheetPlan({ system, item, plan }) {
    const source = shapePlan(plan, system.definition);
    if (!source) throw new Error('A resposta veio sem mudanças. Tente de novo.');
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
        result.push({ title: change.title, kind: change.kind ?? 'values', group: rows[0].group, rows, change });
    }
    const reply = String(source.reply ?? '').trim().slice(0, 600);
    if (!result.length) {
        throw new Error(`${problems.length ? `Nada para mudar. Ficou de fora: ${[...new Set(problems)].slice(0, 4).join('; ')}.` : 'A IA não propôs nenhuma mudança. Explique melhor o que você quer.'}${reply ? ` Ela disse: "${reply}"` : ''}`);
    }
    return { changes: result, problems: [...new Set(problems)], reply };
}

