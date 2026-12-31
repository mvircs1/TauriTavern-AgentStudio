// O que a IA lê quando uma ferramenta responde. Os serviços devolvem objetos (o painel e os testes usam);
// para a IA eles viram texto curto. JSON repete o nome de cada campo em cada linha e gasta de duas a quatro
// vezes mais contexto para dizer o mesmo.

import { FALLBACK_TEMPLATE } from './lorebook.js';
import { LOG_PREFIX } from './util.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isEmpty = value => value === undefined || value === null || value === ''
    || (Array.isArray(value) && !value.length) || (isObject(value) && !Object.values(value).some(item => !isEmpty(item)));
const lines = (...items) => items.flat().filter(item => !isEmpty(item)).join('\n');

/** Um valor numa linha só: listas com vírgula, objetos como "Nome (campo: valor; campo: valor)". */
function inline(value) {
    if (Array.isArray(value)) return value.filter(item => !isEmpty(item)).map(inline).join(value.some(item => /,/.test(inline(item))) ? '; ' : ', ');
    if (!isObject(value)) return String(value);
    const { name, title, ...rest } = value;
    const head = name ?? title;
    if (name !== undefined && title !== undefined) rest.title = title;
    const details = Object.entries(rest).filter(([, item]) => !isEmpty(item)).map(([key, item]) => `${key}: ${inline(item)}`).join('; ');
    if (isEmpty(head)) return details;
    return details ? `${head} (${details})` : String(head);
}

const indent = text => text.split('\n').map(line => `  ${line}`).join('\n');

/** Qualquer objeto em texto: uma linha por campo, sem os vazios. */
export function toText(value) {
    if (!isObject(value)) return isEmpty(value) ? 'none' : inline(value);
    return Object.entries(value).map(([key, item]) => {
        if (Array.isArray(item) && !item.length) return `${key}: none`;
        if (isEmpty(item)) return '';
        const flat = inline(item);
        if (!flat.includes('\n') && (!isObject(item) || flat.length <= 160) && !(Array.isArray(item) && (item.some(isObject) || flat.length > 200))) return `${key}: ${flat}`;
        if (Array.isArray(item)) return `${key}:\n${item.map(entry => `- ${inline(entry)}`).join('\n')}`;
        if (isObject(item)) return `${key}:\n${indent(toText(item))}`;
        return `${key}:\n${flat}`;
    }).filter(Boolean).join('\n');
}

const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

// ---------- fichas ----------

const signed = value => (value >= 0 ? `+${value}` : String(value));
const cleanDice = roll => String(roll).replace(/^1d20(?=[+-]|$)/, '') || '+0';

function itemText(item) {
    const { name, quantity, description, type, attack_with: attack, ...rest } = item;
    const parts = [type, attack ? `attack ${attack}` : null, ...Object.entries(rest).filter(([, value]) => !isEmpty(value)).map(([key, value]) => (key === 'damage' || key === 'range' ? `${key} ${value}` : `${key}: ${inline(value)}`)), description];
    const details = parts.filter(Boolean).join('; ');
    return `${name}${quantity > 1 ? ` x${quantity}` : ''}${details ? ` (${details})` : ''}`;
}

function abilityText(ability) {
    const { name, description, cost, check, effect, effect_mode: mode, ...fields } = ability;
    const parts = [cost ? `cost ${cost}` : null, check ? `check ${check}` : null, effect ? `effect ${effect}${mode ? ` ${mode}` : ''}` : null, ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`), description];
    return `${name}${parts.some(Boolean) ? ` (${parts.filter(Boolean).join('; ')})` : ''}`;
}

/** Cada parte da ficha numa linha. */
const SHEET_PARTS = {
    head: s => [s.name, `(${[s.kind === 'player' ? 'player' : s.role, s.threat, s.type, s.location === 'lorebook' ? `lorebook ${s.linked_lorebook_entry?.book} #${s.linked_lorebook_entry?.uid}` : null, s.down ? 'DOWN' : null].filter(Boolean).join(', ')})`].join(' '),
    description: s => s.description && `Description: ${s.description}`,
    appearance: s => s.appearance && `Appearance: ${s.appearance}`,
    body: s => s.body && `Body: ${s.body}`,
    personality: s => s.personality && `Personality: ${s.personality}`,
    goal: s => s.goal && `Goal: ${s.goal}`,
    secret: s => s.secret_gm_only && `Secret (narrator only): ${s.secret_gm_only}`,
    tags: s => s.tags && `Tags: ${s.tags}`,
    traits: s => s.traits,
    attitude: s => s.attitude_to_player && `Attitude to the player: ${s.attitude_to_player}`,
    resources: s => inline(s.resources.map(r => `${r.name} ${r.current}/${r.max}`)),
    stats: s => inline(s.stats.map(stat => `${stat.name} ${stat.total}${stat.is_defense ? ' (DC to hit)' : ''}`)),
    power: s => s.power && `Power: ${s.power}`,
    transformations: s => s.transformations && `Transformations: ${s.transformations.join('; ')}`,
    attributes: s => s.attributes.length && `Attributes: ${inline(s.attributes.map(a => `${a.name} ${a.score}${a.mod ? ` (${a.mod})` : ''}`))}`,
    skills: s => s.skills.length && `Skills: ${inline(s.skills.map(k => `${k.name} ${cleanDice(k.roll)}${k.training ? ` [${k.training.replace(/ \([^)]*\)$/, '')}]` : ''}`))}`,
    abilities: s => s.abilities.length && `Abilities:\n${s.abilities.map(a => `- ${abilityText(a)}`).join('\n')}`,
    natural: s => s.natural_attacks && `Natural attacks: ${s.natural_attacks.map(itemText).join(', ')}`,
    equipment: s => Object.keys(s.equipment).length && `Equipped: ${Object.entries(s.equipment).map(([slot, items]) => `${slot}: ${items.map(itemText).join(', ')}`).join('; ')}`,
    backpack: s => s.backpack.length && `Backpack: ${s.backpack.map(itemText).join(', ')}`,
    conditions: s => s.conditions && `Conditions: ${inline(s.conditions)}`,
    money: s => !/^0 /.test(s.money) && `Money: ${s.money}`,
    notes: s => s.notes && `Notes: ${s.notes}`,
};
const ALL_PARTS = Object.keys(SHEET_PARTS);

export function sheetText(sheet, parts = ALL_PARTS) {
    return lines(parts.map(part => SHEET_PARTS[part](sheet) || ''));
}

/** Que partes mostrar depois de mudar cada argumento. O resto da ficha a IA já conhece ou pode ler. */
const CHANGED_PARTS = {
    threat: ['resources', 'stats', 'attributes', 'skills', 'natural'], attributes: ['attributes', 'stats'], skills: ['skills'], stats: ['stats'],
    resources: ['resources'], power: ['power'], power_shown: ['power'], power_form: ['power'], power_multiplier: ['power'],
    tags: ['tags'], traits: ['traits'], body: ['body'], attitude: ['attitude'],
};

function updatedText(args, sheet) {
    const given = Object.keys(args).filter(key => key !== 'sheet' && args[key] !== undefined);
    const shown = new Set(given.flatMap(key => CHANGED_PARTS[key] ?? []));
    return lines(`Updated ${sheet.name}: ${given.join(', ') || 'nothing'}.`, sheet.read_this, sheetText(sheet, ALL_PARTS.filter(part => shown.has(part))), sheet.note);
}

function createdText(args, sheet) {
    const names = Array.isArray(sheet.created) ? sheet.created.join(', ') : sheet.name;
    return lines(
        `Created ${names}${Array.isArray(sheet.created) && sheet.created.length > 1 ? ' (all equal)' : ''}. ${SHEET_PARTS.head(sheet).slice(sheet.name.length + 1)}`,
        sheetText(sheet, ['resources', 'stats', 'power', 'attributes', 'abilities', 'natural', 'equipment']),
        /All copies are equal/.test(sheet.note ?? '') ? '' : sheet.note,
    );
}

function sheetListText(args, { chat_available: hasChat, sheets }) {
    const count = name => sheets.filter(sheet => sheet.name === name).length;
    return lines(hasChat ? '' : 'No chat is open: only sheets of active lorebooks appear.', sheets.length ? sheets.map(sheet => {
        const parts = [sheet.resources, sheet.defense, sheet.power, sheet.conditions && `conditions: ${sheet.conditions}`, sheet.money, sheet.attitude && `attitude: ${sheet.attitude}`,
            sheet.tags && `tags: ${sheet.tags}`, sheet.traits, sheet.abilities && `abilities: ${sheet.abilities}`];
        // O id só serve para separar fichas com o mesmo nome.
        return `- ${SHEET_PARTS.head(sheet)}${count(sheet.name) > 1 ? ` [id ${sheet.id}]` : ''}: ${parts.filter(Boolean).join(' · ')}`;
    }) : 'No sheets found.');
}

function systemText(args, info) {
    const described = list => list.map(item => `- ${item.name}${item.attribute ? ` (${item.attribute})` : ''}${item.description ? `: ${item.description}` : ''}`);
    const section = (title, list, format = described) => (list?.length ? `${title}:\n${format(list).join('\n')}` : '');
    return lines(
        info.rules && `Rules: ${info.rules}`,
        info.default_score !== undefined && `Default attribute score: ${info.default_score}`,
        section('Attributes', info.attributes),
        section('Skills (attribute)', info.skills),
        info.training_levels?.length ? `Training levels: ${info.training_levels.map(level => `${level.name} ${signed(level.bonus)}`).join(', ')}` : '',
        section('Resources', info.resources, list => list.map(item => `- ${item.name} (usual maximum ${item.default_max})${item.description ? `: ${item.description}` : ''}`)),
        section('Stats', info.stats, list => list.map(item => `- ${item.name} = ${item.formula.replace(' + sheet bonus + equipped items', '')}${item.is_defense ? ' [DC to hit]' : ''}${item.description ? `: ${item.description}` : ''}`)),
        info.stats?.length ? '(stats also add sheet and item bonuses)' : '',
        section('Characteristics every sheet has', info.characteristics, list => list.map(item => `- ${item.name}${item.description ? `: ${item.description}` : ''}${item.suggestions ? ` [e.g. ${item.suggestions}]` : ''}`)),
        info.power_system && `Power system:\n${indent(toText(info.power_system))}`,
        section('Ability fields', info.ability_fields),
        info.body_slots?.length ? `Body slots: ${info.body_slots.map(slot => slot.name).join(', ')}` : '',
        info.currency && `Currency: ${info.currency}`,
    );
}

// ---------- resultados de dados e de combate ----------

/** Uma rolagem: a frase final e a conta. O resto do objeto repete isso. */
const rollText = (args, result) => lines(result.read_this, (result.math ?? '') && `Math: ${result.math}`, result.opposed_by && `${result.opposed_by.sheet}: ${result.opposed_by.math}`, result.note);

/** Ataque, item ou habilidade: a história já tem tudo; a conta do teste e do dano vem junto. */
function useText(args, result) {
    const check = result.attack ?? result.check;
    const roll = result.damage?.detail ?? result.effect?.detail;
    return lines(result.read_this, check?.math && `Check: ${check.math}`, roll && `Dice: ${roll}`, result.note ?? check?.note);
}

const storyText = (args, result) => lines(result.read_this, result.note);

function combatText(args, result) {
    if (!result.active) return lines(result.ended_after_rounds ? `Combat ended after ${result.ended_after_rounds} round(s).` : 'There is no combat going on.', toText(without(result, 'active', 'ended_after_rounds')));
    return lines(
        result.read_this ?? `Round ${result.round}: it is ${result.turn_of}'s turn.`,
        `Order: ${result.order.join(', ')}`,
        toText(without(result, 'read_this', 'active', 'round', 'turn_of', 'next_up', 'order', 'initiative_rolls', 'note')),
        result.note,
    );
}

// ---------- arquivos e lorebooks ----------

function fileText(args, result) {
    const more = result.next_start_line ? `; continue with start_line ${result.next_start_line}${result.next_start_char ? ` and start_char ${result.next_start_char}` : ''}` : '';
    const part = result.start_line > 1 || more ? `lines ${result.start_line}-${result.end_line} of ${result.total_lines}${more}` : `${result.total_lines} lines`;
    return `${result.path} (${part})\n---\n${result.content}`;
}

function filesText(args, result) {
    return lines(
        `${result.folder}: ${result.total_files} file(s), ${result.total_folders} folder(s)${result.truncated ? ' (list cut: pass a folder or a bigger limit)' : ''}`,
        result.folders.map(folder => `${folder}/`),
        result.files.map(file => `${file.path} (${file.size} chars${file.updated ? `, ${String(file.updated).slice(0, 10)}` : ''})`),
    );
}

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function loreText(args, result) {
    const full = Boolean(result.entries[0] && 'content' in result.entries[0]);
    const entries = result.entries.map(entry => {
        if (!full) {
            const flags = [entry.constant ? 'constant' : null, entry.disabled ? 'DISABLED' : null, entry.position, entry.depth !== undefined ? `depth ${entry.depth}` : null, entry.order !== 100 ? `order ${entry.order}` : null, `${entry.content_chars} chars`].filter(value => !isEmpty(value)).join(', ');
            return `#${entry.uid} ${entry.title || '(no title)'} [${flags}]${entry.keys.length ? ` keys: ${entry.keys.join(', ')}` : ''}${entry.secondary_keys ? ` / ${entry.secondary_keys.join(', ')}` : ''}\n  ${entry.preview.replace(/\s*\n\s*/g, ' ')}`;
        }
        const { uid, comment, content, position_name: positionName, ...fields } = entry;
        const changed = Object.entries(fields).filter(([key, value]) => !isEmpty(value) && !sameValue(value, FALLBACK_TEMPLATE[key]));
        return lines(`#${uid} ${comment || '(no title)'}`, changed.map(([key, value]) => `${key}: ${inline(value)}${key === 'position' && positionName ? ` (${positionName})` : ''}`), `content:\n${content}`);
    });
    return lines(
        `${result.book}: ${result.total_entries} entries${result.next_offset ? `; next page: offset ${result.next_offset}` : ''}${full ? ' (fields not shown have their default value)' : ''}`,
        entries.join(full ? '\n\n' : '\n'),
        toText(without(result, 'book', 'total_entries', 'entries', 'offset', 'next_offset')).replace(/^none$/, ''),
    );
}

const FORMATS = {
    system_info: systemText,
    sheet_list: sheetListText,
    sheet_read: (args, result) => sheetText(result),
    sheet_create: createdText,
    sheet_update: updatedText,
    sheet_resource: (args, r) => lines(`${r.resource} of ${r.sheet}: ${r.before} → ${r.after}/${r.max}`, r.note),
    sheet_ability: (args, r) => `${r.sheet}: ${r.action} ${isObject(r.ability) ? abilityText(r.ability) : r.ability}`,
    sheet_item: (args, r) => (r.read_this ? storyText(args, r) : `${r.sheet}: ${r.action} ${isObject(r.item) ? itemText(r.item) : r.item}`),
    system_roll: rollText,
    roll_dice: storyText,
    item_use: useText,
    ability_use: useText,
    transform: storyText,
    sheet_money: storyText,
    sheet_rest: storyText,
    combat: combatText,
    bestiary: (args, result) => (result.sheet ? createdText(args, { ...result.sheet, created: result.created }) : result.skills ? sheetText(result) : toText(without(result, 'id'))),
    studio_read: fileText,
    studio_list: filesText,
    lorebook_read: loreText,
};

/** Texto que a IA recebe. Se algo der errado aqui, ela recebe o objeto como antes. */
export function resultForModel(name, args, result) {
    if (!isObject(result)) return result;
    try {
        const text = FORMATS[name] ? FORMATS[name](args, result) : toText(without(result, 'summary'));
        return text || 'Done.';
    } catch (error) {
        console.warn(LOG_PREFIX, `Não consegui resumir a resposta de ${name}`, error);
        return result;
    }
}
