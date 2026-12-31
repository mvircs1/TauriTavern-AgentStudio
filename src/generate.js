// "Criar com IA": pede a um modelo um sistema de regras ou um grupo de NPCs/criaturas, em JSON, e limpa a
// resposta para que nada inválido chegue às fichas. Usa a mesma chamada do Auto-preencher do mapa.

import { attackCheckOf, parseRole, parseThreat, PROFILE_FIELDS, ROLES, THREATS } from './creature.js';
import { changePower, formatPower, normalizePower, parsePowerNumber, powerInfo } from './power.js';
import { normalizeForms } from './power-forms.js';
import { parseEffect } from './power-number.js';
import { definitionFromPlan } from './system-definition.js';
import { findByName, ITEM_KINDS } from './system.js';
import { readBody } from './looks.js';
import { splitList } from './traits.js';

export const LANGUAGE = 'Write every name and text in the language of the user\'s request (Portuguese if unsure).';

export function messages(system, parts) {
    return [
        { role: 'system', content: system },
        { role: 'user', content: [...parts.filter(Boolean), 'Now reply with the JSON object only.'].join('\n\n') },
    ];
}

// ---------- sistema ----------

const SYSTEM_FORMAT = `Reply with ONLY one JSON object, no commentary, in this shape:
{
  "name": "short name of the system",
  "currency": "currency name",
  "default_score": 10,
  "dice": { "countMode": "fixed | attribute", "fixedCount": 1, "sides": 20, "keep": "highest | lowest | sum", "attributeBonus": "modifier | value | none", "zeroRule": "lowest2 | none", "naturalRule": "normal | auto" },
  "attributes": [{ "name": "...", "description": "one short sentence" }],
  "skills": [{ "name": "...", "attribute": "attribute name", "description": "when to use it" }],
  "training_levels": [{ "name": "...", "bonus": 2 }],
  "resources": [{ "name": "Vida", "description": "...", "default_max": 10 }],
  "stats": [{ "name": "Defesa", "description": "...", "base": 10, "attribute": "attribute name or null", "is_defense": true }],
  "ability_fields": [{ "name": "Alcance", "description": "..." }],
  "body_slots": [{ "name": "Cabeça", "description": "..." }],
  "traits": [{ "name": "Afinidades", "description": "what it means", "options": ["Fogo", "Vento"] }],
  "power": { "name": "Poder de Luta", "unit": "PDL", "view": "number | chart | bars", "total": "sum | average | highest | none", "forms": true, "description": "how the narrator should use it", "fields": [{ "name": "...", "max": 5 }], "tiers": [{ "name": "...", "min": 0 }], "transformations": [{ "name": "...", "total": "x50", "description": "..." }] }
}
"traits" are characteristics every sheet has besides the numbers (clan, elemental affinities, village, race): 0 to 5, only the ones the setting needs. "power" is optional: include it only if the user asks for a power rating or the setting has one (power levels, databook charts, ranks). "max": null means no limit; "chart" needs 3 or more fields; "forms" true if there are transformations; "total" of each one is how it changes the power: "x50", "+1000" or "+30%".
Rules for "dice": countMode "attribute" rolls as many dice as the attribute value (then use attributeBonus "none" and attributes from 0 to 5); countMode "fixed" always rolls fixedCount dice. attributeBonus "modifier" adds (score - 10) / 2, "value" adds the score itself. naturalRule "auto" means a natural 20 always succeeds and a natural 1 always fails.
The FIRST resource must be the life/health one. Exactly one stat has is_defense true (the difficulty to hit the character). default_score is the starting value of every attribute and must fit the dice. There are no levels or XP. Use 3 to 8 attributes, 8 to 30 skills, 3 or 4 training levels, 1 to 5 resources.`;

export function buildSystemMessages({ prompt, current = null }) {
    return messages(
        `You design rules for tabletop-style role-play. Create a complete, simple set of rules for what the user asks. If they name a known game, follow its attributes, skills and dice as closely as this format allows, with your own wording. ${LANGUAGE}\n\n${SYSTEM_FORMAT}`,
        [
            `# What the user wants\n${prompt}`,
            current ? `# Current rules (adapt them, keeping what the user did not ask to change)\n${JSON.stringify(current)}` : null,
        ],
    );
}

/** Regras atuais no formato que a IA devolve (sem ids). */
export function planOfDefinition(definition) {
    const attributeName = id => definition.attributes.find(item => item.id === id)?.name ?? null;
    const base = item => ({ name: item.name, description: item.description });
    const { preset, ...dice } = definition.dice;
    return {
        currency: definition.currency,
        default_score: definition.defaultScore,
        dice,
        attributes: definition.attributes.map(base),
        skills: definition.skills.map(item => ({ ...base(item), attribute: attributeName(item.attribute) })),
        training_levels: definition.trainingLevels.map(item => ({ name: item.name, bonus: item.bonus })),
        resources: definition.resources.map(item => ({ ...base(item), default_max: item.defaultMax })),
        stats: definition.stats.map(item => ({ ...base(item), base: item.base, attribute: attributeName(item.attribute), is_defense: item.defense })),
        ability_fields: definition.abilityFields.map(base),
        traits: definition.traits.map(item => ({ ...base(item), options: item.options })),
        body_slots: definition.slots.map(base),
        ...(definition.power.enabled ? { power: definition.power } : {}),
    };
}

/** Confere o plano e devolve { name, plan, definition } para a prévia. */
export function checkSystemPlan(plan) {
    if (!Array.isArray(plan?.attributes) || !plan.attributes.length) throw new Error('A resposta veio sem atributos. Tente de novo.');
    const definition = definitionFromPlan(plan);
    if (!definition.resources.length) throw new Error('A resposta veio sem recursos (como Vida). Tente de novo.');
    return { name: String(plan.name ?? '').trim() || 'Sistema da IA', plan, definition };
}

// ---------- poder e transformações ----------

const FORMS_FORMAT = `"transformations": [{
    "name": "...",
    "description": "what it looks like and what it does to the person, 1-2 sentences",
    "total": "change to the total power: x50, +1000, +30%, x2 +500, or empty",
    "values": { "value name": "+1" },
    "variable": false,
    "resource": "resource name or empty", "cost": 0, "upkeep": 0,
    "rounds": 0,
    "min": 0,
    "bonuses": [{ "target": "skill, attribute or stat name, or checks for every check", "value": 2 }],
    "after": { "name": "condition left when it ends, or empty", "value": -2, "rounds": 3 }
  }]`;
const FORMS_RULES = '"values" changes single values instead of the total (use it when values have a small scale, like 0 to 5). "variable" true only if the strength is chosen each time. "cost" is paid once, "upkeep" every combat round, "rounds" 0 means no limit, "min" is the base power it demands. Leave out what the user did not suggest: few forms need every field. Bonuses are small, from 1 to 5.';

/** mode "forms": só transformações para o poder atual. mode "power": o sistema de poder inteiro. */
export function buildPowerMessages({ definition, prompt, lore = '', mode }) {
    const names = list => list.map(item => item.name).join(', ') || 'none';
    const all = mode === 'power';
    return messages(
        `You design the power system of a role-play game: what measures how strong someone is, apart from attributes. ${all ? 'Create the whole power system the user asks for.' : 'Create the transformations the user asks for, for the existing power system.'} ${LANGUAGE}

Reply with ONLY one JSON object, no commentary, in this shape:
{
  ${all ? `"name": "Poder de Luta", "unit": "PDL or empty", "view": "number | chart | bars", "total": "sum | average | highest | none",
  "description": "how the narrator should use the difference of power, 1-3 sentences",
  "fields": [{ "name": "...", "max": 5, "description": "..." }],
  "tiers": [{ "name": "...", "min": 0 }],
  ` : ''}${FORMS_FORMAT}
}
${all ? '"max": null means no limit; "chart" needs 3 or more fields; "tiers" name a total from "min" up. Use "transformations": [] if the idea has none.\n' : ''}${FORMS_RULES}`,
        [
            `# What the user wants\n${prompt}`,
            `# Rules of the game\nResources: ${names(definition.resources)}\nAttributes: ${names(definition.attributes)}\nSkills: ${names(definition.skills)}\nStats: ${names(definition.stats)}`,
            all || !definition.power.enabled ? null : `# Current power system\n${JSON.stringify(powerInfo(definition.power))}`,
            lore ? `# World lore\n${lore}` : null,
        ],
    );
}

/** Limpa a resposta: o que não existe no sistema sai, e a prévia diz o que foi. */
export function checkPowerPlan(plan, definition, mode) {
    const all = mode === 'power';
    const problems = [];
    const source = all ? plan?.power ?? plan : definition.power;
    const power = normalizePower({ ...source, enabled: true, formList: [], transformations: [] });
    if (!power.fields.length) throw new Error('A resposta veio sem os valores do poder. Tente de novo.');
    const checks = [...definition.skills, ...definition.attributes, ...definition.stats];
    const list = Array.isArray(plan) ? plan : plan?.transformations ?? plan?.power?.transformations ?? plan?.forms ?? [];
    const cleaned = (Array.isArray(list) ? list : []).filter(item => item?.name).map(item => {
        const readable = (raw, where) => {
            if (parseEffect(raw) !== undefined) return raw;
            problems.push(`efeito "${raw}" de ${where}`);
            return null;
        };
        return {
            ...item,
            id: undefined,
            total: readable(item.total, item.name),
            values: Object.fromEntries(Object.entries(item.values ?? {}).filter(([name, raw]) => {
                const known = findByName(power.fields, name);
                if (!known) problems.push(`valor "${name}" de ${item.name}`);
                return known && readable(raw, `${item.name} (${name})`) !== null;
            }).map(([name, raw]) => [findByName(power.fields, name).id, raw])),
            resource: item.resource ? findByName(definition.resources, item.resource)?.name ?? '' : '',
            bonuses: (Array.isArray(item.bonuses) ? item.bonuses : []).flatMap(bonus => {
                if (/^(checks|all|todos)/i.test(String(bonus?.target ?? ''))) return [{ target: 'todos os testes', value: bonus.value }];
                const target = findByName(checks, bonus?.target);
                if (!target && bonus?.target) problems.push(`bônus em "${bonus.target}"`);
                return target ? [{ target: target.name, value: bonus.value }] : [];
            }),
        };
    });
    const forms = normalizeForms(cleaned, power.fields, { prefix: 'f-' });
    if (!all && !forms.length) throw new Error('A resposta veio sem transformações. Tente de novo.');
    return { power, forms, problems: [...new Set(problems)] };
}

// ---------- NPCs e criaturas ----------

const CREATURE_FORMAT = `Reply with ONLY one JSON object, no commentary, in this shape:
{
  "creatures": [
    {
      "name": "...",
      "role": "npc | ally | enemy | monster | boss",
      "threat": "weak | common | strong | elite | boss",
      "type": "short type: ferreiro, goblin batedor, lobo",
      "appearance": "overall look, 1 sentence",
      "body": [{ "name": "Cabelo", "description": "what it looks like, one short sentence" }],
      "personality": "how they act and speak, 1-2 sentences",
      "goal": "what they want",
      "secret": "hidden truth only the narrator knows (or empty)",
      "attitude": "hostil | desconfiado | neutro | amigável | aliado",
      "tags": ["1 to 3 short labels: village, faction, rank"],
      "traits": [{ "name": "characteristic name", "values": ["..."] }],
      "attributes": [{ "name": "attribute name", "score": 0 }],
      "skills": [{ "name": "skill name", "training": "training level name" }],
      "abilities": [{ "name": "...", "description": "...", "cost": 0, "cost_resource": "resource name", "check": "skill or attribute name", "effect": "2d6 or text", "effect_mode": "damage | heal | none" }],
      "items": [{ "name": "...", "kind": "weapon | armor | consumable | tool | other", "attack": "skill or attribute name", "damage": "1d8+2", "damage_type": "corte", "slot": "body slot name, \\"natural\\" for claws and fangs, or null", "bonus_target": "stat or skill name", "bonus_value": 0, "effect": "2d4+2", "value": 0, "description": "..." }],
      "money": 0
    }
  ]
}
"threat" already fills balanced attributes, life and defense: only list the attributes that should stand out from that. Every creature that can fight needs at least one weapon item (use slot "natural" for claws, fangs, tentacles). Use ONLY the attribute, skill, resource, stat, slot and training names given below.`;

export function buildCreatureMessages({ definition, prompt, count = 3, lore = '', existing = [], powers = [] }) {
    const names = list => list.map(item => item.name).join(', ') || '(none)';
    const { dice } = definition;
    const scale = dice.countMode === 'attribute' ? 'attributes go from 0 to 5 (number of dice)'
        : dice.attributeBonus === 'modifier' ? 'attributes go from 3 to 20, 10 is average'
            : `attributes start at ${definition.defaultScore}`;
    return messages(
        `You create NPCs and creatures for a role-play, with personality and hooks the narrator can use. Make them distinct from each other. ${LANGUAGE}\n\n${CREATURE_FORMAT}`,
        [
            `# What the user wants\n${prompt}`,
            `# How many\n${count}`,
            `# Rules in use\nAttributes: ${names(definition.attributes)} (${scale})\nSkills: ${names(definition.skills)}\nTraining levels: ${definition.trainingLevels.map(level => `${level.name} (+${level.bonus})`).join(', ') || '(none)'}\nResources: ${definition.resources.map(item => `${item.name} (typical max ${item.defaultMax})`).join(', ')}\nStats: ${names(definition.stats)}\nBody slots: ${names(definition.slots)}${definition.traits.length ? `\nCharacteristics ("traits"): ${definition.traits.map(trait => `${trait.name}${trait.options.length ? ` (e.g. ${trait.options.join(', ')})` : ''}`).join('; ')}` : '\nNo characteristics: leave "traits" out'}`,
            definition.power.enabled ? `# Power system\nAlso give every creature "power": [{ "name": "value name", "value": 0 }], plain numbers without separators, coherent with the ones below.\n${JSON.stringify(powerInfo(definition.power))}${powers.length ? `\nExisting characters: ${powers.join('; ')}` : ''}` : null,
            lore ? `# Lore\n${lore}` : null,
            existing.length ? `# Already existing (do not repeat)\n${existing.join(', ')}` : null,
        ],
    );
}

/** {"Força": 14} ou [{ name, score }] → lista. */
export function toList(value, valueKey) {
    if (Array.isArray(value)) return value.filter(item => item && typeof item === 'object');
    if (value && typeof value === 'object') {
        return Object.entries(value).map(([name, item]) => (item && typeof item === 'object' ? { name, ...item } : { name, [valueKey]: item }));
    }
    return [];
}

const DAMAGE = /^[\s\dd+\-a-zÀ-ÿ]+$/i;
export const isNumber = value => value !== null && value !== '' && Number.isFinite(Number(value));

/** known(lista, nome, rótulo) → o nome certo nas regras, ou null com um aviso. */
export function knownIn(report) {
    return (list, name, label) => {
        if (!name) return null;
        const found = findByName(list, name);
        if (!found) report(`${label} "${name}"`);
        return found?.name ?? null;
    };
}

const checksOf = definition => [...definition.skills, ...definition.attributes, ...definition.stats];

/** Uma habilidade da resposta da IA no formato do SystemService. */
export function cleanAbility(entry, definition, known) {
    return {
        name: entry.name,
        description: entry.description,
        cost: isNumber(entry.cost) ? Math.max(0, Math.trunc(Number(entry.cost))) : 0,
        costResource: findByName(definition.resources, entry.cost_resource)?.name,
        check: known(checksOf(definition), entry.check, 'teste'),
        effect: entry.effect,
        effectMode: entry.effect_mode,
        fields: toList(entry.fields, 'value').map(field => ({ name: findByName(definition.abilityFields, field.name)?.name, value: field.value })).filter(field => field.name),
    };
}

/** Um item da resposta da IA no formato do SystemService. */
export function cleanItem(entry, definition, known) {
    const kind = ITEM_KINDS[entry.kind] ? entry.kind : entry.damage ? 'weapon' : 'other';
    const result = { name: entry.name, description: entry.description, kind };
    if (isNumber(entry.quantity)) result.quantity = Math.max(1, Math.trunc(Number(entry.quantity)));
    if (isNumber(entry.value)) result.value = Math.max(0, Math.trunc(Number(entry.value)));
    if (String(entry.slot ?? '').toLowerCase() === 'natural') result.slot = 'natural';
    else if (entry.slot) result.slot = findByName(definition.slots, entry.slot)?.name ?? null;
    if (kind === 'weapon') {
        result.attack = known(checksOf(definition), entry.attack, 'teste') ?? attackCheckOf(definition)?.name ?? null;
        result.damage = entry.damage && DAMAGE.test(entry.damage) ? entry.damage : '1d6';
        result.damageType = entry.damage_type;
        result.range = entry.range;
    }
    if (entry.effect) Object.assign(result, { effect: entry.effect, effectMode: entry.effect_mode, effectResource: findByName(definition.resources, entry.effect_resource)?.name });
    const target = entry.bonus_target ? findByName([...definition.stats, ...definition.skills], entry.bonus_target) : null;
    if (target && isNumber(entry.bonus_value)) Object.assign(result, { bonusTarget: target.name, bonusValue: Math.min(50, Math.max(-50, Number(entry.bonus_value))) });
    return result;
}

/**
 * Transforma a resposta da IA em entradas para SystemService.createSheet / BestiaryService.create. O que
 * não existir nas regras é descartado (com um aviso), em vez de derrubar a criatura inteira.
 */
export function creaturesFromPlan(plan, definition) {
    const raw = Array.isArray(plan?.creatures) ? plan.creatures : Array.isArray(plan?.npcs) ? plan.npcs : plan?.name ? [plan] : [];
    const problems = [];
    const creatures = raw.filter(item => item && typeof item.name === 'string' && item.name.trim()).slice(0, 20).map(item => {
        const skip = what => { problems.push(`${item.name}: ${what} não existe nas suas regras, ignorei.`); return null; };
        const known = knownIn(skip);
        const input = { name: item.name.trim(), role: parseRole(item.role) ?? 'npc', threat: parseThreat(item.threat) ?? 'common' };
        for (const field of PROFILE_FIELDS) if (item[field]) input[field] = String(item[field]);
        if (item.attitude) input.attitude = String(item.attitude);
        if (item.notes) input.notes = String(item.notes);
        if (item.tags) input.tags = splitList(item.tags);
        const traits = toList(item.traits, 'values').filter(entry => entry.name);
        if (traits.length) input.traits = traits.map(entry => ({ name: entry.name, values: splitList(entry.values ?? entry.value) }));
        const body = readBody(item.body);
        if (body.length) input.body = body;
        if (isNumber(item.money) && Number(item.money) > 0) input.money = Math.trunc(Number(item.money));

        input.attributes = toList(item.attributes, 'score')
            .map(entry => ({ name: known(definition.attributes, entry.name, 'atributo'), score: Number(entry.score ?? entry.value) }))
            .filter(entry => entry.name && Number.isFinite(entry.score)).map(entry => ({ ...entry, score: Math.min(99, Math.max(0, entry.score)) }));
        input.skills = toList(item.skills, 'training').map(entry => {
            const result = { name: known(definition.skills, entry.name, 'perícia') };
            const training = typeof entry.training === 'string' ? findByName(definition.trainingLevels, entry.training) : null;
            if (training) result.training = training.name;
            if (isNumber(entry.bonus)) result.bonus = Math.min(50, Math.max(-50, Number(entry.bonus)));
            return result;
        }).filter(entry => entry.name && (entry.training || entry.bonus !== undefined));

        // Um valor de cada vez: se um não servir, os outros continuam.
        if (definition.power?.enabled) {
            const entries = typeof item.power === 'object' && item.power ? toList(item.power, 'value') : item.power !== undefined ? [{ value: item.power }] : [];
            input.power = entries.filter(entry => {
                try {
                    changePower(definition.power, null, { changes: [entry] });
                    return true;
                } catch {
                    return Boolean(skip(`valor de poder "${entry.name ?? entry.value}"`));
                }
            });
        }
        input.abilities = toList(item.abilities, 'description').filter(entry => entry.name).slice(0, 20).map(entry => cleanAbility(entry, definition, known));
        input.items = toList(item.items, 'description').filter(entry => entry.name).slice(0, 30).map(entry => cleanItem(entry, definition, known));
        return input;
    });
    if (!creatures.length) throw new Error('A resposta veio sem criaturas. Tente de novo.');
    return { creatures, problems: [...new Set(problems)] };
}

/** "Goblin Batedor: Monstro · Fraco · 1 ataque, 2 habilidades" */
export function creatureSummary(input) {
    const parts = [ROLES[input.role]?.label, THREATS[input.threat]?.label, input.type].filter(Boolean);
    const counts = [
        input.items?.length ? `${input.items.length} ite${input.items.length === 1 ? 'm' : 'ns'}` : null,
        input.abilities?.length ? `${input.abilities.length} habilidade${input.abilities.length === 1 ? '' : 's'}` : null,
    ].filter(Boolean).join(', ');
    const power = (input.power ?? []).map(entry => `${entry.name ? `${entry.name} ` : 'poder '}${formatPower(parsePowerNumber(entry.value))}`).join(', ');
    return [...parts, power, counts].filter(Boolean).join(' · ');
}
