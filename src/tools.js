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

const PLACE_PARAM = { type: 'string', description: 'Place name, or path like "Solenne/Taverna do Corvo".' };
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

const SHEET_PARAM = { type: 'string', description: 'Sheet name. Omit for the player.' };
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
    power: { type: 'string', description: 'Real strength in the user\'s power system, if there is one: "9000" or "Ninjutsu 4, Taijutsu 3.5". "+500", "+10%" and "Ninjutsu +1" change the current value.' },
    power_shown: { type: 'string', description: 'Power they appear to have while hiding it, e.g. "5"; "none" stops hiding.' },
};
const ABILITY_PROPERTIES = {
    name: { type: 'string', description: 'Ability name.' },
    description: { type: 'string', description: 'What it does.' },
    cost: { type: 'integer', description: 'Cost per use (0 = free).' },
    cost_resource: { type: 'string', description: 'Resource paid (default Mana).' },
    check: { type: 'string', description: 'Skill or attribute rolled to hit. Omit if it always works.' },
    effect: { type: 'string', description: 'Dice like "2d6+FOR", rolled on use, or text.' },
    effect_mode: { type: 'string', enum: ['none', 'damage', 'heal'], description: '"damage" takes from the target\'s Vida on a hit, "heal" restores, "none" only rolls (default).' },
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

const ROLE_PARAM = { type: 'string', enum: ['npc', 'ally', 'enemy', 'monster', 'boss'], description: '"ally" accompanies the player; enemy, monster and boss are hostile.' };
/** Listas completas que as ferramentas de ficha continuam aceitando no lugar do texto curto. */
const SHEET_ACCEPTS = {
    power: POWER_VALUES,
    // Texto, lista ou objeto: quem lê é traits.js (ou looks.js).
    tags: {},
    traits: {},
    body: {},
    attributes: ATTRIBUTE_VALUES,
    skills: SKILL_VALUES,
    resources: RESOURCE_VALUES,
    stats: STAT_VALUES,
};
const THREAT_PARAM = { type: 'string', enum: ['weak', 'common', 'strong', 'elite', 'boss'], description: 'Power level: fills attributes, Vida, Defesa and an attack that fit the user\'s system. Values you also pass win.' };
/** Quem é o NPC: vale para criar e editar fichas. */
const PROFILE_PROPERTIES = {
    description: { type: 'string', description: 'Who they are, in free text.' },
    type: { type: 'string', description: 'Short type: "ferreiro", "lobo".' },
    appearance: { type: 'string', description: 'Overall look.' },
    personality: { type: 'string', description: 'How they act and speak.' },
    goal: { type: 'string', description: 'What they want.' },
    secret: { type: 'string', description: 'Narrator-only truth; never reveal it directly.' },
};
/** Aparência em partes, tags e características: marcas curtas que qualquer ficha pode ter. */
const MARK_PROPERTIES = {
    body: { type: 'string', description: 'Looks by part, e.g. "Cabelo: azul, 50 cm; Olhos: verdes". The others stay; "Barba: none" removes.' },
    tags: { type: 'string', description: 'Short labels, e.g. "Konoha, Genin". A plain list replaces them; "+Jonin, -Genin" adds and removes.' },
    traits: { type: 'string', description: 'Named characteristics, e.g. "Afinidades: Elétrico, Vento; Clã: Uchiha". The others stay. "Afinidades: +Fogo" adds a value; "Clã: none" removes it.' },
};
const ITEM_PROPERTIES = {
    name: { type: 'string', description: 'Item name (or new name).' },
    description: { type: 'string', description: 'What it is.' },
    quantity: { type: 'integer', description: 'Exact quantity (default 1).' },
    slot: { type: 'string', description: 'Body slot ("Torso", "Mão principal"), "mochila", or "natural" for claws and fangs.' },
    bonus_target: { type: 'string', description: 'What it improves while equipped, e.g. "Defesa".' },
    bonus_value: { type: 'integer', description: 'Size of that bonus; 0 removes it.' },
    kind: { type: 'string', enum: ['weapon', 'armor', 'consumable', 'tool', 'other'], description: 'Item type.' },
    attack: { type: 'string', description: 'Weapon: skill or attribute rolled to hit.' },
    damage: { type: 'string', description: 'Weapon: dice, e.g. "1d8+FOR".' },
    damage_type: { type: 'string', description: 'Weapon: "corte", "fogo"...' },
    range: { type: 'string', description: 'Weapon: "corpo a corpo", "30 m"...' },
    critical: { type: 'string', description: 'Weapon: "19", "x3" or "19/x3" (default 20/x2).' },
    effect: { type: 'string', description: 'On use: dice like "2d4+2", or text.' },
    effect_resource: { type: 'string', description: 'Resource it changes (default Vida).' },
    effect_mode: { type: 'string', enum: ['heal', 'damage', 'none'], description: '"heal" (default), "damage" or "none".' },
    value: { type: 'integer', description: 'Price.' },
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
        tags: args.tags,
        traits: args.traits,
        body: args.body,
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

const ATTRIBUTES_TEXT = { type: 'string', description: `Attribute scores, e.g. ${EXAMPLES.attributes}.` };
const SKILLS_TEXT = { type: 'string', description: `Training and/or extra bonus, e.g. ${EXAMPLES.skills}. "none" removes the training.` };
const RESOURCES_TEXT = { type: 'string', description: `Maximums, e.g. ${EXAMPLES.resources}; "Vida 12/30" also sets the current value.` };
const STATS_TEXT = { type: 'string', description: `Stat bonuses, e.g. ${EXAMPLES.stats}.` };
const LORE_LINK_TEXT = { type: 'string', description: 'Their lorebook entry, as "Lorebook name #uid": the sheet then persists in every chat with that lorebook.' };
const LORE_REFS_TEXT = { type: 'string', description: 'Lorebook entries active only while the player is here, as "Lorebook name #3; Other #7".' };
const RESIDENTS_TEXT = { type: 'string', description: `People there without a sheet, e.g. ${EXAMPLES.residents}.` };
const ABILITY_FIELDS_TEXT = { type: 'string', description: `The user's extra fields, e.g. ${EXAMPLES.fields}.` };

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
        comment: { type: 'string', description: 'Title shown to the user (not sent to the model).' },
        content: { type: 'string', description: 'Text inserted into the prompt when the entry activates.' },
        key: { type: 'array', items: { type: 'string' }, description: 'Trigger keywords (case-insensitive; "/regex/i" also works).' },
        keysecondary: { type: 'array', items: { type: 'string' }, description: 'Optional secondary keywords.' },
        selective: { type: 'boolean', description: 'Use secondary keywords (default true; only matters when keysecondary is not empty).' },
        selectiveLogic: { type: 'integer', description: 'How secondary keys combine: 0 = AND ANY (default), 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL.' },
        constant: { type: 'boolean', description: 'Always active, without keywords.' },
        disable: { type: 'boolean', description: 'Turned off without deleting.' },
        position: { type: 'integer', description: '0 before the character (default), 1 after it, 2/3 top/bottom of Author\'s Note, 4 in the chat at "depth", 5/6 top/bottom of examples, 7 outlet.' },
        depth: { type: 'integer', description: 'Position 4: messages from the end (default 4).' },
        role: { type: 'integer', description: 'Position 4: 0 system (default), 1 user, 2 assistant.' },
        order: { type: 'integer', description: 'Higher = later in the prompt (default 100).' },
        probability: { type: 'integer', description: 'Chance 0-100 (default 100).' },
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
        description: `Rare fields, e.g. ${EXAMPLES.otherFields}. Also: selectiveLogic, delay, group, groupWeight, groupOverride, scanDepth, caseSensitive, matchWholeWords, excludeRecursion, preventRecursion, delayUntilRecursion, outletName, ignoreBudget.`,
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
    sheet_list: { role: ['kind', 'papel'], tag: ['tags', 'trait', 'filter', 'marca'] },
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
        description: ['descricao', 'bio', 'biography', 'background', 'about', 'historia'],
        appearance: ['looks', 'aparencia'],
        body: ['body_parts', 'appearance_parts', 'physical', 'corpo'],
        personality: ['personalidade'],
        tags: ['labels', 'etiquetas', 'marcas'],
        traits: ['characteristics', 'caracteristicas', 'features', 'tracos'],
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
        description: ['descricao', 'bio', 'biography', 'background', 'about', 'historia'],
        appearance: ['looks', 'aparencia'],
        body: ['body_parts', 'appearance_parts', 'physical', 'corpo'],
        personality: ['personalidade'],
        tags: ['labels', 'etiquetas', 'marcas', 'tag'],
        traits: ['characteristics', 'caracteristicas', 'features', 'tracos', 'trait'],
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

const STUDIO_INTRO = 'The Agent Studio is the user\'s permanent file space, shared by all chats (unlike the per-run workspace): world notes, drafts, plans. Paths use "/", e.g. "worlds/Aetheria/geography.md".';

/**
 * @param {{ fs: import('./studio-fs.js').StudioFS, lore: import('./lorebook.js').LorebookService }} services
 */
export function buildToolDefinitions({ fs, lore, system, map, campaign, bestiary }) {
    return [
        // ---------- estúdio ----------
        {
            name: 'studio_list',
            group: TOOL_GROUPS.studio,
            description: `${STUDIO_INTRO} Lists folders and files: look before creating one, to reuse the existing organization.`,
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
            description: 'Read a text file of the Agent Studio. Long files come in pages: continue with the start_line (and start_char) the result gives.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path.' },
                    start_line: { type: 'integer', description: 'First line (default 1).' },
                    start_char: { type: 'integer', description: 'Only to continue a very long line.' },
                    line_count: { type: 'integer', description: 'Lines to read (default: all).' },
                    max_chars: { type: 'integer', description: 'Default 20000, max 60000.' },
                },
                required: ['path'],
            },
            run: args => fs.read({ path: args.path, startLine: args.start_line, startChar: args.start_char, lineCount: args.line_count, maxChars: args.max_chars }),
            summarize: args => `Leu ${args.path}`,
        },
        {
            name: 'studio_write',
            group: TOOL_GROUPS.studio,
            description: 'Create or overwrite a text file (Markdown) in the Agent Studio. "append" adds to the end. Folders are created automatically. For small changes use studio_edit.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path, e.g. "characters/Lyra.md".' },
                    content: { type: 'string', description: 'Text to write.' },
                    mode: { type: 'string', enum: ['replace', 'append'], description: 'Default "replace".' },
                },
                required: ['path', 'content'],
            },
            run: (args, context) => fs.write({ path: args.path, content: args.content, mode: args.mode ?? 'replace', runId: context.runId }),
            summarize: (args, result) => `${result.created ? 'Criou' : (args.mode === 'append' ? 'Acrescentou em' : 'Reescreveu')} ${result.path} (${result.size} caracteres)`,
        },
        {
            name: 'studio_edit',
            group: TOOL_GROUPS.studio,
            description: 'Replace an exact snippet in an Agent Studio file. old_string must match exactly and be unique, unless replace_all is true. Read the file first.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File path.' },
                    old_string: { type: 'string', description: 'Exact text to find.' },
                    new_string: { type: 'string', description: 'Replacement (empty deletes it).' },
                    replace_all: { type: 'boolean', description: 'Replace every occurrence.' },
                },
                required: ['path', 'old_string', 'new_string'],
            },
            run: (args, context) => fs.edit({ path: args.path, oldString: args.old_string, newString: args.new_string, replaceAll: args.replace_all === true, runId: context.runId }),
            summarize: (args, result) => `Editou ${result.path} (${result.replacements} troca${result.replacements === 1 ? '' : 's'})`,
        },
        {
            name: 'studio_search',
            group: TOOL_GROUPS.studio,
            description: 'Search text in the names and contents of Agent Studio files. Returns path, line number and line.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    path: { type: 'string', description: 'Only inside this folder.' },
                    limit: { type: 'integer', description: 'Default 20, max 100.' },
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
            description: 'Create an empty Agent Studio folder (studio_write already creates missing ones).',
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
            description: 'Move or rename a file or folder in the Agent Studio. "to" can be an existing folder; "" is the root.',
            inputSchema: {
                type: 'object',
                properties: {
                    from: { type: 'string', description: 'Current path.' },
                    to: { type: 'string', description: 'New path or destination folder.' },
                },
                required: ['from', 'to'],
            },
            run: (args, context) => fs.move({ from: args.from, to: args.to ?? '', runId: context.runId }),
            summarize: (args, result) => (result.moved ? `Moveu ${result.from} → ${result.to}` : `Nada a mover (${result.from})`),
        },
        {
            name: 'studio_delete',
            group: TOOL_GROUPS.studio,
            description: 'Delete a file, or a folder with its contents, from the Agent Studio (the user can restore it from the trash). Only when the user clearly wants it.',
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
            description: 'List the user\'s lorebooks (World Info). "active_for" tells where each one is in use now (global, character, chat, persona); empty = not active in this chat.',
            inputSchema: {
                type: 'object',
                properties: {
                    include_counts: { type: 'boolean', description: 'Also count the entries (slower).' },
                },
            },
            run: args => lore.list({ includeCounts: args.include_counts === true }),
            summarize: (args, result) => `Listou ${result.total} lorebooks`,
        },
        {
            name: 'lorebook_read',
            group: TOOL_GROUPS.loreRead,
            description: 'Read a lorebook. Without "uids": a summary of the entries, in pages (continue with "offset"). With "uids": those entries in full.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name.' },
                    uids: { type: 'array', items: { type: 'integer' }, description: 'Entries to read in full (max 25).' },
                    offset: { type: 'integer', description: 'Where the page starts.' },
                    limit: { type: 'integer', description: 'Page size (default 100).' },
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
            description: 'Search lorebook entries by title, keywords and content.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    books: { type: 'array', items: { type: 'string' }, description: 'Only these lorebooks (default: all).' },
                    limit: { type: 'integer', description: 'Default 20, max 100.' },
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
            description: 'Create a lorebook entry. Besides "content", normally set "comment" (title) and "key" (triggers), or "constant": true. A backup is saved first.',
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
            description: 'Change a lorebook entry; only the fields you pass change. For a small change in a long content, pass old_string and new_string instead of "content". A backup is saved first.',
            inputSchema: {
                type: 'object',
                properties: {
                    book: { type: 'string', description: 'Lorebook name.' },
                    uid: { type: 'integer', description: 'Entry uid.' },
                    old_string: { type: 'string', description: 'Exact text to find in the content.' },
                    new_string: { type: 'string', description: 'Text that replaces it.' },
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
            description: 'Delete a lorebook entry (a backup is saved first). If it may be needed again, prefer "disable": true.',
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
            description: 'Create an empty lorebook. It starts inactive: tell the user to activate it in World Info.',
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
            description: 'The user\'s RPG rules: dice method, attributes, skills and training levels, resources (Vida, Mana), stats (Defesa = DC to hit), power system, characteristics, ability fields and body slots. No levels or XP. Read it once before working with sheets or checks.',
            inputSchema: {
                type: 'object',
                properties: {
                    section: { type: 'string', enum: ['all', 'rules', 'attributes', 'skills', 'resources', 'stats', 'power', 'traits', 'abilities', 'items'], description: 'Default "all".' },
                },
            },
            run: args => system.systemInfo({ section: args.section }),
            summarize: () => 'Consultou as regras do sistema',
        },
        {
            name: 'sheet_list',
            group: TOOL_GROUPS.system,
            description: 'List the sheets of this chat with resources, defense, power, tags and abilities: the player, the NPCs of this chat ("chat") and those of active lorebooks ("lorebook").',
            inputSchema: {
                type: 'object',
                properties: {
                    location: { type: 'string', enum: ['all', 'player', 'chat', 'lorebook'], description: 'Default "all".' },
                    role: { type: 'string', enum: ['npc', 'ally', 'enemy', 'monster', 'boss'], description: 'Only this role.' },
                    tag: { type: 'string', description: 'Only who has this tag or characteristic, e.g. "Konoha".' },
                },
            },
            run: args => system.listSheets({ location: args.location, role: args.role, tag: args.tag }),
            summarize: (args, result) => `Listou ${result.sheets.length} ficha(s)`,
        },
        {
            name: 'sheet_read',
            group: TOOL_GROUPS.system,
            description: 'Read a full sheet: who they are, resources, stats, attributes, skills, abilities, items, conditions and notes.',
            inputSchema: { type: 'object', properties: { sheet: SHEET_PARAM } },
            run: args => system.readSheet(args.sheet),
            summarize: (args, result) => `Leu a ficha de ${result.name}`,
        },
        {
            name: 'sheet_create',
            group: TOOL_GROUPS.system,
            description: 'Create an NPC or creature sheet in ONE call. "threat" fills balanced numbers and a basic attack; "count" makes a numbered group ("Goblin 1", "Goblin 2"). It lives in this chat; for a recurring character with a lorebook entry, pass link_lorebook. Check the bestiary first.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Character name.' },
                    role: ROLE_PARAM,
                    threat: THREAT_PARAM,
                    count: { type: 'integer', description: 'How many equal creatures (default 1, max 20).' },
                    ...POWER_PROPERTIES,
                    ...PROFILE_PROPERTIES,
                    ...MARK_PROPERTIES,
                    attitude: { type: 'string', description: 'Feeling about the player: hostil, desconfiado, neutro, amigável, aliado.' },
                    money: { type: 'integer', description: 'Money they carry.' },
                    notes: { type: 'string', description: 'Short notes.' },
                    attributes: ATTRIBUTES_TEXT,
                    skills: SKILLS_TEXT,
                    resources: RESOURCES_TEXT,
                    stats: STATS_TEXT,
                    abilities: {
                        type: 'array',
                        description: 'Up to 3 signature abilities; more with sheet_ability.',
                        items: { type: 'object', properties: pick(ABILITY_PROPERTIES, ['name', 'description', 'cost', 'check', 'effect', 'effect_mode']), required: ['name'] },
                    },
                    items: {
                        type: 'array',
                        description: 'Main items; more with sheet_item.',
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
                tags: args.tags,
                traits: args.traits,
                body: args.body,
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
            description: 'Change a sheet, the player\'s included; only what you pass changes. For damage, healing or spending use sheet_resource; for abilities sheet_ability; for items sheet_item.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    name: { type: 'string', description: 'New name.' },
                    role: ROLE_PARAM,
                    threat: { ...THREAT_PARAM, description: 'New power level: REPLACES attributes, Vida, Defesa and training.' },
                    ...POWER_PROPERTIES,
                    ...PROFILE_PROPERTIES,
                    ...MARK_PROPERTIES,
                    notes: { type: 'string', description: 'New notes (replaces them).' },
                    attitude: { type: 'string', description: 'Feeling about the player now. Update it when the relationship changes.' },
                    attributes: ATTRIBUTES_TEXT,
                    skills: SKILLS_TEXT,
                    stats: STATS_TEXT,
                    resources: RESOURCES_TEXT,
                    link_lorebook: LORE_LINK_TEXT,
                    unlink_lorebook: { type: 'boolean', description: 'Move a lorebook sheet back to this chat only.' },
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
            description: 'Put a character into a transformation of the user\'s power system, out of it ("form": "base"), or unlock one. Power, bonuses, cost and duration are applied automatically. The available ones are in the game state.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    form: { type: 'string', description: 'Transformation name, e.g. "Kaioken", or "base".' },
                    action: { type: 'string', enum: ['enter', 'leave', 'unlock'], description: 'Default "enter". "unlock" only teaches it.' },
                    effect: { type: 'string', description: 'Only for a "variável" form or a new one: "x3", "+500", "+30%".' },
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
            description: 'Change a resource (Vida, Mana...): "delta" for damage, healing or spending, or "set" for an exact value. Do it whenever the story causes it.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    resource: { type: 'string', description: 'e.g. "Vida".' },
                    delta: { type: 'integer', description: '-4 = damage, 3 = healing.' },
                    set: { type: 'integer', description: 'Exact new value.' },
                },
                required: ['resource'],
            },
            run: (args, context) => system.adjustResource(args.sheet, { resource: args.resource, delta: args.delta, set: args.set, runId: context.runId }),
            summarize: (args, result) => `${result.resource} de ${result.sheet}: ${result.before} → ${result.after}/${result.max}`,
        },
        {
            name: 'sheet_ability',
            group: TOOL_GROUPS.system,
            description: 'Add, update or remove an ability (spell, power, technique). For update/remove pass its current name in "ability"; only the fields you pass change.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'update', 'remove'], description: 'Default "add".' },
                    ability: { type: 'string', description: 'Current name (update/remove).' },
                    ...ABILITY_PROPERTIES,
                    name: { type: 'string', description: 'Name (add) or new name (update).' },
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
            description: 'Use an ability: pays the cost, rolls the check against the target\'s defense (or dc), rolls the effect and applies the damage or healing. The sheets are already updated: narrate the result as it is.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    ability: { type: 'string', description: 'Ability name.' },
                    target: { type: 'string', description: 'Target sheet.' },
                    dc: { type: 'integer', description: 'Fixed difficulty instead of the target\'s defense.' },
                    apply: { type: 'string', enum: ['none', 'damage', 'heal'], description: 'Default: the ability\'s own mode.' },
                    resource: { type: 'string', description: 'Resource affected (default Vida).' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational bonus or penalty.' },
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
            description: 'The user\'s reusable creatures, shared by all chats: "list" and "read" them, "spawn" copies into this chat, "save" a sheet of this chat as a template, "remove" one. Look here before creating a common creature.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['list', 'read', 'spawn', 'save', 'remove'], description: 'Default "list".' },
                    creature: { type: 'string', description: 'Template name.' },
                    count: { type: 'integer', description: 'spawn: how many (default 1, max 20).' },
                    new_name: { type: 'string', description: 'spawn: another name for the copies.' },
                    sheet: { type: 'string', description: 'save: sheet to store.' },
                    query: { type: 'string', description: 'list: filter by name or type.' },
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
            description: 'Delete an NPC sheet that is no longer needed.',
            inputSchema: { type: 'object', properties: { sheet: { type: 'string', description: 'Sheet name or id.' } }, required: ['sheet'] },
            run: (args, context) => system.deleteSheet(args.sheet, { runId: context.runId }),
            summarize: (args, result) => `Excluiu a ficha de ${result.deleted}`,
        },
        {
            name: 'system_roll',
            group: TOOL_GROUPS.system,
            description: 'Roll a check with the user\'s dice method. Give a dc, or "against" a target sheet (uses its defense; for attacks). Conditions and equipment are already included. The outcome is final: narrate it, never invent, change or reroll.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    check: { type: 'string', description: 'Skill, attribute or stat, e.g. "Furtividade".' },
                    dc: { type: 'integer', description: 'Difficulty: 10 easy, 15 medium, 20 hard.' },
                    against: { type: 'string', description: 'Target sheet.' },
                    against_stat: { type: 'string', description: 'Another stat of the target as the DC.' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational, e.g. 2 or -2.' },
                    extra_dice: { type: 'integer', description: '1 or -1 extra dice, for methods with several dice.' },
                    against_check: { type: 'string', description: 'OPPOSED roll: the target rolls this too, e.g. "Percepção"; the higher wins.' },
                    secret: { type: 'boolean', description: 'Narrator-only: do not reveal the roll.' },
                    reason: { type: 'string', description: 'What is attempted, in a few words.' },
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
            description: 'Add, update, remove or transfer an item. Weapons have attack + damage, armor a bonus to "Defesa", consumables an effect. "slot" equips it ("mochila" = backpack); bonuses only count while equipped. "transfer" gives it (or "all", with the money) to the sheet in "to": gifts, trades, loot. To attack or drink, use item_use.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'update', 'remove', 'transfer'], description: 'Default "add" (equal items stack).' },
                    item: { type: 'string', description: 'Current name (update/remove/transfer), or "all".' },
                    to: { type: 'string', description: 'transfer: who receives.' },
                    quantity_delta: { type: 'integer', description: 'e.g. -1 when one is spent.' },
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
            description: 'Use an item. Weapon: rolls the attack against the target\'s defense (or dc) and applies the damage. Consumable: applies the effect to the user (or target) and spends 1. The sheets are already updated: narrate the result as it is.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    item: { type: 'string', description: 'Item name.' },
                    target: { type: 'string', description: 'Who is attacked or receives the effect (default: the user).' },
                    dc: { type: 'integer', description: 'Fixed difficulty, for a target without a sheet.' },
                    mode: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'Default "normal".' },
                    bonus: { type: 'integer', description: 'Situational bonus or penalty.' },
                    apply: { type: 'string', enum: ['damage', 'none'], description: '"none" only rolls.' },
                    resource: { type: 'string', description: 'Resource hit (default Vida).' },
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
            description: 'Look at where the player is, or at another place: summary, details, secret, places inside, exits and who is there. Levels: world (kingdoms) › region (cities, wilds) › local (taverns, rooms).',
            inputSchema: { type: 'object', properties: { place: { ...PLACE_PARAM, description: 'Default: where the player is.' } } },
            run: args => map.look({ place: args.place }),
            summarize: (args, result) => (result.name ? `Olhou o mapa: ${result.path}` : 'Olhou o mapa (vazio)'),
        },
        {
            name: 'map_create',
            group: TOOL_GROUPS.map,
            description: 'Create a place when the story introduces or reaches it. "world" = largest areas, "region" = city or forest (inside a world), "local" = specific place (inside a region or local). Without "parent", it goes inside the current place of the level above.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Place name.' },
                    level: { type: 'string', enum: ['world', 'region', 'local'], description: 'Default: one below the parent.' },
                    parent: { ...PLACE_PARAM, description: 'Containing place.' },
                    type: { type: 'string', description: 'tavern, city, forest...' },
                    summary: { type: 'string', description: '1-2 sentences of what is noticed there.' },
                    details: { type: 'string', description: 'More detail for the narrator.' },
                    secret: { type: 'string', description: 'Only the narrator knows.' },
                    residents: RESIDENTS_TEXT,
                    connect_to: { type: 'string', description: `Existing places it connects to, e.g. ${EXAMPLES.connections}. Marks: (locked), (hidden), (one way).` },
                    lorebook_entries: LORE_REFS_TEXT,
                    known: { type: 'boolean', description: 'Whether the player knows it exists (default true).' },
                    move_player_here: { type: 'boolean', description: 'The player arrives there now.' },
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
            description: 'Change a place; only what you pass changes.',
            inputSchema: {
                type: 'object',
                properties: {
                    place: { ...PLACE_PARAM, description: 'Default: where the player is.' },
                    name: { type: 'string', description: 'New name.' },
                    type: { type: 'string', description: 'New type.' },
                    summary: { type: 'string', description: 'New summary.' },
                    details: { type: 'string', description: 'New details (replaces them).' },
                    secret: { type: 'string', description: 'New secret (replaces it).' },
                    parent: { ...PLACE_PARAM, description: 'Move it inside another place, or "none".' },
                    add_residents: RESIDENTS_TEXT,
                    remove_residents: { type: 'array', items: { type: 'string', description: 'Resident name.' }, description: 'Residents to remove.' },
                    link_lorebook: LORE_REFS_TEXT,
                    unlink_lorebook: { type: 'string', description: 'Lorebook entries to unlink, same format.' },
                    known: { type: 'boolean', description: 'Whether the player knows it.' },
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
            description: 'Connect two places (door, street, road, portal), or change or remove a connection.',
            inputSchema: {
                type: 'object',
                properties: {
                    from: { ...PLACE_PARAM, description: 'Default: where the player is.' },
                    to: { ...PLACE_PARAM, description: 'Second place.' },
                    description: { type: 'string', description: 'How: door, stairs, road (2 days north)...' },
                    two_way: { type: 'boolean', description: 'Default true.' },
                    locked: { type: 'boolean', description: 'Locked or blocked.' },
                    hidden: { type: 'boolean', description: 'Secret: not shown to the player.' },
                    remove: { type: 'boolean', description: 'Remove it instead.' },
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
            description: 'Move the player (default) or an NPC. Do it EVERY time the player changes location. "to": "none" takes an NPC off the map.',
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
            description: 'Search places by name, type, description or residents.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for.' },
                    limit: { type: 'integer', description: 'Default 20.' },
                },
                required: ['query'],
            },
            run: args => map.search({ query: args.query, limit: args.limit }),
            summarize: (args, result) => `Buscou "${args.query}" no mapa (${result.results.length})`,
        },
        {
            name: 'sheet_money',
            group: TOOL_GROUPS.system,
            description: 'Change the money of a sheet: "delta" (30 gain, -15 spend), "set", or "to" to pay another sheet. Spending more than there is is refused. Do it whenever the story involves money.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    delta: { type: 'integer', description: 'Change; with "to", the amount paid.' },
                    set: { type: 'integer', description: 'Exact new amount.' },
                    to: { type: 'string', description: 'Sheet that receives it.' },
                    reason: { type: 'string', description: 'What it was for.' },
                },
            },
            run: (args, context) => system.money(args.sheet, { delta: args.delta, set: args.set, to: args.to, reason: args.reason, runId: context.runId }),
            summarize: (args, result) => result.summary,
        },
        {
            name: 'sheet_rest',
            group: TOOL_GROUPS.system,
            description: 'Rest. "long" (a night, default): resources back to the maximum, timed conditions end. "short": recovers half. Then advance game_time.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: { type: 'string', description: 'Name, "party" (player + allies) or "all". Default: the player.' },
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
            description: 'Roll dice that are not a check: loose damage ("1d8+2"), chances and tables ("1d100"), loot. Attribute names work ("1d8+FOR"). Use the total as it comes. For checks use system_roll.',
            inputSchema: {
                type: 'object',
                properties: {
                    expression: { type: 'string', description: 'e.g. "2d6+3", "1d100", "1d8+FOR".' },
                    sheet: { type: 'string', description: 'Whose attributes to use (default: the player).' },
                    reason: { type: 'string', description: 'What it is for.' },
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
            description: 'Add, remove or clear a condition: poisoned, stunned, blessed, hidden... It can change checks ("value" + "target") and end by itself after some combat rounds. Applied automatically to rolls.',
            inputSchema: {
                type: 'object',
                properties: {
                    sheet: SHEET_PARAM,
                    action: { type: 'string', enum: ['add', 'remove', 'clear'], description: 'Default "add" (also updates).' },
                    name: { type: 'string', description: 'Condition name, e.g. "Envenenado".' },
                    description: { type: 'string', description: 'What it does in the story.' },
                    target: { type: 'string', description: '"checks" (all) or a skill, attribute or stat. Needed with "value".' },
                    value: { type: 'integer', description: 'e.g. -2.' },
                    rounds: { type: 'integer', description: 'Combat rounds it lasts. Omit = until removed.' },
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
            description: 'Combat tracker. "start" with the participants rolls the initiative and gives the order. Narrate ONE turn at a time and call "next" after each creature acts. "add"/"remove" participants; "end" when it is over. Fallen NPCs are skipped.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['start', 'next', 'add', 'remove', 'end', 'status'], description: 'Default "status".' },
                    participants: {
                        type: 'array',
                        description: 'Names, e.g. ["Aria", "Goblin 1", "Lobo: 12"] (the number fixes the initiative).',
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
            description: 'Quest journal: goals, jobs, promises, mysteries. "create" when the player takes one on, "update" its objectives (by number or text), "complete" or "fail" when the story resolves it.',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['create', 'update', 'complete', 'fail', 'reopen', 'remove', 'list'], description: 'Default "list".' },
                    quest: { type: 'string', description: 'Existing quest title.' },
                    title: { type: 'string', description: 'Title, or new title.' },
                    description: { type: 'string', description: 'What it is about.' },
                    objectives: { type: 'array', items: { type: 'string' }, description: 'Objectives (create).' },
                    add_objectives: { type: 'array', items: { type: 'string' }, description: 'New ones.' },
                    complete_objectives: { type: 'array', items: { type: 'string' }, description: 'Achieved: number or text.' },
                    uncheck_objectives: { type: 'array', items: { type: 'string' }, description: 'Not done after all.' },
                    remove_objectives: { type: 'array', items: { type: 'string' }, description: 'No longer apply.' },
                    giver: { type: 'string', description: 'Who gave it.' },
                    reward: { type: 'string', description: 'Promised reward.' },
                    secret: { type: 'string', description: 'Narrator-only truth.' },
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
            description: 'In-game clock and weather. Advance it when time passes (travel, rest, waiting). With no arguments, shows it.',
            inputSchema: {
                type: 'object',
                properties: {
                    advance_minutes: { type: 'integer', description: 'Minutes passed.' },
                    advance_hours: { type: 'integer', description: 'Hours passed.' },
                    advance_days: { type: 'integer', description: 'Days passed.' },
                    set_time: { type: 'string', description: '"14:30", or dawn, morning, noon, afternoon, dusk, night, midnight.' },
                    set_day: { type: 'integer', description: 'Day number.' },
                    weather: { type: 'string', description: 'e.g. "chuva fina".' },
                    note: { type: 'string', description: 'Shown with the time: season, festival, "lua cheia".' },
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
            description: 'Delete a place. With places inside, pass recursive: true.',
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
     * @param {{ definitions: ReturnType<typeof buildToolDefinitions>, activity: import('./activity.js').ActivityLog, getSettings: () => Record<string, any>, render?: (name: string, args: any, result: any) => any }} options
     */
    constructor({ definitions, activity, getSettings, render = null }) {
        this.definitions = definitions;
        /** Como a resposta vai para a IA (ai-text.js). Sem isso, ela recebe o objeto do serviço. */
        this.render = render;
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

    /** Quanto as ferramentas de um grupo ocupam no contexto da IA, em caracteres. */
    groupSize(group) {
        return this.definitions.filter(definition => definition.group === group && this.isToolEnabled(definition))
            .reduce((total, { name, description, inputSchema }) => total + name.length + description.length + JSON.stringify(inputSchema).length, 0);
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
            return this.render ? this.render(definition.name, input, result) : result;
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
