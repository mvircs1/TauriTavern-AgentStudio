// Ferramentas que o modo Agent do TauriTavern pode chamar, e o registro delas via
// window.__TAURITAVERN__.api.agent.tools (TauriTavern 2.4.0+).
//
// Os schemas usam só type/description/properties/required/items/enum (de strings), para funcionar
// com qualquer provedor (alguns, como o Gemini, recusam "default", "minimum", tipos em array etc.).
//
// Eles também são rasos de propósito: quanto mais objetos aninhados, mais a IA monta JSON quebrado, e
// aí o provedor derruba a run inteira. Listas viram texto curto (arg-text.js). O formato completo
// continua aceito: fica em "accepts", que só serve para converter os tipos.

import { readConnections, readLoreRefs, readNumbers, readPairs, readParticipant, readPower, readResources, readSkills } from './arg-text.js';
import { parseThreat } from './creature.js';
import { isBaseForm } from './power-forms.js';
import { parsePowerNumber } from './power-number.js';
import { deepNormalizeStrings, EXTENSION_ID, errorMessage, foldText, LOG_PREFIX } from './util.js';

export const STUDIO_PROFILE_ID = 'agent-studio-writer';
const BASE_PROFILE_ID = 'default-writer';

export const TOOL_GROUPS = Object.freeze({
    studio: 'studioTools',
    loreRead: 'loreReadTools',
    loreWrite: 'loreWriteTools',
    system: 'systemTools',
    map: 'mapTools',
    campaign: 'campaignTools',
});

const EXAMPLES = Object.freeze({
    attributes: '"Força 14, Destreza 12"',
    skills: '"Luta: Veterano, Furtividade: Treinado +2, Percepção: +1"',
    resources: '"Vida 30, Mana 10"',
    stats: '"Defesa +2"',
    fields: '"Alcance: 9 m; Duração: 1 cena"',
    residents: '"Mira: taverneira; Bento: guarda da porta"',
    connections: '"Rua do Mercado: porta da frente; Porão: alçapão (locked)"',
    otherFields: '"sticky: 3; cooldown: 5"',
});

const PLACE_PARAM = { type: 'string', description: 'Place name or path like "Solenne/Taverna do Corvo".' };
const RESIDENT_LIST = {
    type: 'array',
    description: 'NPCs without a sheet who live/work here (bartender, guards...).',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'NPC name.' },
            description: { type: 'string', description: 'Role in a few words.' },
        },
        required: ['name'],
    },
};
const LORE_REFS = {
    type: 'array',
    description: 'Lorebook entries about this place: they are activated only while the player is here.',
    items: {
        type: 'object',
        properties: {
            book: { type: 'string', description: 'Lorebook name.' },
            uid: { type: 'integer', description: 'Entry uid.' },
        },
        required: ['book', 'uid'],
    },
};

const CONNECTION_LIST = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            place: { type: 'string' },
            description: { type: 'string' },
            two_way: { type: 'boolean' },
            locked: { type: 'boolean' },
            hidden: { type: 'boolean' },
        },
    },
};

const SHEET_PARAM = { type: 'string', description: 'Sheet name or id (from sheet_list). Omit for the player\'s sheet.' };
const ATTRIBUTE_VALUES = {
    type: 'array',
    description: 'Attribute scores to set.',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Attribute name (as in system_info).' },
            score: { type: 'integer', description: 'Score; 10 is average (modifier +0).' },
        },
        required: ['name', 'score'],
    },
};
const SKILL_VALUES = {
    type: 'array',
    description: 'Skill changes: training level (from system_info "training_levels", or "none") and/or an extra free modifier added on top.',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Skill name (as in system_info).' },
            training: { type: 'string', description: 'Training level name, e.g. "Treinado", "Veterano", "Especialista", or "none".' },
            bonus: { type: 'integer', description: 'Extra free modifier (items, blessings, lasting circumstances).' },
        },
        required: ['name'],
    },
};
const RESOURCE_VALUES = {
    type: 'array',
    description: 'Resource values to set (e.g. raise max Vida).',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Resource name (e.g. Vida, Mana).' },
            max: { type: 'integer', description: 'New maximum.' },
            current: { type: 'integer', description: 'New current value (kept between 0 and max).' },
        },
        required: ['name'],
    },
};
const STAT_VALUES = {
    type: 'array',
    description: 'Stat bonuses to set (e.g. armor adds to Defesa: [{"name": "Defesa", "bonus": 2}]).',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Stat name (as in system_info), e.g. "Defesa".' },
            bonus: { type: 'integer', description: 'Bonus added to the stat (armor, shield, items).' },
        },
        required: ['name', 'bonus'],
    },
};
const POWER_VALUES = {
    type: 'array',
    description: 'How strong they really are, in the user\'s power system (system_info "power_system"). One entry per value, e.g. [{"name": "Poder de Luta", "value": 9000}]. Omit if the user has no power system. Set it for whoever matters in a fight, coherent with the others in the game state, and update it when they grow stronger or weaker.',
    items: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Value name. Optional when the system has only one.' },
            // Sem tipo: "+500" muda o valor atual, e virar número tiraria o sinal.
            value: { description: 'Plain number, without thousands separators.' },
        },
        required: ['value'],
    },
};
const POWER_PROPERTIES = {
    power: { type: 'string', description: 'How strong they really are, in the user\'s power system (system_info "power_system"): "9000", or one number per value like "Ninjutsu 4, Taijutsu 3.5". "+500", "+10%" and "Ninjutsu +1" change the current value (training, new power). Omit if the user has no power system. Keep it coherent with the others in the game state.' },
    power_shown: { type: 'string', description: 'Power they appear to have while hiding the real one, e.g. "5". "none" stops hiding.' },
};
const ABILITY_PROPERTIES = {
    name: { type: 'string', description: 'Ability name (spell, power, technique, attack).' },
    description: { type: 'string', description: 'What it does, in a few sentences.' },
    cost: { type: 'integer', description: 'Resource cost per use (0 = free).' },
    cost_resource: { type: 'string', description: 'Resource paid, e.g. "Mana" (default Mana).' },
    check: { type: 'string', description: 'Skill, attribute or stat rolled to hit/succeed (e.g. "Arcanismo", "Força"). Omit if it always works.' },
    effect: { type: 'string', description: 'Effect: dice like "2d6+FOR" or "1d8+2" (rolled on use), or plain text.' },
    effect_mode: { type: 'string', enum: ['none', 'damage', 'heal'], description: 'What the effect does when used: "damage" subtracts it from the target\'s Vida on a hit, "heal" restores, "none" only rolls (default).' },
    fields: {
        type: 'array',
        description: 'Extra fields defined by the user (see system_info section "abilities"), e.g. Alcance, Duração, Recarga.',
        items: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Field name, e.g. "Alcance".' },
                value: { type: 'string', description: 'Field value, e.g. "9 m".' },
            },
            required: ['name', 'value'],
        },
    },
};
const ABILITY_LIST = {
    type: 'array',
    description: 'Abilities of this character.',
    items: { type: 'object', properties: ABILITY_PROPERTIES, required: ['name'] },
};

const ROLE_PARAM = { type: 'string', enum: ['npc', 'ally', 'enemy', 'monster', 'boss'], description: 'Role in the story. "ally" = companion of the player (its Vida goes into the game state); enemy/monster/boss are hostile.' };
/** Listas completas que as ferramentas de ficha continuam aceitando no lugar do texto curto. */
const SHEET_ACCEPTS = {
    power: POWER_VALUES,
    attributes: ATTRIBUTE_VALUES,
    skills: SKILL_VALUES,
    resources: RESOURCE_VALUES,
    stats: STAT_VALUES,
};
const THREAT_PARAM = { type: 'string', enum: ['weak', 'common', 'strong', 'elite', 'boss'], description: 'Power level. Fills attributes, Vida, Defesa and a basic attack balanced for the user\'s system, so you do not have to invent numbers. Values you also pass win over it.' };
/** Quem é o NPC: vale para criar e editar fichas. */
const PROFILE_PROPERTIES = {
    type: { type: 'string', description: 'Short type: "goblin batedor", "ferreiro", "lobo".' },
    appearance: { type: 'string', description: 'What others see.' },
    personality: { type: 'string', description: 'How they act and speak.' },
    goal: { type: 'string', description: 'What they want.' },
    secret: { type: 'string', description: 'Narrator-only truth about them. Never reveal it directly.' },
};
const ITEM_PROPERTIES = {
    name: { type: 'string', description: 'Item name (add) or new name (update).' },
    description: { type: 'string', description: 'What it is / does.' },
    quantity: { type: 'integer', description: 'Exact quantity (default 1 when adding).' },
    slot: { type: 'string', description: 'Body slot to equip it on (e.g. "Torso", "Mão principal"), "mochila" for the backpack, or "natural" for claws, fangs and other body weapons.' },
    bonus_target: { type: 'string', description: 'Stat or skill the item improves while equipped, e.g. "Defesa" or "Pontaria".' },
    bonus_value: { type: 'integer', description: 'Size of that bonus, e.g. 2. Use 0 to remove the bonus.' },
    kind: { type: 'string', enum: ['weapon', 'armor', 'consumable', 'tool', 'other'], description: 'Item type.' },
    attack: { type: 'string', description: 'Weapon: skill or attribute rolled to hit, e.g. "Luta", "Pontaria", "Força".' },
    damage: { type: 'string', description: 'Weapon: damage dice, e.g. "1d8+FOR", "3d6", "2d6+2".' },
    damage_type: { type: 'string', description: 'Weapon: e.g. "corte", "perfuração", "fogo".' },
    range: { type: 'string', description: 'Weapon: e.g. "corpo a corpo", "30 m".' },
    critical: { type: 'string', description: 'Weapon: critical range and multiplier, e.g. "19", "x3", "19/x3". Default 20/x2.' },
    effect: { type: 'string', description: 'Effect when used: dice like "2d4+2" (applied to a resource) or a short text.' },
    effect_resource: { type: 'string', description: 'Resource the effect changes (default: the first one, usually Vida), e.g. "Mana".' },
    effect_mode: { type: 'string', enum: ['heal', 'damage', 'none'], description: '"heal" adds (default), "damage" subtracts (bombs, poison), "none" only rolls/describes.' },
    value: { type: 'integer', description: 'Price in the user\'s currency (for shops and loot).' },
};
const ITEM_LIST = {
    type: 'array',
    description: 'Items this character carries (same fields as sheet_item).',
    items: { type: 'object', properties: ITEM_PROPERTIES, required: ['name'] },
};

function itemInput(args) {
    return {
        name: args.name,
        description: args.description,
        quantity: args.quantity,
        slot: args.slot,
        bonusTarget: args.bonus_target,
        bonusValue: args.bonus_value,
        kind: args.kind,
        attack: args.attack,
        damage: args.damage,
        damageType: args.damage_type,
        range: args.range,
        crit: args.critical,
        effect: args.effect,
        effectResource: args.effect_resource,
        effectMode: args.effect_mode,
        value: args.value,
    };
}

function powerInput(args) {
    return { power: args.power, powerShown: args.power_shown };
}

/** "9000", {"Ninjutsu": 4} ou [{name, value: "9.000"}] → lista com números de verdade. */
function fixPower(input) {
    if (input.threat === undefined && typeof input.power === 'string' && parseThreat(input.power)) {
        input.threat = input.power;
        delete input.power;
    }
    const power = readPower(input.power);
    if (power === undefined || power === null) {
        delete input.power;
        return;
    }
    let list = power;
    if (typeof list !== 'object') list = [{ value: list }];
    else if (!Array.isArray(list)) list = 'value' in list ? [list] : Object.entries(list).map(([name, value]) => ({ name, value }));
    input.power = list.map(item => (item && typeof item === 'object' ? { ...item, value: parsePowerNumber(item.value) ?? item.value } : { value: parsePowerNumber(item) ?? item }));
}

function profileInput(args) {
    return Object.fromEntries(Object.keys(PROFILE_PROPERTIES).map(field => [field, args[field]]));
}

/** Campos de sheet_update no formato do serviço. */
function sheetChanges(args, context) {
    return {
        name: args.name,
        notes: args.notes,
        role: args.role,
        threat: args.threat,
        ...powerInput(args),
        ...profileInput(args),
        attitude: args.attitude,
        attributes: args.attributes,
        skills: args.skills,
        stats: args.stats,
        resources: args.resources,
        linkLorebook: args.link_lorebook,
        unlinkLorebook: args.unlink_lorebook === true,
        runId: context.runId,
    };
}

/** Converte uma habilidade vinda do modelo (snake_case) para o formato do serviço. */
function abilityInput(args) {
    return {
        name: args.name,
        description: args.description,
        cost: args.cost,
        costResource: args.cost_resource,
        check: args.check,
        effect: args.effect,
        effectMode: args.effect_mode,
        fields: args.fields,
    };
}

/** Só alguns campos de um conjunto (o resto continua aceito, mas não ocupa o schema). */
const pick = (properties, names) => Object.fromEntries(names.map(name => [name, properties[name]]));

const ATTRIBUTES_TEXT = { type: 'string', description: `Attribute scores to set, e.g. ${EXAMPLES.attributes}. 10 is average (modifier +0).` };
const SKILLS_TEXT = { type: 'string', description: `Skill training level and/or extra bonus, e.g. ${EXAMPLES.skills}. "none" removes the training. Levels are in system_info.` };
const RESOURCES_TEXT = { type: 'string', description: `Resource maximums to set, e.g. ${EXAMPLES.resources}. "Vida 12/30" also sets the current value.` };
const STATS_TEXT = { type: 'string', description: `Stat bonuses to set, e.g. ${EXAMPLES.stats}.` };
const LORE_LINK_TEXT = { type: 'string', description: 'Lorebook entry of this character, as "Lorebook name #uid". A linked sheet persists outside this chat and appears in every chat where that lorebook is active.' };
const LORE_REFS_TEXT = { type: 'string', description: 'Lorebook entries about this place, as "Lorebook name #3; Lorebook name #7". They activate only while the player is here.' };
const RESIDENTS_TEXT = { type: 'string', description: `NPCs without a sheet who live/work here, e.g. ${EXAMPLES.residents}.` };
const ABILITY_FIELDS_TEXT = { type: 'string', description: `The user's extra fields (system_info section "abilities"), e.g. ${EXAMPLES.fields}.` };

const LORE_LINK = {
    type: 'object',
    description: 'Lorebook entry of this character. A linked sheet persists outside this chat and appears in every chat where that lorebook is active.',
    properties: {
        book: { type: 'string', description: 'Lorebook name.' },
        uid: { type: 'integer', description: 'Entry uid (from lorebook_read or lorebook_search).' },
    },
    required: ['book', 'uid'],
};

const ENTRY_FIELDS_SCHEMA = {
    type: 'object',
    description: 'Lorebook entry fields. Omitted fields keep their current/default values.',
    properties: {
        comment: { type: 'string', description: 'Entry title/memo shown to the user in the editor (not sent to the model).' },
        content: { type: 'string', description: 'The text inserted into the prompt when the entry activates.' },
        key: { type: 'array', items: { type: 'string' }, description: 'Primary trigger keywords. Case-insensitive by default. A regex can be written as "/pattern/flags".' },
        keysecondary: { type: 'array', items: { type: 'string' }, description: 'Optional secondary keywords, combined with the primary ones according to selectiveLogic.' },
        selective: { type: 'boolean', description: 'Use secondary keywords (default true; only matters when keysecondary is not empty).' },
        selectiveLogic: { type: 'integer', description: 'How secondary keys combine: 0 = AND ANY (default), 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL.' },
        constant: { type: 'boolean', description: 'Always active, regardless of keywords.' },
        disable: { type: 'boolean', description: 'Disable the entry without deleting it.' },
        position: { type: 'integer', description: 'Where the content is inserted: 0 = before character definitions (default), 1 = after character definitions, 2 = top of Author\'s Note, 3 = bottom of Author\'s Note, 4 = inside the chat at "depth" (with "role"), 5 = top of example messages, 6 = bottom of example messages, 7 = outlet (only through the {{outlet::outletName}} macro).' },
        depth: { type: 'integer', description: 'Only for position 4: how many messages from the end of the chat (0 = after the last message). Default 4.' },
        role: { type: 'integer', description: 'Only for position 4: 0 = system (default), 1 = user, 2 = assistant.' },
        order: { type: 'integer', description: 'Insertion order among active entries; higher numbers are inserted later (closer to the end of the prompt). Default 100.' },
        probability: { type: 'integer', description: 'Chance (0-100) that the entry is inserted when triggered. Default 100.' },
        useProbability: { type: 'boolean', description: 'Whether "probability" is applied. Default true.' },
        group: { type: 'string', description: 'Inclusion group name(s), comma-separated. Only one entry of a group is inserted per generation.' },
        groupOverride: { type: 'boolean', description: 'Prioritize this entry inside its group (by order).' },
        groupWeight: { type: 'integer', description: 'Weight inside the group for random selection. Default 100.' },
        scanDepth: { type: 'integer', description: 'How many recent messages are scanned for this entry\'s keywords. Omit (or null) to use the global setting.' },
        caseSensitive: { type: 'boolean', description: 'Case-sensitive keyword matching. Omit (or null) to use the global setting.' },
        matchWholeWords: { type: 'boolean', description: 'Match whole words only. Omit (or null) to use the global setting.' },
        excludeRecursion: { type: 'boolean', description: 'Cannot be activated by other entries\' content (recursion).' },
        preventRecursion: { type: 'boolean', description: 'This entry\'s content will not activate other entries.' },
        delayUntilRecursion: { type: 'integer', description: 'Only activates during recursion (0 = off; a number sets the recursion level).' },
        sticky: { type: 'integer', description: 'Stays active for N messages after triggering. Omit (or null) for none.' },
        cooldown: { type: 'integer', description: 'Cannot trigger again for N messages. Omit (or null) for none.' },
        delay: { type: 'integer', description: 'Cannot trigger until the chat has at least N messages. Omit (or null) for none.' },
        outletName: { type: 'string', description: 'Outlet name, used with position 7.' },
        ignoreBudget: { type: 'boolean', description: 'Insert even if the World Info token budget is exhausted.' },
    },
};

/** Campos do dia a dia, direto no nível de cima da ferramenta. Os raros vão em "other_fields". */
const ENTRY_COMMON_FIELDS = {
    ...pick(ENTRY_FIELDS_SCHEMA.properties, ['comment', 'content', 'key', 'keysecondary', 'constant', 'disable', 'position', 'depth', 'role', 'order', 'probability']),
    other_fields: {
        type: 'string',
        description: `Rare SillyTavern entry fields, e.g. ${EXAMPLES.otherFields}. Names: selectiveLogic, sticky, cooldown, delay, group, groupWeight, groupOverride, scanDepth, caseSensitive, matchWholeWords, excludeRecursion, preventRecursion, delayUntilRecursion, outletName, ignoreBudget.`,
    },
};

// ---------- preparação dos argumentos (tolerância a modelos "criativos") ----------

const PATH_ALIASES = ['file_path', 'filepath', 'file', 'filename', 'file_name', 'folder', 'directory', 'dir'];
const QUERY_ALIASES = ['q', 'text', 'search', 'term', 'keyword', 'keywords'];
const POWER_ALIASES = ['power_level', 'power_values', 'power_rating', 'poder', 'pdl', 'nivel_de_poder'];
const SHEET_ALIASES = ['character', 'sheet_name', 'sheet_id', 'who', 'char'];

/** Nomes alternativos de parâmetros, por ferramenta: canônico -> alternativas. */
const ARG_ALIASES = {
    studio_list: { path: PATH_ALIASES },
    studio_read: { path: PATH_ALIASES, start_char: ['startChar', 'char_offset'], start_line: ['startLine', 'line', 'from_line', 'offset'], line_count: ['lineCount', 'lines', 'count', 'num_lines'], max_chars: ['maxChars'] },
    studio_write: { path: [...PATH_ALIASES, 'name'], content: ['text', 'body', 'data', 'contents'], mode: ['write_mode'] },
    studio_edit: {
        path: PATH_ALIASES,
        old_string: ['old_text', 'oldString', 'old', 'find', 'search', 'target'],
        new_string: ['new_text', 'newString', 'new', 'replace', 'replacement', 'with'],
        replace_all: ['replaceAll', 'all', 'global'],
    },
    studio_search: { query: QUERY_ALIASES, path: PATH_ALIASES, case_sensitive: ['caseSensitive'] },
    studio_make_folder: { path: [...PATH_ALIASES, 'name'] },
    studio_move: { from: ['source', 'src', 'old_path', 'from_path', 'path'], to: ['destination', 'dest', 'target', 'new_path', 'to_path', 'new_name'] },
    studio_delete: { path: PATH_ALIASES },
    lorebook_list: { include_counts: ['includeCounts', 'counts'] },
    lorebook_read: { book: ['lorebook', 'world', 'world_info', 'worldinfo', 'book_name', 'lorebook_name', 'name'], uids: ['ids', 'uid', 'entry_ids', 'entries'] },
    lorebook_search: { query: QUERY_ALIASES, books: ['lorebooks', 'book', 'lorebook'] },
    lorebook_create_entry: { book: ['lorebook', 'world', 'world_info', 'book_name', 'lorebook_name'], entry: ['fields', 'data', 'entry_data', 'new_entry'] },
    lorebook_update_entry: {
        book: ['lorebook', 'world', 'world_info', 'book_name', 'lorebook_name'],
        uid: ['id', 'entry', 'entry_id', 'entry_uid'],
        changes: ['fields', 'updates', 'update', 'data', 'set'],
        content_edit: ['contentEdit', 'edit', 'patch'],
    },
    lorebook_delete_entry: { book: ['lorebook', 'world', 'world_info', 'book_name', 'lorebook_name'], uid: ['id', 'entry', 'entry_id', 'entry_uid'] },
    lorebook_create_book: { name: ['book', 'lorebook', 'title', 'book_name'] },
    system_info: {},
    sheet_list: { role: ['kind', 'papel'] },
    bestiary: {
        action: ['op', 'command', 'acao'],
        creature: ['name', 'monster', 'template', 'criatura', 'npc'],
        count: ['quantity', 'amount', 'number', 'quantidade'],
        sheet: ['from_sheet', 'source'],
        query: ['search', 'text', 'q'],
    },
    sheet_read: { sheet: [...SHEET_ALIASES, 'name'] },
    sheet_create: {
        name: ['character', 'sheet', 'sheet_name', 'title'],
        link_lorebook: ['linkLorebook', 'lorebook_entry', 'link'],
        role: ['papel', 'category', 'faction'],
        threat: ['threat_level', 'difficulty', 'cr', 'level', 'ameaca', 'nivel'],
        power: POWER_ALIASES,
        power_form: ['form', 'transformation', 'transformacao', 'forma'],
        power_shown: ['shown_power', 'apparent_power', 'suppressed_power', 'aparenta'],
        power_multiplier: ['multiplier', 'form_multiplier', 'multiplicador'],
        count: ['quantity', 'copies', 'amount', 'quantidade'],
        type: ['species', 'race', 'creature_type', 'occupation', 'tipo'],
        appearance: ['description', 'looks', 'aparencia', 'descricao'],
        personality: ['traits', 'personalidade'],
        goal: ['motivation', 'goals', 'wants', 'objetivo'],
        secret: ['secrets', 'gm_notes', 'segredo'],
        items: ['equipment', 'inventory', 'loot', 'itens'],
        abilities: ['powers', 'spells', 'habilidades'],
        attitude: ['disposition', 'relationship', 'mood', 'disposicao', 'atitude'],
        money: ['gold', 'coins', 'dinheiro'],
    },
    sheet_update: {
        sheet: SHEET_ALIASES,
        role: ['papel', 'category', 'faction'],
        threat: ['threat_level', 'ameaca'],
        power: POWER_ALIASES,
        power_form: ['form', 'transformation', 'transformacao', 'forma'],
        power_shown: ['shown_power', 'apparent_power', 'suppressed_power', 'aparenta'],
        power_multiplier: ['multiplier', 'form_multiplier', 'multiplicador'],
        type: ['species', 'race', 'creature_type', 'occupation', 'tipo'],
        appearance: ['looks', 'aparencia', 'description'],
        personality: ['traits', 'personalidade'],
        goal: ['motivation', 'goals', 'objetivo'],
        secret: ['secrets', 'gm_notes', 'segredo'],
        attitude: ['disposition', 'relationship', 'mood', 'disposicao', 'atitude'],
        link_lorebook: ['linkLorebook', 'lorebook_entry', 'link'],
        unlink_lorebook: ['unlinkLorebook', 'unlink'],
    },
    transform: {
        sheet: [...SHEET_ALIASES, 'name'],
        form: ['transformation', 'power_form', 'to', 'forma', 'transformacao'],
        action: ['op', 'acao'],
        effect: ['multiplier', 'power_multiplier', 'multiplicador', 'efeito', 'bonus'],
        description: ['appearance', 'descricao'],
    },
    sheet_resource: { sheet: [...SHEET_ALIASES, 'name', 'target'], resource: ['stat', 'resource_name', 'pool', 'type'], delta: ['amount', 'change', 'diff', 'value'], set: ['value_set', 'new_value', 'to'] },
    sheet_delete: { sheet: [...SHEET_ALIASES, 'name'] },
    system_roll: {
        sheet: [...SHEET_ALIASES, 'name'],
        check: ['skill', 'attribute', 'stat', 'pericia', 'atributo', 'test', 'roll'],
        dc: ['difficulty', 'cd', 'dificuldade', 'difficulty_class'],
        against: ['target', 'opponent', 'vs', 'versus', 'alvo', 'target_sheet'],
        against_stat: ['againstStat', 'defense_stat', 'target_stat'],
        mode: ['roll_mode'],
        bonus: ['modifier', 'situational_bonus', 'extra'],
        extra_dice: ['extraDice', 'dice_bonus', 'bonus_dice', 'dados_extras'],
        against_check: ['againstCheck', 'opposed_by', 'opposed_check', 'contested_by', 'resist_with', 'target_check'],
        secret: ['hidden', 'gm_roll', 'blind', 'secreto'],
    },
    sheet_money: {
        sheet: [...SHEET_ALIASES, 'from', 'payer'],
        delta: ['amount', 'change', 'value', 'gold', 'coins', 'quantia'],
        set: ['new_value', 'total'],
        to: ['recipient', 'pay_to', 'give_to', 'para'],
        reason: ['for', 'motivo', 'note'],
    },
    sheet_rest: {
        sheet: [...SHEET_ALIASES, 'sheets', 'who', 'characters'],
        kind: ['type', 'rest', 'tipo', 'duration'],
    },
    roll_dice: {
        expression: ['dice', 'formula', 'roll', 'notation', 'expr', 'dados'],
        sheet: [...SHEET_ALIASES, 'character'],
        secret: ['hidden', 'gm_roll', 'blind', 'secreto'],
    },
    sheet_item: {
        sheet: [...SHEET_ALIASES, 'owner', 'from'],
        to: ['recipient', 'give_to', 'transfer_to', 'para'],
        critical: ['crit', 'critical_range', 'critico'],
        item: ['item_name', 'current_name', 'old_name', 'objeto'],
        name: ['new_name', 'title'],
        quantity: ['qty', 'amount', 'count', 'quantidade'],
        quantity_delta: ['delta', 'change', 'consume'],
        slot: ['equip_slot', 'body_slot', 'location', 'place', 'local', 'parte'],
        bonus_target: ['bonus_to', 'affects', 'stat'],
        bonus_value: ['bonus', 'modifier'],
        kind: ['type', 'item_type', 'category', 'tipo'],
        attack: ['attack_check', 'attack_skill', 'skill', 'check', 'ataque'],
        damage: ['damage_dice', 'dmg', 'dano'],
        damage_type: ['damageType', 'tipo_de_dano'],
        range: ['reach', 'alcance'],
        effect: ['on_use', 'use_effect', 'heal', 'healing', 'efeito'],
        effect_resource: ['effectResource', 'restores', 'resource'],
        effect_mode: ['effectMode'],
        value: ['price', 'cost', 'worth', 'preco', 'valor'],
    },
    item_use: {
        sheet: [...SHEET_ALIASES, 'user', 'attacker', 'wielder'],
        item: ['weapon', 'item_name', 'name', 'arma', 'objeto'],
        target: ['against', 'opponent', 'vs', 'alvo', 'defender', 'target_sheet', 'on'],
        dc: ['difficulty', 'cd', 'dificuldade'],
        apply: ['apply_effect', 'effect_mode'],
        resource: ['apply_resource', 'damage_resource', 'target_resource'],
    },
    sheet_ability: {
        sheet: SHEET_ALIASES,
        ability: ['ability_name', 'current_name', 'old_name', 'skill', 'power', 'spell', 'habilidade'],
        name: ['new_name', 'title'],
        cost_resource: ['costResource', 'resource', 'cost_type', 'recurso'],
        check: ['roll', 'test', 'attack_with', 'pericia'],
        effect: ['damage', 'dice', 'efeito', 'dano'],
        effect_mode: ['effectMode', 'apply', 'mode'],
    },
    map_look: { place: ['location', 'name', 'where', 'local', 'lugar'] },
    map_create: {
        name: ['place', 'title', 'nome'],
        level: ['kind', 'nivel', 'tier', 'scale'],
        parent: ['inside', 'parent_place', 'within', 'in', 'region', 'pai'],
        type: ['category', 'tipo'],
        summary: ['description', 'short_description', 'resumo'],
        details: ['detail', 'notes', 'detalhes'],
        secret: ['secrets', 'gm_notes', 'segredo'],
        residents: ['npcs', 'inhabitants', 'moradores'],
        connect_to: ['connections', 'exits', 'connect', 'links'],
        lorebook_entries: ['lorebook', 'lore', 'entries'],
        move_player_here: ['move_player', 'enter', 'go_there'],
    },
    map_update: {
        place: ['location', 'where', 'lugar'],
        summary: ['description', 'resumo'],
        details: ['detail', 'notes', 'detalhes'],
        secret: ['secrets', 'gm_notes', 'segredo'],
        add_residents: ['residents', 'npcs', 'add_npcs'],
        remove_residents: ['remove_npcs'],
        link_lorebook: ['lorebook_entries', 'lorebook', 'lore'],
    },
    map_connect: {
        from: ['source', 'origin', 'place', 'de'],
        to: ['target', 'destination', 'dest', 'para'],
        description: ['path', 'how', 'route', 'descricao'],
        two_way: ['twoWay', 'bidirectional', 'both_ways'],
    },
    map_move: { to: ['place', 'destination', 'location', 'where', 'para'], who: ['character', 'npc', 'sheet', 'quem'] },
    map_search: { query: QUERY_ALIASES },
    map_delete: { place: ['location', 'name', 'lugar'] },
    sheet_condition: {
        sheet: [...SHEET_ALIASES, 'character'],
        name: ['condition', 'status', 'effect', 'condicao', 'nome'],
        target: ['applies_to', 'affects', 'on', 'stat', 'skill', 'alvo'],
        value: ['modifier', 'bonus', 'penalty', 'mod', 'valor'],
        rounds: ['duration', 'turns', 'rodadas', 'duracao'],
    },
    combat: {
        action: ['op', 'command', 'acao'],
        participants: ['combatants', 'creatures', 'names', 'who', 'participantes', 'add', 'remove'],
    },
    quest: {
        quest: ['quest_name', 'name', 'id', 'missao'],
        add_objectives: ['new_objectives', 'add_objective'],
        complete_objectives: ['done_objectives', 'check_objectives', 'complete_objective', 'objective_done'],
        uncheck_objectives: ['undo_objectives'],
        remove_objectives: ['delete_objectives'],
    },
    game_time: {
        advance_minutes: ['minutes', 'add_minutes'],
        advance_hours: ['hours', 'add_hours'],
        advance_days: ['days', 'add_days'],
        set_time: ['time', 'hour', 'hora', 'at'],
        set_day: ['day', 'dia'],
        weather: ['clima', 'tempo'],
    },
    ability_use: {
        sheet: [...SHEET_ALIASES, 'user', 'caster', 'attacker'],
        ability: ['ability_name', 'name', 'skill', 'power', 'spell', 'habilidade'],
        target: ['against', 'opponent', 'vs', 'alvo', 'defender', 'target_sheet'],
        dc: ['difficulty', 'cd', 'dificuldade'],
        apply: ['apply_effect', 'effect_mode'],
        resource: ['apply_resource', 'damage_resource', 'target_resource'],
    },
};

/** Campos de entrada de lorebook que o modelo às vezes manda soltos, fora de "entry"/"changes". */
const ENTRY_FIELD_NAMES = new Set([
    ...Object.keys(ENTRY_FIELDS_SCHEMA.properties),
    'keys', 'keywords', 'title', 'secondary_keys', 'enabled',
]);

/** Junta em "entry"/"changes" os campos de lorebook mandados no nível de cima. */
function gatherEntryFields(input, target) {
    let given = input[target];
    if (typeof given === 'string') {
        try { given = JSON.parse(given); } catch { return; }
    }
    const extra = Object.fromEntries((readPairs(input.other_fields, 'value', EXAMPLES.otherFields) ?? []).map(({ name, value }) => [name, value]));
    const flat = Object.fromEntries(Object.entries(input).filter(([key, value]) => ENTRY_FIELD_NAMES.has(key) && value !== undefined));
    const fields = { ...extra, ...flat, ...given };
    if (Object.keys(fields).length) input[target] = fields;
}

/** Troca, no próprio objeto, os textos curtos pelas listas que os serviços usam. */
function readTexts(input, readers) {
    for (const [key, read] of Object.entries(readers)) {
        if (input[key] !== undefined) input[key] = read(input[key]);
    }
}

const readAbilityFields = value => readPairs(value, 'value', EXAMPLES.fields);
const readResidents = value => readPairs(value, 'description', EXAMPLES.residents);

function fixSheet(input) {
    fixPower(input);
    readTexts(input, {
        attributes: value => readNumbers(value, 'score', EXAMPLES.attributes),
        skills: value => readSkills(value, EXAMPLES.skills),
        resources: value => readResources(value, EXAMPLES.resources),
        stats: value => readNumbers(value, 'bonus', EXAMPLES.stats),
        link_lorebook: value => (typeof value === 'string' ? readLoreRefs(value)?.[0] : value),
        abilities: value => (Array.isArray(value) ? value.map(item => (typeof item?.fields === 'string' ? { ...item, fields: readAbilityFields(item.fields) } : item)) : value),
    });
}

/** Ajustes específicos depois dos aliases. */
const ARG_FIXES = {
    sheet_create: fixSheet,
    sheet_update: fixSheet,
    map_create: input => readTexts(input, {
        residents: readResidents,
        connect_to: value => readConnections(value, EXAMPLES.connections),
        lorebook_entries: value => readLoreRefs(value),
    }),
    map_update: input => readTexts(input, {
        add_residents: readResidents,
        link_lorebook: value => readLoreRefs(value),
        unlink_lorebook: value => readLoreRefs(value),
    }),
    studio_write: input => {
        const mode = foldText(input.mode ?? '');
        if (['add', 'acrescentar', 'anexar', 'adicionar', 'append_to_end', 'a'].includes(mode)) input.mode = 'append';
        else if (mode && mode !== 'append') input.mode = 'replace';
    },
    lorebook_create_entry: input => gatherEntryFields(input, 'entry'),
    lorebook_update_entry: input => {
        gatherEntryFields(input, 'changes');
        if (input.content_edit === undefined && (input.old_string !== undefined || input.old_text !== undefined)) {
            input.content_edit = { old_string: input.old_string ?? input.old_text, new_string: input.new_string ?? input.new_text ?? '' };
        }
    },
    sheet_resource: input => {
        // "damage": 4 / "heal": 3 / "spend": 2 viram delta com o sinal certo.
        if (input.delta === undefined && input.set === undefined) {
            const lose = input.damage ?? input.dano ?? input.spend ?? input.cost ?? input.gasto;
            const gain = input.heal ?? input.healing ?? input.cura ?? input.recover ?? input.restore;
            if (lose !== undefined) input.delta = -Math.abs(Number(lose));
            else if (gain !== undefined) input.delta = Math.abs(Number(gain));
        }
    },
    sheet_ability: input => {
        readTexts(input, { fields: readAbilityFields });
        const action = foldText(input.action ?? '');
        if (['create', 'new', 'adicionar', 'criar', 'learn'].includes(action)) input.action = 'add';
        else if (['edit', 'change', 'modify', 'editar', 'alterar', 'set'].includes(action)) input.action = 'update';
        else if (['delete', 'del', 'forget', 'excluir', 'remover', 'apagar'].includes(action)) input.action = 'remove';
        // Para editar/remover, o nome atual pode vir em "name".
        if ((input.action === 'update' || input.action === 'remove') && input.ability === undefined && input.name !== undefined) {
            input.ability = input.name;
            delete input.name;
        }
    },
    sheet_item: input => {
        const action = foldText(input.action ?? '');
        if (['give', 'transfer', 'hand_over', 'sell', 'trade', 'dar', 'entregar', 'passar', 'vender', 'saquear', 'loot'].includes(action) && input.to !== undefined) input.action = 'transfer';
        else if (['give', 'create', 'new', 'adicionar', 'criar', 'pegar', 'loot'].includes(action)) input.action = 'add';
        else if (['edit', 'change', 'equip', 'unequip', 'move', 'use', 'consume', 'editar', 'equipar', 'desequipar', 'usar'].includes(action)) input.action = 'update';
        else if (['delete', 'drop', 'discard', 'excluir', 'remover', 'largar'].includes(action)) input.action = 'remove';
        if (['unequip', 'desequipar'].includes(action) && input.slot === undefined) input.slot = 'mochila';
        if (typeof input.equip === 'string' && input.slot === undefined) input.slot = input.equip;
        if (['update', 'remove', 'transfer'].includes(input.action) && input.item === undefined && input.name !== undefined) {
            input.item = input.name;
            delete input.name;
        }
    },
    item_use: input => {
        const apply = foldText(input.apply ?? '');
        if (input.apply === false || ['none', 'nao', 'no', 'roll_only'].includes(apply)) input.apply = 'none';
        else if (input.apply === true || ['dano', 'damage', 'hurt', 'attack'].includes(apply)) input.apply = 'damage';
        else if (apply) delete input.apply;
        const mode = foldText(input.mode ?? '');
        if (input.advantage === true || ['vantagem', 'adv'].includes(mode)) input.mode = 'advantage';
        else if (input.disadvantage === true || ['desvantagem', 'dis'].includes(mode)) input.mode = 'disadvantage';
    },
    ability_use: input => {
        const apply = foldText(input.apply ?? '');
        if (input.apply_damage === true || ['dano', 'damage', 'hurt', 'attack'].includes(apply)) input.apply = 'damage';
        else if (input.heal === true || ['cura', 'curar', 'heal', 'healing'].includes(apply)) input.apply = 'heal';
        else if (apply && apply !== 'none') input.apply = 'none';
        const mode = foldText(input.mode ?? '');
        if (input.advantage === true || ['vantagem', 'adv'].includes(mode)) input.mode = 'advantage';
        else if (input.disadvantage === true || ['desvantagem', 'dis'].includes(mode)) input.mode = 'disadvantage';
    },
    sheet_condition: input => {
        const action = foldText(input.action ?? '');
        if (['apply', 'set', 'give', 'adicionar', 'aplicar', 'update', 'edit'].includes(action)) input.action = 'add';
        else if (['delete', 'cure', 'end', 'remover', 'curar', 'tirar'].includes(action)) input.action = 'remove';
        else if (['clear_all', 'limpar', 'remove_all'].includes(action)) input.action = 'clear';
        else if (action && !['add', 'remove', 'clear'].includes(action)) input.action = 'add';
        if (typeof input.value === 'string') input.value = Number(input.value.replace(/^\+/, ''));
        if (typeof input.rounds === 'string' && /^(permanent|permanente|until|ate|indefinid)/i.test(foldText(input.rounds))) delete input.rounds;
    },
    combat: input => {
        const action = foldText(input.action ?? '');
        const map = { begin: 'start', iniciar: 'start', comecar: 'start', next_turn: 'next', proximo: 'next', advance: 'next', end_turn: 'next', stop: 'end', finish: 'end', encerrar: 'end', terminar: 'end', join: 'add', adicionar: 'add', leave: 'remove', flee: 'remove', remover: 'remove', show: 'status', list: 'status' };
        if (map[action]) input.action = map[action];
        // "Aria, Goblin e Lobo" num texto só.
        if (typeof input.participants === 'string' && !input.participants.trim().startsWith('[')) {
            input.participants = input.participants.split(/[,;\n]/).map(item => item.trim()).filter(Boolean);
        }
        if (Array.isArray(input.participants)) input.participants = input.participants.map(readParticipant);
    },
    bestiary: input => {
        const action = foldText(input.action ?? '');
        const map = { add: 'save', store: 'save', guardar: 'save', salvar: 'save', create: 'spawn', summon: 'spawn', invocar: 'spawn', trazer: 'spawn', usar: 'spawn', use: 'spawn', show: 'read', get: 'read', ver: 'read', ler: 'read', search: 'list', buscar: 'list', listar: 'list', delete: 'remove', remover: 'remove', excluir: 'remove' };
        if (map[action]) input.action = map[action];
        else if (!action) input.action = input.sheet !== undefined ? 'save' : input.creature !== undefined ? (input.count !== undefined ? 'spawn' : 'read') : 'list';
    },
    quest: input => {
        const action = foldText(input.action ?? '');
        const map = { new: 'create', add: 'create', criar: 'create', nova: 'create', edit: 'update', change: 'update', atualizar: 'update', done: 'complete', finish: 'complete', concluir: 'complete', completar: 'complete', failed: 'fail', falhar: 'fail', delete: 'remove', remover: 'remove', show: 'list', listar: 'list', reabrir: 'reopen' };
        if (map[action]) input.action = map[action];
        // Objetivos dados como texto único separado por ";" ou quebras de linha.
        for (const key of ['objectives', 'add_objectives', 'complete_objectives', 'uncheck_objectives', 'remove_objectives']) {
            if (typeof input[key] === 'string' && /[;\n]/.test(input[key])) input[key] = input[key].split(/[;\n]/).map(item => item.trim()).filter(Boolean);
            if (typeof input[key] === 'number') input[key] = [String(input[key])];
        }
    },
    sheet_money: input => {
        // "spend": 10 / "gain": 20 viram delta com o sinal certo.
        if (input.delta === undefined && input.set === undefined) {
            const lose = input.spend ?? input.pay ?? input.cost ?? input.price ?? input.gastar ?? input.pagar;
            const gain = input.gain ?? input.earn ?? input.receive ?? input.loot ?? input.ganhar;
            if (lose !== undefined) input.delta = -Math.abs(Number(lose));
            else if (gain !== undefined) input.delta = Math.abs(Number(gain));
        }
    },
    transform: input => {
        const action = foldText(input.action ?? '');
        if (['leave', 'exit', 'end', 'revert', 'off', 'sair', 'voltar', 'desfazer', 'deactivate', 'remove'].includes(action)) input.action = 'leave';
        else if (['unlock', 'learn', 'teach', 'liberar', 'desbloquear', 'aprender'].includes(action)) input.action = 'unlock';
        else input.action = 'enter';
        if (typeof input.effect === 'number') input.effect = `x${input.effect}`;
    },
    sheet_rest: input => {
        const kind = foldText(input.kind ?? '');
        if (['curto', 'short_rest', 'breve', 'pausa', 'quick'].includes(kind)) input.kind = 'short';
        else if (kind && kind !== 'short') input.kind = 'long';
        if (Array.isArray(input.sheet) && input.sheet.length === 1) input.sheet = input.sheet[0];
    },
    system_roll: input => {
        const mode = foldText(input.mode ?? '');
        if (input.advantage === true || ['vantagem', 'adv', 'with_advantage'].includes(mode)) input.mode = 'advantage';
        else if (input.disadvantage === true || ['desvantagem', 'dis', 'disadv', 'with_disadvantage'].includes(mode)) input.mode = 'disadvantage';
        else if (mode && mode !== 'advantage' && mode !== 'disadvantage') input.mode = 'normal';
    },
};

/** Converte um valor para o tipo do schema quando o modelo manda "5", "true", "[...]" etc. */
export function coerceValue(schema, value) {
    if (value === undefined || value === null || !schema) return value;
    switch (schema.type) {
        case 'boolean': {
            if (typeof value === 'boolean') return value;
            if (typeof value === 'number') return value !== 0;
            const text = foldText(value);
            if (['true', 'yes', 'sim', '1', 'on'].includes(text)) return true;
            if (['false', 'no', 'nao', '0', 'off', ''].includes(text)) return false;
            return value;
        }
        case 'integer':
        case 'number': {
            if (typeof value === 'number') return schema.type === 'integer' ? Math.trunc(value) : value;
            if (typeof value === 'string') {
                const text = value.trim().replace(/^\+/, '');
                if (text !== '' && Number.isFinite(Number(text))) return schema.type === 'integer' ? Math.trunc(Number(text)) : Number(text);
            }
            return value;
        }
        case 'string': {
            if (typeof value === 'number' || typeof value === 'boolean') return String(value);
            if (schema.enum && typeof value === 'string') {
                const match = schema.enum.find(option => foldText(option) === foldText(value));
                return match ?? value;
            }
            return value;
        }
        case 'array': {
            let list = value;
            if (typeof list === 'string') {
                const text = list.trim();
                if (text.startsWith('[')) {
                    try { list = JSON.parse(text); } catch { /* fica como texto */ }
                } else if (schema.items?.type === 'string' || schema.items?.type === 'integer') {
                    list = text.split(',').map(item => item.trim()).filter(Boolean);
                }
            }
            // Mapas {"Força": 14} são aceitos pelos serviços; não embrulha em lista.
            if (list && typeof list === 'object' && !Array.isArray(list) && schema.items?.type === 'object' && !('name' in list)) return list;
            if (!Array.isArray(list)) list = [list];
            return list.map(item => coerceValue(schema.items, item));
        }
        case 'object': {
            let object = value;
            if (typeof object === 'string') {
                try { object = JSON.parse(object); } catch { return value; }
            }
            if (!object || typeof object !== 'object' || Array.isArray(object)) return object;
            const result = { ...object };
            for (const [key, child] of Object.entries(schema.properties ?? {})) {
                if (key in result) result[key] = coerceValue(child, result[key]);
            }
            return result;
        }
        default:
            return value;
    }
}

/** Normaliza os argumentos de uma chamada: JSON em texto, Unicode (NFC), nomes alternativos e tipos. */
export function prepareArgs(definition, args) {
    let input = args;
    if (typeof input === 'string') {
        try { input = JSON.parse(input); } catch { input = {}; }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) input = {};
    input = deepNormalizeStrings(input);
    for (const [canonical, alternatives] of Object.entries(ARG_ALIASES[definition.name] ?? {})) {
        if (input[canonical] !== undefined) continue;
        const found = alternatives.find(alternative => input[alternative] !== undefined);
        if (found) {
            input[canonical] = input[found];
            delete input[found];
        }
    }
    ARG_FIXES[definition.name]?.(input);
    for (const [key, schema] of Object.entries({ ...definition.inputSchema.properties, ...definition.accepts })) {
        if (input[key] !== undefined) input[key] = coerceValue(schema, input[key]);
    }
    return input;
}

const STUDIO_INTRO ='The Agent Studio is the user\'s persistent, GLOBAL file space: it is shared across all chats and characters and survives between runs (unlike the per-run workspace). Use it to keep long-lived material organized in folders: world bibles, character sheets, lore drafts, plans, timelines, notes. Paths are relative and use "/", e.g. "worlds/Aetheria/geography.md". Folders are created automatically when a file is written.';

/**
 * @param {{ fs: import('./studio-fs.js').StudioFS, lore: import('./lorebook.js').LorebookService }} services
 */
export function buildToolDefinitions({ fs, lore, system, map, campaign, bestiary }) {
    return [
        // ---------- estúdio ----------
        {
            name: 'studio_list',
            group: TOOL_GROUPS.studio,
            description: `${STUDIO_INTRO} This tool lists folders and files (with size and last update). Call it before creating files, to reuse the existing organization.`,
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'Folder to list. Omit or use "" for the root.' },
                    recursive: { type: 'boolean', description: 'Include everything inside subfolders (default true).' },
                    limit: { type: 'integer', description: 'Maximum folders and files returned (default 300, max 1000).' },
                },
            },
            run: args => fs.list({ path: args.path, recursive: args.recursive ?? true, limit: args.limit }),
            summarize: (args, result) => `Listou ${result.folder} (${result.total_files} arquivos)`,
        },
        {
            name: 'studio_read',
            group: TOOL_GROUPS.studio,
            description: 'Read a text file from the Agent Studio. Long files come in pages: when "next_start_line" is present, call again with start_line set to it (and start_char, if "next_start_char" is present) to continue.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path, e.g. "worlds/Aetheria/geography.md".' },
                    start_line: { type: 'integer', description: 'First line to read (1-based, default 1).' },
                    start_char: { type: 'integer', description: 'Position inside the first line, only to continue a very long line ("next_start_char").' },
                    line_count: { type: 'integer', description: 'Number of lines to read (default: until the end).' },
                    max_chars: { type: 'integer', description: 'Maximum characters returned (default 20000, max 60000).' },
                },
                required: ['path'],
            },
            run: args => fs.read({ path: args.path, startLine: args.start_line, startChar: args.start_char, lineCount: args.line_count, maxChars: args.max_chars }),
            summarize: args => `Leu ${args.path}`,
        },
        {
            name: 'studio_write',
            group: TOOL_GROUPS.studio,
            description: 'Create or overwrite a text file in the Agent Studio (Markdown recommended). mode "replace" (default) replaces the whole file; "append" adds to the end and creates the file if it does not exist. Missing folders are created automatically. For small changes to an existing file prefer studio_edit.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path, e.g. "characters/Lyra.md".' },
                    content: { type: 'string', description: 'Full text to write (or to append).' },
                    mode: { type: 'string', enum: ['replace', 'append'], description: '"replace" (default) or "append".' },
                },
                required: ['path', 'content'],
            },
            run: (args, context) => fs.write({ path: args.path, content: args.content, mode: args.mode ?? 'replace', runId: context.runId }),
            summarize: (args, result) => `${result.created ? 'Criou' : (args.mode === 'append' ? 'Acrescentou em' : 'Reescreveu')} ${result.path} (${result.size} caracteres)`,
        },
        {
            name: 'studio_edit',
            group: TOOL_GROUPS.studio,
            description: 'Edit an existing Agent Studio file by replacing an exact snippet of text. old_string must match the file exactly (spaces and line breaks included) and be unique, unless replace_all is true. Read the file first.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path.' },
                    old_string: { type: 'string', description: 'Exact text to find.' },
                    new_string: { type: 'string', description: 'Replacement text (can be empty to delete the snippet).' },
                    replace_all: { type: 'boolean', description: 'Replace every occurrence (default false).' },
                },
                required: ['path', 'old_string', 'new_string'],
            },
            run: (args, context) => fs.edit({ path: args.path, oldString: args.old_string, newString: args.new_string, replaceAll: args.replace_all === true, runId: context.runId }),
            summarize: (args, result) => `Editou ${result.path} (${result.replacements} troca${result.replacements === 1 ? '' : 's'})`,
        },
        {
            name: 'studio_search',
            group: TOOL_GROUPS.studio,
            description: 'Search text in Agent Studio files (file names and contents; case-insensitive by default). Returns the matching lines with file path and line number.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    path: { type: 'string', description: 'Limit the search to this folder (default: whole studio).' },
                    limit: { type: 'integer', description: 'Maximum results (default 20, max 100).' },
                    case_sensitive: { type: 'boolean', description: 'Default false.' },
                },
                required: ['query'],
            },
            run: args => fs.search({ query: args.query, path: args.path, limit: args.limit, caseSensitive: args.case_sensitive === true }),
            summarize: (args, result) => `Buscou "${args.query}" (${result.results.length} resultados)`,
        },
        {
            name: 'studio_make_folder',
            group: TOOL_GROUPS.studio,
            description: 'Create an empty folder in the Agent Studio. (studio_write already creates missing folders; use this only to prepare an empty structure.)',
            inputSchema: {
                type: 'object',
                properties: { path: { type: 'string', description: 'Folder path, e.g. "worlds/Aetheria".' } },
                required: ['path'],
            },
            run: (args, context) => fs.makeFolder({ path: args.path, runId: context.runId }),
            summarize: (args, result) => `${result.created ? 'Criou a pasta' : 'Pasta já existia:'} ${result.path}`,
        },
        {
            name: 'studio_move',
            group: TOOL_GROUPS.studio,
            description: 'Move or rename a file or a folder (with its contents) in the Agent Studio. If "to" is an existing folder, the item is moved inside it. Use "" as "to" to move to the root.',
            inputSchema: {
                type: 'object',
                properties: {
                    from: { type: 'string', description: 'Current path of the file or folder.' },
                    to: { type: 'string', description: 'New path, or an existing destination folder.' },
                },
                required: ['from', 'to'],
            },
            run: (args, context) => fs.move({ from: args.from, to: args.to ?? '', runId: context.runId }),
            summarize: (args, result) => (result.moved ? `Moveu ${result.from} → ${result.to}` : `Nada a mover (${result.from})`),
        },
        {
            name: 'studio_delete',
            group: TOOL_GROUPS.studio,
            description: 'Delete a file, or a folder with everything inside, from the Agent Studio. Items go to the Studio trash, where the user can restore them. Only delete when it is clearly what the user wants or the content is obsolete.',
            inputSchema: {
                type: 'object',
                properties: { path: { type: 'string', description: 'File or folder path.' } },
                required: ['path'],
            },
            run: (args, context) => fs.delete({ path: args.path, runId: context.runId }),
            summarize: (args, result) => `Excluiu ${result.deleted} (${result.files} arquivo${result.files === 1 ? '' : 's'} na lixeira)`,
        },

        // ---------- lorebooks: leitura ----------
        {
            name: 'lorebook_list',
            group: TOOL_GROUPS.loreRead,
            description: 'List the user\'s lorebooks (SillyTavern World Info). Lorebooks hold entries that are injected into the prompt when their keywords appear in the chat. "active_for" says where each one is in use right now: "global", "character" (primary book of the current character), "character_extra", "chat" or "persona"; an empty list means it is not active in this chat.',
            inputSchema: {
                type: 'object',
                properties: {
                    include_counts: { type: 'boolean', description: 'Also return how many entries each lorebook has (slower). Default false.' },
                },
            },
            run: args => lore.list({ includeCounts: args.include_counts === true }),
            summarize: (args, result) => `Listou ${result.total} lorebooks`,
        },
        {
            name: 'lorebook_read',
            group: TOOL_GROUPS.loreRead,
            description: 'Read a lorebook. Without "uids" it returns a paginated summary of the entries (uid, title, keys, flags, content preview); when "next_offset" is present, call again with offset set to it. With "uids" it returns those entries in full, with every editable field.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name (from lorebook_list).' },
                    uids: { type: 'array', items: { type: 'integer' }, description: 'Entries to read in full (max 25 per call).' },
                    offset: { type: 'integer', description: 'Summary pagination offset (default 0).' },
                    limit: { type: 'integer', description: 'Summary page size (default 100, max 300).' },
                },
                required: ['book'],
            },
            run: args => lore.read({ book: args.book, uids: args.uids, offset: args.offset, limit: args.limit }),
            summarize: (args, result) => (Array.isArray(args.uids) && args.uids.length
                ? `Leu ${result.entries.length} entrada(s) de "${result.book}"`
                : `Leu o resumo de "${result.book}" (${result.total_entries} entradas)`),
        },
        {
            name: 'lorebook_search',
            group: TOOL_GROUPS.loreRead,
            description: 'Search lorebook entries by text in title, keywords and content (case-insensitive). Omit "books" to search every lorebook.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    books: { type: 'array', items: { type: 'string' }, description: 'Lorebook names to search (default: all).' },
                    limit: { type: 'integer', description: 'Maximum results (default 20, max 100).' },
                },
                required: ['query'],
            },
            run: args => lore.search({ query: args.query, books: args.books, limit: args.limit }),
            summarize: (args, result) => `Buscou "${args.query}" nos lorebooks (${result.results.length} resultados)`,
        },

        // ---------- lorebooks: edição ----------
        {
            name: 'lorebook_create_entry',
            group: TOOL_GROUPS.loreWrite,
            description: 'Create a new entry in an existing lorebook. A backup of the lorebook is saved automatically first. Always set "content"; normally also "comment" (title) and "key" (trigger keywords), or "constant": true for entries that must always be active.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name.' },
                    ...ENTRY_COMMON_FIELDS,
                },
                required: ['book', 'content'],
            },
            accepts: { entry: ENTRY_FIELDS_SCHEMA },
            run: (args, context) => lore.createEntry({ book: args.book, fields: args.entry, runId: context.runId }),
            summarize: (args, result) => `Criou a entrada #${result.uid} "${result.title}" em "${result.book}"`,
        },
        {
            name: 'lorebook_update_entry',
            group: TOOL_GROUPS.loreWrite,
            description: 'Change fields of an existing lorebook entry; only the fields you pass are changed. For a targeted change inside long content, pass old_string and new_string (exact text) instead of rewriting "content". A backup of the lorebook is saved automatically first.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name.' },
                    uid: { type: 'integer', description: 'Entry uid (from lorebook_read or lorebook_search).' },
                    old_string: { type: 'string', description: 'Exact text to find in the entry content (must be unique).' },
                    new_string: { type: 'string', description: 'Text that replaces old_string.' },
                    ...ENTRY_COMMON_FIELDS,
                },
                required: ['book', 'uid'],
            },
            accepts: {
                changes: ENTRY_FIELDS_SCHEMA,
                content_edit: { type: 'object', properties: { old_string: { type: 'string' }, new_string: { type: 'string' } } },
            },
            run: (args, context) => lore.updateEntry({ book: args.book, uid: args.uid, changes: args.changes, contentEdit: args.content_edit, runId: context.runId }),
            summarize: (args, result) => `Editou a entrada #${result.uid} "${result.title}" em "${result.book}" (${result.updated_fields.join(', ')})`,
        },
        {
            name: 'lorebook_delete_entry',
            group: TOOL_GROUPS.loreWrite,
            description: 'Delete an entry from a lorebook. A backup is saved automatically first, so the user can restore it. Prefer "disable": true (lorebook_update_entry) when the entry might be needed again.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name.' },
                    uid: { type: 'integer', description: 'Entry uid.' },
                },
                required: ['book', 'uid'],
            },
            run: (args, context) => lore.deleteEntry({ book: args.book, uid: args.uid, runId: context.runId }),
            summarize: (args, result) => `Excluiu a entrada #${result.deleted_uid} "${result.title}" de "${result.book}"`,
        },
        {
            name: 'lorebook_create_book',
            group: TOOL_GROUPS.loreWrite,
            description: 'Create a new, empty lorebook. It is not linked to any chat or character: tell the user to link it in the World Info panel if it should be active.',
            inputSchema: {
                type: 'object',
                properties: { name: { type: 'string', description: 'Name of the new lorebook.' } },
                required: ['name'],
            },
            run: (args, context) => lore.createBook({ name: args.name, runId: context.runId }),
            summarize: (args, result) => `Criou o lorebook "${result.book}"`,
        },

        // ---------- sistema e fichas ----------
        {
            name: 'system_info',
            group: TOOL_GROUPS.system,
            description: 'Describe the user\'s RPG system: the dice method (e.g. 1d20 + modifier, or one d20 per attribute point keeping the highest), attributes, skills (each tied to an attribute) and their training levels, resources (like Vida/HP and Mana), stats (like Defesa = the DC to hit a character, Iniciativa), ability fields and body slots for items, with the descriptions the user wrote. No levels or XP. Read it once before working with sheets or checks.',
            inputSchema: {
                type: 'object',
                properties: {
                    section: { type: 'string', enum: ['all', 'rules', 'attributes', 'skills', 'resources', 'stats', 'power', 'abilities', 'items'], description: 'Part to return (default "all"). "rules" includes the dice method; "power" the power system, if the user has one; "skills" the training levels; "items" the body slots.' },
                },
            },
            run: args => system.systemInfo({ section: args.section }),
            summarize: () => 'Consultou as regras do sistema',
        },
        {
            name: 'sheet_list',
            group: TOOL_GROUPS.system,
            description: 'List the character sheets available in this chat with their resources, defense and ability names: the player\'s sheet (the user\'s character; location "player"), NPC sheets of this chat ("chat"), and NPC sheets linked to entries of lorebooks active in this chat ("lorebook").',
            inputSchema: {
                type: 'object',
                properties: {
                    location: { type: 'string', enum: ['all', 'player', 'chat', 'lorebook'], description: 'Filter by where the sheet lives (default "all").' },
                    role: { type: 'string', enum: ['npc', 'ally', 'enemy', 'monster', 'boss'], description: 'Only NPCs with this role.' },
                },
            },
            run: args => system.listSheets({ location: args.location, role: args.role }),
            summarize: (args, result) => `Listou ${result.sheets.length} ficha(s)`,
        },
        {
            name: 'sheet_read',
            group: TOOL_GROUPS.system,
            description: 'Read a character sheet in full: resources (current/max), stats (Defesa, Iniciativa...), attribute scores and modifiers, skill bonuses and totals, abilities (cost, check, effect, extra fields) and notes.',
            inputSchema: { type: 'object', properties: { sheet: SHEET_PARAM } },
            run: args => system.readSheet(args.sheet),
            summarize: (args, result) => `Leu a ficha de ${result.name}`,
        },
        {
            name: 'sheet_create',
            group: TOOL_GROUPS.system,
            description: 'Create an NPC or creature sheet in ONE call: role (npc, ally, enemy, monster, boss), threat (weak...boss fills balanced numbers and a basic attack), who they are (type, appearance, personality, goal, secret), abilities and items. For a group of equal creatures pass count (they are numbered: "Goblin 1", "Goblin 2"). It belongs to this chat; for a recurring character that has a lorebook entry, pass link_lorebook so it persists in every chat where that lorebook is active. Check the bestiary first: the user may already have that creature.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Character name.' },
                    role: ROLE_PARAM,
                    threat: THREAT_PARAM,
                    count: { type: 'integer', description: 'How many equal creatures to create (default 1, max 20).' },
                    ...POWER_PROPERTIES,
                    ...PROFILE_PROPERTIES,
                    attitude: { type: 'string', description: 'How they feel about the player: hostil, desconfiado, neutro, amigável, aliado (or a short text).' },
                    money: { type: 'integer', description: 'Money they carry.' },
                    notes: { type: 'string', description: 'Short notes (equipment, conditions, traits).' },
                    attributes: ATTRIBUTES_TEXT,
                    skills: SKILLS_TEXT,
                    resources: RESOURCES_TEXT,
                    stats: STATS_TEXT,
                    abilities: {
                        type: 'array',
                        description: 'At most 3 signature abilities. Add others later with sheet_ability.',
                        items: { type: 'object', properties: pick(ABILITY_PROPERTIES, ['name', 'description', 'cost', 'check', 'effect', 'effect_mode']), required: ['name'] },
                    },
                    items: {
                        type: 'array',
                        description: 'Main items carried. Add others, or more details, later with sheet_item.',
                        items: { type: 'object', properties: pick(ITEM_PROPERTIES, ['name', 'description', 'quantity', 'slot', 'attack', 'damage', 'effect']), required: ['name'] },
                    },
                    link_lorebook: LORE_LINK_TEXT,
                },
                required: ['name'],
            },
            accepts: { ...SHEET_ACCEPTS, abilities: ABILITY_LIST, items: ITEM_LIST, link_lorebook: LORE_LINK },
            run: (args, context) => system.createSheet({
                name: args.name,
                role: args.role,
                threat: args.threat,
                count: args.count,
                ...powerInput(args),
                powerForm: args.power_form,
                powerMultiplier: args.power_multiplier,
                ...profileInput(args),
                attitude: args.attitude,
                money: args.money,
                items: Array.isArray(args.items) ? args.items.map(itemInput) : undefined,
                notes: args.notes,
                attributes: args.attributes,
                skills: args.skills,
                resources: args.resources,
                stats: args.stats,
                abilities: Array.isArray(args.abilities) ? args.abilities.map(abilityInput) : undefined,
                linkLorebook: args.link_lorebook,
                runId: context.runId,
            }),
            summarize: (args, result) => (Array.isArray(result.created)
                ? `Criou ${result.created.length} fichas: ${result.created.join(', ')}`
                : `Criou a ficha de ${result.name}${result.location === 'lorebook' ? ' (vinculada a lorebook)' : ''}`),
        },
        {
            name: 'sheet_update',
            group: TOOL_GROUPS.system,
            description: 'Change a sheet: name, notes, role, who the NPC is (type, appearance, personality, goal, secret), power rating (power), attribute scores, skill bonuses, stat bonuses (e.g. armor +2 Defesa), resource maximum/current; link it to a lorebook entry (link_lorebook) or move it back into this chat (unlink_lorebook). For damage, healing or spending during play prefer sheet_resource; for abilities use sheet_ability.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    name: { type: 'string', description: 'New name.' },
                    role: ROLE_PARAM,
                    threat: { ...THREAT_PARAM, description: 'New power level. REPLACES attributes, Vida, Defesa and training with balanced values (others you pass win over it).' },
                    ...POWER_PROPERTIES,
                    ...PROFILE_PROPERTIES,
                    notes: { type: 'string', description: 'New notes (replaces the old ones).' },
                    attitude: { type: 'string', description: 'How this NPC feels about the player now: hostil, desconfiado, neutro, amigável, aliado (or a short free text). Update it when the relationship changes.' },
                    attributes: ATTRIBUTES_TEXT,
                    skills: SKILLS_TEXT,
                    stats: STATS_TEXT,
                    resources: RESOURCES_TEXT,
                    link_lorebook: LORE_LINK_TEXT,
                    unlink_lorebook: { type: 'boolean', description: 'Move a lorebook-linked sheet back into this chat only.' },
                },
            },
            accepts: { ...SHEET_ACCEPTS, link_lorebook: LORE_LINK },
            run: async (args, context) => {
                const result = await system.updateSheet(args.sheet, sheetChanges(args, context));
                if (args.power_form === undefined && args.power_multiplier === undefined) return result;
                // Formato antigo: transformação no meio da edição. Passa pelas mesmas regras da ferramenta própria.
                const { power, note, read_this: read } = await system.transform(args.name ?? args.sheet, { form: args.power_form ?? 'Transformação', effect: isBaseForm(args.power_form) ? undefined : args.power_multiplier, runId: context.runId });
                return { ...result, read_this: read, power, ...(note ? { note } : {}) };
            },
            summarize: (args, result) => `Editou a ficha de ${result.name}`,
        },
        {
            name: 'transform',
            group: TOOL_GROUPS.system,
            // Só aparece para a IA quando o sistema do usuário usa transformações.
            when: () => system.usesForms(),
            description: 'Put a character into a transformation of the user\'s power system, take them out of it ("form": "base"), or unlock one for them. Power, bonuses, cost and duration are applied automatically: do not multiply anything by hand. The available ones are in the game state and in system_info section "power".',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    form: { type: 'string', description: 'Transformation name, e.g. "Kaioken". "base" goes back to normal.' },
                    action: { type: 'string', enum: ['enter', 'leave', 'unlock'], description: 'Default "enter". "unlock" only teaches it, without transforming.' },
                    effect: { type: 'string', description: 'Only for a form marked "variável" or one that is not in the list yet: "x3", "+500", "+30%" or "x2 +500".' },
                    description: { type: 'string', description: 'Only for a new form: what it looks like.' },
                },
                required: ['form'],
            },
            run: (args, context) => system.transform(args.sheet, { form: args.form, action: args.action, effect: args.effect, description: args.description, runId: context.runId }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'sheet_resource',
            group: TOOL_GROUPS.system,
            description: 'Change a resource during play (e.g. Vida/HP, Mana): "delta" for damage, healing or spending (negative = lose, positive = recover) or "set" for an exact value. Kept between 0 and the maximum. Do it whenever the story causes damage, healing or resource use, so the sheet stays accurate.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    resource: { type: 'string', description: 'Resource name, e.g. "Vida" or "Mana".' },
                    delta: { type: 'integer', description: 'Change, e.g. -4 (damage) or 3 (healing).' },
                    set: { type: 'integer', description: 'Exact new value (instead of delta).' },
                },
                required: ['resource'],
            },
            run: (args, context) => system.adjustResource(args.sheet, { resource: args.resource, delta: args.delta, set: args.set, runId: context.runId }),
            summarize: (args, result) => `${result.resource} de ${result.sheet}: ${result.before} → ${result.after}/${result.max}`,
        },
        {
            name: 'sheet_ability',
            group: TOOL_GROUPS.system,
            description: 'Add, update or remove an ability (spell, power, technique, special attack) on a sheet. An ability has a cost (e.g. 3 Mana), a check rolled to hit (skill/attribute), an effect (dice like "2d6+FOR" are rolled on use, or plain text) and the user\'s extra fields (Alcance, Duração, Recarga...). For "update"/"remove", pass the current name in "ability"; for "update" only the fields you pass change.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'update', 'remove'], description: 'Default "add".' },
                    ability: { type: 'string', description: 'Current name of the ability to update/remove.' },
                    ...ABILITY_PROPERTIES,
                    name: { type: 'string', description: 'Name of the new ability (add) or new name (update).' },
                    fields: ABILITY_FIELDS_TEXT,
                },
            },
            accepts: { fields: ABILITY_PROPERTIES.fields },
            run: (args, context) => system.editAbility(args.sheet, {
                action: args.action ?? 'add',
                ability: args.ability,
                ...abilityInput(args),
                runId: context.runId,
            }),
            summarize: (args, result) => {
                const name = typeof result.ability === 'string' ? result.ability : result.ability?.name;
                const verb = { added: 'Criou', updated: 'Editou', removed: 'Removeu' }[result.action] ?? 'Mudou';
                return `${verb} a habilidade "${name}" de ${result.sheet}`;
            },
        },
        {
            name: 'ability_use',
            group: TOOL_GROUPS.system,
            description: 'Use an ability from a sheet: pays its cost (fails if there is not enough), rolls its check against "dc" or against the target\'s defense stat, and rolls its effect dice. With apply "damage" the effect total is subtracted from the target\'s resource (Vida by default) if it hits; with "heal" it is added (to the target, or to the user without a target). Results are random and recorded for the user: narrate according to them, never invent or reroll.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    ability: { type: 'string', description: 'Ability name.' },
                    target: { type: 'string', description: 'Target sheet name (its defense stat becomes the DC).' },
                    dc: { type: 'integer', description: 'Fixed difficulty instead of the target\'s defense.' },
                    apply: { type: 'string', enum: ['none', 'damage', 'heal'], description: 'Apply the effect total to a resource. Default: the ability\'s own effect_mode.' },
                    resource: { type: 'string', description: 'Resource affected by apply (default: the first one, usually Vida).' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational bonus or penalty to the check.' },
                },
                required: ['ability'],
            },
            run: (args, context) => system.useAbility(args.sheet, {
                ability: args.ability,
                target: args.target,
                dc: args.dc,
                apply: args.apply,
                resource: args.resource,
                mode: args.mode ?? 'normal',
                bonus: args.bonus,
                runId: context.runId,
            }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'bestiary',
            group: TOOL_GROUPS.system,
            description: 'The user\'s bestiary: reusable NPC and creature templates, shared by all chats. "list" (optionally with query/role) shows what exists; "read" shows one in full; "spawn" creates copies of a template as sheets in this chat (count for a group); "save" stores a sheet of this chat as a template (use it for creatures worth reusing); "remove" deletes a template. Before creating a common creature with sheet_create, look here.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['list', 'read', 'spawn', 'save', 'remove'], description: 'Default "list".' },
                    creature: { type: 'string', description: 'Template name (read, spawn, remove), or the name to save it as (save).' },
                    count: { type: 'integer', description: 'spawn: how many copies (default 1, max 20).' },
                    new_name: { type: 'string', description: 'spawn: name for the copies instead of the template name.' },
                    sheet: { type: 'string', description: 'save: the sheet of this chat to store.' },
                    query: { type: 'string', description: 'list: text to filter by name or type.' },
                    role: { type: 'string', enum: ['npc', 'ally', 'enemy', 'monster', 'boss'], description: 'list: only this role.' },
                },
            },
            run: (args, context) => {
                const { runId } = context;
                switch (args.action) {
                    case 'read': return bestiary.read(args.creature);
                    case 'spawn': return bestiary.spawn(args.creature, { count: args.count ?? 1, name: args.new_name, runId });
                    case 'save': return bestiary.saveFrom(args.sheet ?? args.creature, { name: args.sheet ? args.creature : undefined, runId });
                    case 'remove': return bestiary.remove(args.creature, { runId });
                    default: return bestiary.list({ query: args.query, role: args.role });
                }
            },
            summarize: (args, result) => {
                if (result.created) return `Trouxe do bestiário: ${result.created.join(', ')}`;
                if (result.saved) return `Guardou ${result.saved} no bestiário`;
                if (result.removed) return `Tirou ${result.removed} do bestiário`;
                return result.creatures ? `Consultou o bestiário (${result.total})` : `Leu ${result.name} no bestiário`;
            },
        },
        {
            name: 'sheet_delete',
            group: TOOL_GROUPS.system,
            description: 'Delete an NPC sheet that is no longer needed (the player\'s sheet cannot be deleted).',
            inputSchema: { type: 'object', properties: { sheet: { type: 'string', description: 'Sheet name or id.' } }, required: ['sheet'] },
            run: (args, context) => system.deleteSheet(args.sheet, { runId: context.runId }),
            summarize: (args, result) => `Excluiu a ficha de ${result.deleted}`,
        },
        {
            name: 'system_roll',
            group: TOOL_GROUPS.system,
            description: 'Roll a check for a sheet with the user\'s dice method (it may be 1d20+modifier, several d20 keeping the highest, etc.: the tool does all the math). Pass the skill, attribute or stat, and a difficulty (dc) or a target sheet ("against": the target\'s defense becomes the DC, for attacks). Read "read_this" and "outcome" in the result: SUCCESS / FAILURE / CRITICAL SUCCESS / CRITICAL FAILURE, the total and the margin are final. Narrate exactly that outcome; never invent, change, recompute or reroll a result. "advantage"/"disadvantage" add/remove one die. Conditions and equipped items are already included.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    check: { type: 'string', description: 'Skill, attribute or stat to test, e.g. "Furtividade", "Força", "Iniciativa".' },
                    dc: { type: 'integer', description: 'Difficulty: 10 easy, 15 medium, 20 hard, 25 very hard.' },
                    against: { type: 'string', description: 'Target sheet name: its defense stat is used as the DC (attacks).' },
                    against_stat: { type: 'string', description: 'Use another stat of the target as the DC (default: its defense stat).' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational bonus or penalty (e.g. +2 for good tools, -2 for darkness).' },
                    extra_dice: { type: 'integer', description: 'Extra dice for this roll (+1 or -1), for dice methods with several dice.' },
                    against_check: { type: 'string', description: 'OPPOSED roll: with "against", the target rolls this skill/attribute too (e.g. sneaking vs "Percepção", grappling vs "Atletismo"); the higher total wins, a tie goes to the target.' },
                    secret: { type: 'boolean', description: 'Narrator-only roll (e.g. the player\'s perception of a hidden trap): you get the result but must not reveal the roll or the numbers.' },
                    reason: { type: 'string', description: 'Short description of what is being attempted.' },
                },
                required: ['check'],
            },
            run: args => system.roll(args.sheet, {
                check: args.check,
                dc: args.dc,
                against: args.against,
                againstStat: args.against_stat,
                againstCheck: args.against_check,
                secret: args.secret === true,
                mode: args.mode ?? 'normal',
                bonus: args.bonus,
                extraDice: args.extra_dice,
                reason: args.reason,
            }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'sheet_item',
            group: TOOL_GROUPS.system,
            description: 'Add, update, remove or transfer an item on a sheet. "transfer" moves an item (or "all", with the money) from "sheet" to the sheet in "to": giving, trading, looting a fallen enemy. Types: "weapon" (attack = skill/attribute rolled to hit, damage = dice like "1d8+FOR" or "3d6", damage_type, range), "armor" (use bonus_target "Defesa"), "consumable" (effect = dice like "2d4+2" applied when used, healing by default, spends 1: potions, bombs, food), "tool", "other". "slot" equips it on a body part (see system_info section "items") or puts it in the backpack ("mochila"); bonuses only count while equipped. "value" is the price in the user\'s currency. Use quantity_delta to consume or gain. For "update"/"remove", pass the current name in "item". To attack with a weapon or drink a potion, use item_use.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'update', 'remove', 'transfer'], description: 'Default "add" (the same item in the same place stacks the quantity).' },
                    item: { type: 'string', description: 'Current name of the item to update/remove/transfer ("all" transfers everything).' },
                    to: { type: 'string', description: 'transfer: sheet that receives the item.' },
                    quantity_delta: { type: 'integer', description: 'Change in quantity, e.g. -1 when a potion is drunk.' },
                    ...ITEM_PROPERTIES,
                },
            },
            run: (args, context) => (args.action === 'transfer'
                ? system.transferItems(args.sheet, args.to ?? '', {
                    item: args.item, quantity: args.quantity, runId: context.runId,
                    money: ['all', 'todos', 'tudo', 'everything'].includes(foldText(args.item)),
                })
                : system.editItem(args.sheet, {
                    action: args.action ?? 'add',
                    item: args.item,
                    ...itemInput(args),
                    quantityDelta: args.quantity_delta,
                    runId: context.runId,
                })),
            summarize: (args, result) => {
                if (result.action === 'transferred') return result.summary;
                const name = typeof result.item === 'string' ? result.item : result.item?.name;
                const where = result.item?.location ? ` (${result.item.location === 'backpack' ? 'mochila' : result.item.location})` : '';
                const verb = { added: 'Deu', stacked: 'Somou', updated: 'Mudou', removed: 'Tirou', used_up: 'Acabou' }[result.action] ?? 'Mudou';
                return `${verb} o item "${name}"${where} de ${result.sheet}`;
            },
        },

        {
            name: 'item_use',
            group: TOOL_GROUPS.system,
            description: 'Use an item from a sheet. WEAPON: rolls its attack check against the target\'s defense (or a dc) and, on a hit, rolls its damage (a critical success multiplies the damage dice) and subtracts it from the target\'s Vida (apply "none" to only roll). CONSUMABLE (potion, bomb, food) or any item with an effect: rolls the effect, applies it to the user (or to "target") and spends 1. Read "read_this": the sheets are already updated, do not apply it again.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    item: { type: 'string', description: 'Item name, e.g. "Espada Longa" or "Poção de Cura".' },
                    target: { type: 'string', description: 'Target sheet: who is attacked (weapon) or who receives the effect (consumable; default: the user).' },
                    dc: { type: 'integer', description: 'Weapon attack against a fixed difficulty (target without a sheet).' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational bonus or penalty to the attack.' },
                    apply: { type: 'string', enum: ['damage', 'none'], description: 'Weapon: "damage" (default with a target) applies the damage; "none" only rolls.' },
                    resource: { type: 'string', description: 'Resource the weapon damage hits (default: the first one, usually Vida).' },
                },
                required: ['item'],
            },
            run: (args, context) => system.useItem(args.sheet, {
                item: args.item,
                target: args.target,
                dc: args.dc,
                mode: args.mode ?? 'normal',
                bonus: args.bonus,
                apply: args.apply,
                resource: args.resource,
                runId: context.runId,
            }),
            summarize: (args, result) => result.summary,
        },

        // ---------- mapa ----------
        {
            name: 'map_look',
            group: TOOL_GROUPS.map,
            description: 'Look at the map: where the player is (or a given place): path (world › region › local), summary, details, narrator-only secret, places inside, exits (connections, with unexplored/locked/hidden flags), residents and NPCs with sheets who are here. The map has three levels: world (continents, kingdoms), region (cities, wilderness) and local (taverns, shops, rooms). Only the current place goes into the prompt automatically, so look things up here instead of guessing.',
            inputSchema: { type: 'object', properties: { place: { ...PLACE_PARAM, description: 'Place to look at (default: where the player is).' } } },
            run: args => map.look({ place: args.place }),
            summarize: (args, result) => (result.name ? `Olhou o mapa: ${result.path}` : 'Olhou o mapa (vazio)'),
        },
        {
            name: 'map_create',
            group: TOOL_GROUPS.map,
            description: 'Create a place on the map when the story introduces or reaches it. Level: "world" (largest areas), "region" (city, forest, district; inside a world-level place) or "local" (specific place; inside a region or another local). Without "parent", a region goes into the current world-level place and a local into the current region. Use connect_to to link it to neighbouring places, residents for NPCs without sheets, and move_player_here when the player arrives there now. Places the player only hears about can be created with known: false.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Place name.' },
                    level: { type: 'string', enum: ['world', 'region', 'local'], description: 'Default: one level below the parent (local if unsure).' },
                    parent: { ...PLACE_PARAM, description: 'Containing place.' },
                    type: { type: 'string', description: 'Short type: tavern, city, forest, kingdom...' },
                    summary: { type: 'string', description: '1-2 sentences of what is noticed there (goes into the prompt while the player is there).' },
                    details: { type: 'string', description: 'More detail for the narrator (looked up with map_look).' },
                    secret: { type: 'string', description: 'Hidden fact only the narrator knows.' },
                    residents: RESIDENTS_TEXT,
                    connect_to: { type: 'string', description: `Existing places it connects to and how, e.g. ${EXAMPLES.connections}. Marks: (locked), (hidden) = secret passage, (one way).` },
                    lorebook_entries: LORE_REFS_TEXT,
                    known: { type: 'boolean', description: 'Whether the player knows this place exists (default true).' },
                    move_player_here: { type: 'boolean', description: 'Also move the player here now.' },
                },
                required: ['name'],
            },
            accepts: { residents: RESIDENT_LIST, connect_to: CONNECTION_LIST, lorebook_entries: LORE_REFS },
            run: (args, context) => map.create({
                name: args.name,
                level: args.level,
                parent: args.parent,
                type: args.type,
                summary: args.summary,
                details: args.details,
                secret: args.secret,
                residents: args.residents,
                connectTo: args.connect_to,
                lorebookEntries: args.lorebook_entries,
                known: args.known,
                movePlayerHere: args.move_player_here === true,
                runId: context.runId,
            }),
            summarize: (args, result) => `Criou o lugar ${result.path}${result.player_moved_here ? ' (e levou o jogador)' : ''}`,
        },
        {
            name: 'map_update',
            group: TOOL_GROUPS.map,
            description: 'Change a place: name, type, summary, details, secret, parent; add or remove residents (NPCs without sheets); link lorebook entries (activated only while the player is there); mark it as known/unknown to the player. Default place: where the player is.',
            inputSchema: {
                type: 'object',
                properties: {
                    place: { ...PLACE_PARAM, description: 'Place to change (default: where the player is).' },
                    name: { type: 'string', description: 'New name.' },
                    type: { type: 'string', description: 'New type.' },
                    summary: { type: 'string', description: 'New summary.' },
                    details: { type: 'string', description: 'New details (replaces).' },
                    secret: { type: 'string', description: 'New secret (replaces).' },
                    parent: { ...PLACE_PARAM, description: 'Move it inside another place ("none" for no parent).' },
                    add_residents: RESIDENTS_TEXT,
                    remove_residents: { type: 'array', items: { type: 'string', description: 'Resident name.' }, description: 'Residents to remove.' },
                    link_lorebook: LORE_REFS_TEXT,
                    unlink_lorebook: { type: 'string', description: 'Lorebook entries to unlink, same format.' },
                    known: { type: 'boolean', description: 'Whether the player knows this place.' },
                },
            },
            accepts: { add_residents: RESIDENT_LIST, link_lorebook: LORE_REFS, unlink_lorebook: LORE_REFS },
            run: (args, context) => map.update({
                place: args.place,
                name: args.name,
                type: args.type,
                summary: args.summary,
                details: args.details,
                secret: args.secret,
                parent: args.parent,
                addResidents: args.add_residents,
                removeResidents: args.remove_residents,
                linkLorebook: args.link_lorebook,
                unlinkLorebook: args.unlink_lorebook,
                known: args.known,
                runId: context.runId,
            }),
            summarize: (args, result) => `Editou o lugar ${result.updated} (${result.fields.join(', ')})`,
        },
        {
            name: 'map_connect',
            group: TOOL_GROUPS.map,
            description: 'Connect two places (or change/remove a connection): doors between rooms, streets between buildings, roads between cities, borders between kingdoms. Default "from": where the player is.',
            inputSchema: {
                type: 'object',
                properties: {
                    from: { ...PLACE_PARAM, description: 'First place (default: where the player is).' },
                    to: { ...PLACE_PARAM, description: 'Second place.' },
                    description: { type: 'string', description: 'How they connect: door, road (2 days north), stairs, portal...' },
                    two_way: { type: 'boolean', description: 'Default true.' },
                    locked: { type: 'boolean', description: 'Locked/blocked.' },
                    hidden: { type: 'boolean', description: 'Secret (not shown to the player in the prompt).' },
                    remove: { type: 'boolean', description: 'Remove the connection instead.' },
                },
                required: ['to'],
            },
            run: (args, context) => map.connect({
                from: args.from,
                to: args.to,
                description: args.description,
                twoWay: args.two_way,
                hidden: args.hidden,
                locked: args.locked,
                remove: args.remove === true,
                runId: context.runId,
            }),
            summarize: (args, result) => (result.removed ? `Removeu a conexão ${result.removed}` : `Conectou ${result.connected}`),
        },
        {
            name: 'map_move',
            group: TOOL_GROUPS.map,
            description: 'Move the player (default) or an NPC to a place. Do it EVERY time the player changes location in the story, so the location in the prompt stays correct. "who" can be an NPC with a sheet or a resident without a sheet; to "none" takes an NPC off the map.',
            inputSchema: {
                type: 'object',
                properties: {
                    to: { ...PLACE_PARAM, description: 'Destination place.' },
                    who: { type: 'string', description: 'Default: the player. Or an NPC name.' },
                },
                required: ['to'],
            },
            run: (args, context) => map.move({ to: args.to, who: args.who, runId: context.runId }),
            summarize: (args, result) => `Moveu ${result.moved === 'player' ? 'o jogador' : result.moved} para ${result.to}`,
        },
        {
            name: 'map_search',
            group: TOOL_GROUPS.map,
            description: 'Search places by name, type, description or residents (ignores accents/case).',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    limit: { type: 'integer', description: 'Maximum results (default 20).' },
                },
                required: ['query'],
            },
            run: args => map.search({ query: args.query, limit: args.limit }),
            summarize: (args, result) => `Buscou "${args.query}" no mapa (${result.results.length})`,
        },
        {
            name: 'sheet_money',
            group: TOOL_GROUPS.system,
            description: 'Money of a sheet (the currency name is the user\'s, e.g. "Moedas"). "delta": gain (positive) or spend (negative); "set" for an exact amount; with "to", pay that amount to another sheet (shop, bribe, reward between characters). Spending more than the sheet has is refused. Update it every time the story involves buying, selling, paying, looting or receiving money.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    delta: { type: 'integer', description: 'Change: 30 (gain) or -15 (spend). With "to": the amount paid.' },
                    set: { type: 'integer', description: 'Exact new amount (instead of delta).' },
                    to: { type: 'string', description: 'Another sheet that receives the money.' },
                    reason: { type: 'string', description: 'What it was for, e.g. "espada curta".' },
                },
            },
            run: (args, context) => system.money(args.sheet, { delta: args.delta, set: args.set, to: args.to, reason: args.reason, runId: context.runId }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'sheet_rest',
            group: TOOL_GROUPS.system,
            description: 'Rest for one sheet, several, the "party" (player + allies) or "all" sheets in the scene. "long" (a night\'s sleep, default): every resource back to its maximum and conditions with a duration end. "short" (a pause of about an hour): each resource recovers half of its maximum. Then advance the clock with game_time.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: { type: 'string', description: 'Sheet name, "party" or "all". Default: the player.' },
                    sheets: { type: 'array', items: { type: 'string', description: 'Sheet name.' }, description: 'Several sheets at once.' },
                    kind: { type: 'string', enum: ['long', 'short'], description: 'Default "long".' },
                },
            },
            run: (args, context) => system.rest(args.sheets?.length ? args.sheets : args.sheet, { kind: args.kind ?? 'long', runId: context.runId }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'roll_dice',
            group: TOOL_GROUPS.system,
            description: 'Roll a free dice expression that is not a check: damage without an ability ("1d8+2"), random tables and chances ("1d100", "1d6"), loot ("3d6" coins). Attribute/skill names can be used as terms ("1d8+FOR"), from "sheet" or the player. Use the total exactly as returned; never invent numbers. For checks against a difficulty use system_roll instead.',
            inputSchema: {
                type: 'object',
                properties: {
                    expression: { type: 'string', description: 'Dice and numbers, e.g. "2d6+3", "1d100", "d20-1", "1d8+FOR".' },
                    sheet: { type: 'string', description: 'Sheet whose attributes/skills may appear in the expression (optional).' },
                    reason: { type: 'string', description: 'What it is for, e.g. "dano da queda".' },
                    secret: { type: 'boolean', description: 'Narrator-only: do not reveal the roll.' },
                },
                required: ['expression'],
            },
            run: args => system.rollDice({ expression: args.expression, sheet: args.sheet, reason: args.reason, secret: args.secret === true }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'sheet_condition',
            group: TOOL_GROUPS.system,
            description: 'Add, update, remove or clear a CONDITION on a sheet: poisoned, stunned, blessed, prone, hidden, exhausted... A condition can change checks (value + target: "checks" = every check, or a skill/attribute/stat like "Defesa") and can last a number of combat rounds (it ends by itself when rounds run out; without rounds it lasts until removed). Conditions are applied automatically to system_roll and shown in the game state.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'remove', 'clear'], description: '"add" also updates an existing condition with the same name. Default "add".' },
                    name: { type: 'string', description: 'Condition name, e.g. "Envenenado".' },
                    description: { type: 'string', description: 'What it does in the story (e.g. "loses 1 Vida at the start of each turn").' },
                    target: { type: 'string', description: '"checks" (all checks) or a skill, attribute or stat name. Needed if value is set.' },
                    value: { type: 'integer', description: 'Modifier while the condition lasts, e.g. -2 or +1.' },
                    rounds: { type: 'integer', description: 'How many combat rounds it lasts. Omit for "until removed".' },
                },
                required: ['sheet'],
            },
            run: (args, context) => system.condition(args.sheet, {
                action: args.action ?? 'add',
                name: args.name,
                description: args.description,
                target: args.target,
                value: args.value,
                rounds: args.rounds,
                runId: context.runId,
            }),
            summarize: (args, result) => (result.removed !== undefined && Array.isArray(result.removed)
                ? `Limpou as condições de ${result.sheet}`
                : result.removed ? `${result.sheet}: sem ${result.removed}` : `${result.sheet}: ${result.added ?? result.updated}`),
        },
        {
            name: 'combat',
            group: TOOL_GROUPS.campaign,
            description: 'Combat tracker for this chat. NPCs at 0 Vida are skipped. "start" with the participants (sheet names roll initiative automatically; creatures without a sheet roll 1d20, or take a fixed value written as "Lobo 2: 12") and returns the turn order. Then narrate ONE turn at a time and call "next" when a creature has acted: on each new round, conditions with a duration lose a round. "add"/"remove" participants (reinforcements, fled, died), "end" when the fight is over, "status" to see whose turn it is. The current round, order and whose turn it is also appear in the game state in the prompt.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['start', 'next', 'add', 'remove', 'end', 'status'], description: 'Default "status".' },
                    participants: {
                        type: 'array',
                        description: 'For start/add/remove: sheet or creature names, e.g. ["Aria", "Goblin 1", "Lobo: 12"] (the number is a fixed initiative, optional).',
                        items: { type: 'string', description: 'Name.' },
                    },
                },
            },
            accepts: { participants: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, initiative: { type: 'integer' } } } } },
            run: (args, context) => campaign.combat({ action: args.action ?? 'status', participants: args.participants, runId: context.runId }),
            summarize: (args, result) => (result.active
                ? `Combate: rodada ${result.round}, vez de ${result.turn_of}`
                : result.ended_after_rounds ? `Fim do combate (${result.ended_after_rounds} rodada(s))` : 'Sem combate'),
        },
        {
            name: 'quest',
            group: TOOL_GROUPS.campaign,
            description: 'Quest journal of this chat: missions, jobs, promises, mysteries the player is pursuing. "create" when the player accepts or discovers a goal (title, description, objectives, giver, reward, secret = narrator-only truth). "update" to add/complete/uncheck/remove objectives (by number or text) and change fields. "complete" or "fail" when the story resolves it, "reopen", "remove", "list". Active quests and their pending objectives appear in the game state in the prompt.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['create', 'update', 'complete', 'fail', 'reopen', 'remove', 'list'], description: 'Default "list".' },
                    quest: { type: 'string', description: 'Existing quest title (or part of it) for update/complete/fail/reopen/remove.' },
                    title: { type: 'string', description: 'Title (create), or the new title (update).' },
                    description: { type: 'string', description: 'What the quest is about.' },
                    objectives: { type: 'array', items: { type: 'string', description: 'Objective.' }, description: 'Objectives when creating.' },
                    add_objectives: { type: 'array', items: { type: 'string', description: 'Objective.' }, description: 'New objectives.' },
                    complete_objectives: { type: 'array', items: { type: 'string', description: 'Number (1, 2...) or text.' }, description: 'Objectives the player achieved.' },
                    uncheck_objectives: { type: 'array', items: { type: 'string', description: 'Number or text.' }, description: 'Objectives to mark as not done again.' },
                    remove_objectives: { type: 'array', items: { type: 'string', description: 'Number or text.' }, description: 'Objectives that no longer apply.' },
                    giver: { type: 'string', description: 'Who gave the quest.' },
                    reward: { type: 'string', description: 'Promised reward.' },
                    secret: { type: 'string', description: 'Narrator-only truth (twist, real culprit...). Never reveal it directly.' },
                },
            },
            run: (args, context) => campaign.quest({
                action: args.action ?? 'list',
                quest: args.quest,
                title: args.title,
                description: args.description,
                objectives: args.objectives,
                addObjectives: args.add_objectives,
                completeObjectives: args.complete_objectives,
                uncheckObjectives: args.uncheck_objectives,
                removeObjectives: args.remove_objectives,
                giver: args.giver,
                reward: args.reward,
                secret: args.secret,
                runId: context.runId,
            }),
            summarize: (args, result) => {
                if (result.created) return `Nova missão: ${result.created.title}`;
                if (result.removed) return `Removeu a missão ${result.removed}`;
                if (result.quest) return `Missão ${result.quest.title} (${result.quest.status})`;
                return `Missões: ${result.active?.length ?? 0} ativa(s)`;
            },
        },
        {
            name: 'game_time',
            group: TOOL_GROUPS.campaign,
            description: 'In-game clock and weather of this chat. Advance time when it passes in the story (travel, rest, waiting): advance_minutes/hours/days, or set_time ("HH:MM" or dawn/noon/dusk/night; an earlier hour moves to the next day) and set_day. Change "weather" when it changes. With no arguments, shows the current time. The current day, hour and weather appear in the game state in the prompt.',
            inputSchema: {
                type: 'object',
                properties: {
                    advance_minutes: { type: 'integer', description: 'Minutes that passed.' },
                    advance_hours: { type: 'integer', description: 'Hours that passed (e.g. 8 for a night of sleep).' },
                    advance_days: { type: 'integer', description: 'Days that passed.' },
                    set_time: { type: 'string', description: '"14:30", or dawn, morning, noon, afternoon, dusk, night, midnight.' },
                    set_day: { type: 'integer', description: 'Day number (starts at 1).' },
                    weather: { type: 'string', description: 'Weather now, e.g. "chuva fina", "neblina".' },
                    note: { type: 'string', description: 'Short note shown with the time (season, festival, "lua cheia").' },
                },
            },
            run: (args, context) => campaign.time({
                advanceMinutes: args.advance_minutes,
                advanceHours: args.advance_hours,
                advanceDays: args.advance_days,
                setTime: args.set_time,
                setDay: args.set_day,
                weather: args.weather,
                note: args.note,
                runId: context.runId,
            }),
            summarize: (args, result) => `Tempo: ${result.now}`,
        },
        {
            name: 'map_delete',
            group: TOOL_GROUPS.map,
            description: 'Delete a place (destroyed, never existed). With places inside it, pass recursive: true.',
            inputSchema: {
                type: 'object',
                properties: {
                    place: PLACE_PARAM,
                    recursive: { type: 'boolean', description: 'Also delete the places inside.' },
                },
                required: ['place'],
            },
            run: (args, context) => map.deletePlace({ place: args.place, recursive: args.recursive === true, runId: context.runId }),
            summarize: (args, result) => `Excluiu o lugar ${result.deleted} (${result.places_removed})`,
        },
    ];
}

export class AgentToolBridge {
    /**
     * @param {{ definitions: ReturnType<typeof buildToolDefinitions>, activity: import('./activity.js').ActivityLog, getSettings: () => Record<string, any> }} options
     */
    constructor({ definitions, activity, getSettings }) {
        this.definitions = definitions;
        this.activity = activity;
        this.getSettings = getSettings;
        /** @type {Map<string, string>} nome -> id estável */
        this.registered = new Map();
        this.errors = [];
    }

    get agentApi() {
        return globalThis.__TAURITAVERN__?.api?.agent;
    }

    isAvailable() {
        return typeof this.agentApi?.tools?.register === 'function';
    }

    isGroupEnabled(group) {
        return this.getSettings()[group] !== false;
    }

    /** Ligada nas configurações e útil para o sistema atual (ex.: transformações). */
    isToolEnabled(definition) {
        return this.isGroupEnabled(definition.group) && definition.when?.() !== false;
    }

    toolId(name) {
        return this.registered.get(name) ?? `extension/${EXTENSION_ID}:${name}`;
    }

    async registerAll() {
        if (!this.isAvailable()) return;
        const tools = this.agentApi.tools;
        this.errors = [];
        for (const definition of this.definitions) {
            if (this.registered.has(definition.name)) continue;
            try {
                await tools.register({
                    extensionId: EXTENSION_ID,
                    name: definition.name,
                    description: definition.description,
                    inputSchema: definition.inputSchema,
                    contexts: ['chat', 'session'],
                    enabled: this.isToolEnabled(definition),
                }, (args, context) => this.execute(definition, args, context));
                this.registered.set(definition.name, `extension/${EXTENSION_ID}:${definition.name}`);
            } catch (error) {
                const message = errorMessage(error);
                if (message.includes('already_registered')) {
                    this.registered.set(definition.name, `extension/${EXTENSION_ID}:${definition.name}`);
                    continue;
                }
                console.error(LOG_PREFIX, `Falha ao registrar a ferramenta ${definition.name}`, error);
                this.errors.push({ name: definition.name, message });
            }
        }
        await this.resolveIds();
    }

    /** Usa os ids que o próprio host informa, caso o formato mude no futuro. */
    async resolveIds() {
        try {
            const result = await this.agentApi.tools.list();
            for (const tool of result?.tools ?? []) {
                if (tool.source === 'extension' && tool.extensionId === EXTENSION_ID && this.registered.has(tool.nativeName)) {
                    this.registered.set(tool.nativeName, tool.id);
                }
            }
        } catch (error) {
            console.warn(LOG_PREFIX, 'Não consegui listar as ferramentas do Agent', error);
        }
    }

    async applyEnabledState() {
        if (!this.isAvailable()) return;
        for (const definition of this.definitions) {
            if (!this.registered.has(definition.name)) continue;
            try {
                await this.agentApi.tools.setEnabled(this.toolId(definition.name), this.isToolEnabled(definition));
            } catch (error) {
                console.warn(LOG_PREFIX, `Falha ao ligar/desligar ${definition.name}`, error);
            }
        }
    }

    /** Trocar de sistema ou mexer no poder pode ligar ou desligar ferramentas (as que têm `when`). */
    followRules(system) {
        const state = () => this.definitions.filter(definition => definition.when).map(definition => this.isToolEnabled(definition)).join();
        let known = state();
        return system.onChange(async change => {
            if (change.type === 'sheet' || change.type === 'roll') return;
            await system.getDefinition();
            if (state() === known) return;
            known = state();
            await this.applyEnabledState();
        });
    }

    async execute(definition, args, context) {
        const callContext = context ?? {};
        let input = {};
        try {
            input = prepareArgs(definition, args);
            const result = await definition.run(input, callContext);
            let summary = null;
            try { summary = definition.summarize?.(input, result) ?? null; } catch { /* resumo é opcional */ }
            this.activity.add({ tool: definition.name, ok: true, summary, runId: callContext.runId });
            return result;
        } catch (error) {
            const message = errorMessage(error);
            this.activity.add({ tool: definition.name, ok: false, error: message, runId: callContext.runId });
            // Mostra ao modelo quais argumentos chegaram, para ele conseguir se corrigir.
            const received = Object.keys(Object.keys(input).length ? input : args ?? {}).join(', ') || 'none';
            throw new Error(`${message} (arguments received: ${received})`);
        }
    }

    registeredIds() {
        return this.definitions.filter(d => this.registered.has(d.name)).map(d => this.toolId(d.name));
    }

    async listProfiles() {
        const result = await this.agentApi.profiles.list();
        return Array.isArray(result?.profiles) ? result.profiles : [];
    }

    /**
     * Libera as ferramentas registradas num Profile. Com profileId === STUDIO_PROFILE_ID e o Profile
     * ainda inexistente, cria-o como cópia do default-writer (que não pode ser editado).
     */
    async grantToProfile(profileId) {
        const profiles = this.agentApi.profiles;
        const ids = this.registeredIds();
        if (!ids.length) throw new Error('Nenhuma ferramenta do Agent Studio está registrada.');

        const loadProfile = async id => {
            try {
                return (await profiles.load(id))?.profile ?? null;
            } catch (error) {
                console.warn(LOG_PREFIX, `Não consegui carregar o Profile ${id}`, error);
                return null;
            }
        };

        let profile = await loadProfile(profileId);
        let created = false;
        if (!profile) {
            if (profileId !== STUDIO_PROFILE_ID) throw new Error(`Profile "${profileId}" não encontrado.`);
            const base = await loadProfile(BASE_PROFILE_ID);
            if (!base) throw new Error('Não encontrei o Profile default-writer para copiar.');
            profile = structuredClone(base);
            profile.id = STUDIO_PROFILE_ID;
            profile.displayName = 'Agent Studio Writer';
            profile.description = 'Cópia do Default Writer com as ferramentas do Agent Studio (estúdio de arquivos, lorebooks e fichas de RPG).';
            created = true;
        } else {
            profile = structuredClone(profile);
        }

        profile.tools = profile.tools ?? {};
        const allow = Array.isArray(profile.tools.allow) ? profile.tools.allow : [];
        const added = ids.filter(id => !allow.includes(id));
        profile.tools.allow = [...allow, ...added];
        if (Array.isArray(profile.tools.deny)) {
            profile.tools.deny = profile.tools.deny.filter(id => !ids.includes(id));
        }
        await profiles.save(profile);
        return { profileId: profile.id, displayName: profile.displayName, created, added: added.length };
    }

    /** Quantas ferramentas do plugin um Profile libera (e quantas estão desligadas nas configurações). */
    async profileCoverage(profileId = STUDIO_PROFILE_ID) {
        if (!this.isAvailable()) return null;
        const ids = this.registeredIds();
        const disabled = this.definitions.filter(d => this.registered.has(d.name) && !this.isGroupEnabled(d.group)).length;
        let profile = null;
        try {
            profile = (await this.agentApi.profiles.load(profileId))?.profile ?? null;
        } catch {
            profile = null;
        }
        if (!profile) return { exists: false, granted: 0, total: ids.length, disabled };
        const allow = Array.isArray(profile.tools?.allow) ? profile.tools.allow : [];
        const deny = Array.isArray(profile.tools?.deny) ? profile.tools.deny : [];
        const granted = ids.filter(id => allow.includes(id) && !deny.includes(id)).length;
        return { exists: true, granted, total: ids.length, disabled, displayName: profile.displayName };
    }

    /** Se o Profile "Agent Studio Writer" já existe, libera nele as ferramentas novas desta versão. */
    async syncStudioProfile() {
        if (!this.isAvailable()) return null;
        let profile = null;
        try {
            profile = (await this.agentApi.profiles.load(STUDIO_PROFILE_ID))?.profile ?? null;
        } catch {
            return null;
        }
        if (!profile) return null;
        const allow = Array.isArray(profile.tools?.allow) ? profile.tools.allow : [];
        if (this.registeredIds().every(id => allow.includes(id))) return null;
        return this.grantToProfile(STUDIO_PROFILE_ID);
    }
}
