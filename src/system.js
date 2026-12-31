// Sistema de RPG simples (sem nível/XP): atributos, perícias ligadas a atributos e recursos
// (Vida, Mana...). Modificador no estilo D&D: floor((valor - 10) / 2).
//
// Onde cada coisa fica:
// - Regras (o "sistema"): vários, salvos na biblioteca (system-library.js); cada personagem lembra o seu.
// - Ficha do jogador: uma por personagem (card) ou por grupo, no armazenamento do plugin.
// - Fichas de NPC: no chat (chat_metadata.agent_studio.sheets), então acompanham branches e exportações.
// - Fichas de NPC vinculadas a uma entrada de lorebook: no armazenamento do plugin, visíveis
//   em todo chat onde aquele lorebook estiver ativo.
// - Modelos do bestiário (bestiary.js): globais, com id "b-...", editáveis pelas mesmas funções.
//
// Os números de uma ficha (atributos, perícias, recursos...) valem para um sistema. Ao trocar de sistema,
// os do anterior ficam guardados em sheet.saved e voltam quando ele voltar.

import {
    attributeRollBonus,
    attributeStatBonus,
    describeMethod,
    DICE_PRESETS,
    diceCount,
    formatRoll,
    rollPool,
    withPreset,
} from './dice.js';
import { attackCheckOf, basicAttack, normalizeProfile, numberedNames, parseRole, parseThreat, PROFILE_FIELDS, ROLES, startingValues, THREATS } from './creature.js';
import { readNumbers } from './arg-text.js';
import { activeForms, changePower, normalizePower, normalizeSheetPower, POWER_PRESETS, powerEdge, powerInfo, powerText, powerView, putInForm, saveOwnForm, setActiveForms } from './power.js';
import { findForm, isBaseForm, MAX_FORMS, normalizeForm } from './power-forms.js';
import { formatPower, parseEffect, parsePowerNumber } from './power-number.js';
import { applySheetChange, checkSheetPlan } from './sheet-plan.js';
import { DEFAULT_SYSTEM, KINDS, normalizeName, uniqueDefinitionId } from './system-definition.js';
import { SystemLibrary } from './system-library.js';
import { bodyText, changeBody, normalizeBody } from './looks.js';
import { changeTags, changeTraits, hasMark, normalizeTags, normalizeTraits, splitList, traitsText, traitsView } from './traits.js';
import { compactName, createSerialQueue, generateId, LOG_PREFIX } from './util.js';

export { DEFAULT_SYSTEM, KINDS, normalizeName };

const META_TABLE = 'meta';
const SHEET_INDEX_KEY = 'sheets';
const SHEETS_TABLE = 'sheets';
const CHAT_META_KEY = 'agent_studio';

const MAX_NAME = 60;
const MAX_DESCRIPTION = 2000;
const MAX_NOTES = 20_000;
const SCORE_RANGE = { min: 0, max: 99 };
const BONUS_RANGE = { min: -50, max: 50 };
const RESOURCE_RANGE = { min: 0, max: 1_000_000 };
const PLAYER_ALIASES = new Set(['', 'player', 'jogador', 'me', 'eu', 'user', 'usuario']);

const MAX_ITEMS = 200;
const MAX_ABILITIES = 60;
const MAX_FIELD_VALUE = 500;
const MAX_EFFECT = 300;
const MAX_COPIES = 20;
/** Partes da ficha que dependem do sistema em uso. */
const VALUE_FIELDS = ['attributes', 'skills', 'resources', 'stats', 'training', 'power'];

/** Regras em texto para a IA, de acordo com o método de rolagem atual. */
export function rulesText(definition) {
    const dice = definition.dice;
    const statAttribute = dice.attributeBonus === 'modifier' ? 'modifier' : 'value';
    return `${describeMethod(dice)} `
        + 'The totals on the sheets already include attribute, training, extras and equipped items. '
        + `Stats (Defesa, Iniciativa...) = base + attribute ${statAttribute} + bonuses. `
        + 'Difficulty classes (DC): 5 very easy, 10 easy, 15 medium, 20 hard, 25 very hard, 30 nearly impossible'
        + (dice.countMode === 'attribute' || dice.attributeBonus === 'none' ? ' (with big training bonuses, raise DCs accordingly)' : '')
        + '. An attack is a check against the target\'s defense stat. Item bonuses count only while equipped. There are no levels or XP.';
}

export function modifier(score) {
    return Math.floor((Number(score) - 10) / 2);
}

export function formatModifier(value) {
    return value >= 0 ? `+${value}` : `${value}`;
}

export function abbreviation(name) {
    return normalizeName(name).replace(/[^a-z0-9]/g, '').slice(0, 3).toUpperCase();
}

function toInt(value, label, { min, max }) {
    // Number(null) e Number('') dariam 0: um valor que faltou não pode zerar nada.
    const number = value === null || (typeof value === 'string' && !value.trim()) ? NaN : Number(value);
    if (!Number.isFinite(number)) throw new Error(`"${label}" must be a number.`);
    const int = Math.trunc(number);
    if (int < min || int > max) throw new Error(`"${label}" must be between ${min} and ${max}.`);
    return int;
}

/** Tipos de item. Arma: ataque + dano. Consumível: efeito ao usar (gasta 1). */
export const ITEM_KINDS = Object.freeze({ weapon: 'Arma', armor: 'Armadura', consumable: 'Consumível', tool: 'Ferramenta', other: 'Outro' });
const MAX_ITEM_TEXT = 60;

function normalizeItem(item) {
    const bonus = item?.bonus && item.bonus.target && Number.isFinite(Number(item.bonus.value)) && Number(item.bonus.value) !== 0
        ? { target: String(item.bonus.target), value: Math.trunc(Number(item.bonus.value)) }
        : null;
    const text = (value, max = MAX_ITEM_TEXT) => String(value ?? '').normalize('NFC').trim().slice(0, max);
    const kind = ITEM_KINDS[item?.kind] ? item.kind : 'other';
    return {
        id: String(item?.id ?? generateId('i')),
        name: String(item?.name ?? 'Item'),
        description: String(item?.description ?? ''),
        quantity: Number.isFinite(Number(item?.quantity)) ? Math.max(0, Math.trunc(Number(item.quantity))) : 1,
        slot: item?.slot ? String(item.slot) : null,
        bonus,
        kind,
        // Arma
        attack: item?.attack ? String(item.attack) : null,
        damage: text(item?.damage),
        damageType: text(item?.damageType, 40),
        range: text(item?.range, 40),
        // Consumível (ou qualquer item com efeito ao usar)
        effect: text(item?.effect, MAX_EFFECT),
        effectResource: item?.effectResource ? String(item.effectResource) : null,
        effectMode: ['heal', 'damage', 'none'].includes(item?.effectMode) ? item.effectMode : 'heal',
        crit: formatCrit(parseCrit(item?.crit)),
        natural: item?.natural === true,
        value: Number.isFinite(Number(item?.value)) && Number(item.value) > 0 ? Math.trunc(Number(item.value)) : 0,
    };
}

/** Crítico de uma arma: "19" (a partir de), "x3" (multiplicador) ou "19/x3". Padrão: 20/x2. */
export function parseCrit(text) {
    const value = normalizeName(text).replace(/\s+/g, '');
    const multiplier = /x(\d+)/.exec(value);
    const from = /(?:^|\/)(\d+)(?!\d*x)/.exec(value.replace(/x\d+/, ''));
    return {
        from: from ? Math.min(20, Math.max(2, Number(from[1]))) : 20,
        multiplier: multiplier ? Math.min(10, Math.max(1, Number(multiplier[1]))) : 2,
    };
}

function formatCrit({ from, multiplier }) {
    if (from === 20 && multiplier === 2) return '';
    return [from === 20 ? null : String(from), multiplier === 2 ? null : `x${multiplier}`].filter(Boolean).join('/');
}

const MAX_CONDITIONS = 30;
const MAX_ATTITUDE = 60;
const MONEY_MAX = 1_000_000_000;
/** Disposições sugeridas de um NPC com o jogador (o texto é livre). */
export const ATTITUDES = ['hostil', 'desconfiado', 'neutro', 'amigável', 'aliado'];
const ALL_SHEETS = new Set(['all', 'todos', 'todas', 'everyone']);
/** O grupo do jogador: ele e os NPCs com papel de aliado. */
const PARTY = new Set(['party', 'grupo', 'equipe', 'time', 'aliados', 'allies']);
/** Alvos de condição que valem para todo teste. */
const ALL_CHECKS = new Set(['checks', 'all', 'todos', 'tudo', 'testes', 'todos os testes', 'all checks']);

export function normalizeCondition(condition) {
    const rounds = condition?.rounds === null || condition?.rounds === undefined || condition?.rounds === ''
        ? null
        : Math.max(0, Math.trunc(Number(condition.rounds)) || 0);
    const value = Math.trunc(Number(condition?.value)) || 0;
    return {
        id: String(condition?.id ?? generateId('c')),
        name: String(condition?.name ?? 'Condição').slice(0, MAX_NAME),
        description: String(condition?.description ?? '').slice(0, MAX_DESCRIPTION),
        target: value && condition?.target ? String(condition.target) : null,
        value: condition?.target ? value : 0,
        rounds: rounds === 0 ? null : rounds,
    };
}

/** Condição como a IA vê: "Envenenado: -2 em Força, 3 rodadas". */
export function conditionToolView(condition) {
    const result = { name: condition.name };
    if (condition.description) result.description = condition.description;
    if (condition.value) result.effect = `${formatModifier(condition.value)} on ${condition.targetName ?? condition.target}`;
    result.duration = condition.rounds ? `${condition.rounds} round(s) left` : 'until removed';
    return result;
}

/** "Envenenado (-2 Força, 3 rodadas)". */
export function conditionLabel(condition) {
    const bits = [];
    if (condition.value) bits.push(`${formatModifier(condition.value)} ${condition.targetName ?? condition.target}`);
    if (condition.rounds) bits.push(`${condition.rounds} rodada${condition.rounds === 1 ? '' : 's'}`);
    return bits.length ? `${condition.name} (${bits.join(', ')})` : condition.name;
}

/** Rolagem secreta do mestre: a IA usa o resultado, mas não conta os números ao jogador. */
function markSecret(result) {
    result.secret = true;
    result.read_this = `SECRET ROLL (only you, the narrator, know it; do not mention the roll or the numbers, show only what the character perceives): ${result.read_this}`;
    result.summary = `(secreto) ${result.summary}`;
    return result;
}

const OUTCOME_PT = {
    'CRITICAL SUCCESS': 'SUCESSO CRÍTICO',
    SUCCESS: 'SUCESSO',
    FAILURE: 'FALHA',
    'CRITICAL FAILURE': 'FALHA CRÍTICA',
};

/** Campos que descrevem um item além do nome, da quantidade e de onde ele está. */
const ITEM_DETAILS = ['bonus', 'attack', 'damage', 'damageType', 'range', 'effect', 'crit', 'value'];

/** Dois itens são "o mesmo" se nome e lugar batem e nenhum detalhe entra em conflito. */
function canStack(existing, entry) {
    if (normalizeName(existing.name) !== normalizeName(entry.name) || existing.slot !== entry.slot || existing.natural !== entry.natural) return false;
    if (existing.kind !== entry.kind && existing.kind !== 'other' && entry.kind !== 'other') return false;
    return ITEM_DETAILS.every(field => !existing[field] || !entry[field] || JSON.stringify(existing[field]) === JSON.stringify(entry[field]));
}

function mergeStack(existing, entry) {
    const merged = { ...existing, quantity: existing.quantity + entry.quantity };
    if (merged.kind === 'other') merged.kind = entry.kind;
    if (!merged.description) merged.description = entry.description;
    // O modo e o recurso do efeito acompanham o efeito.
    if (!merged.effect && entry.effect) Object.assign(merged, { effectMode: entry.effectMode, effectResource: entry.effectResource });
    for (const field of ITEM_DETAILS) if (!merged[field]) merged[field] = entry[field];
    return merged;
}

function normalizeAbility(ability) {
    const cost = ability?.cost && Number(ability.cost.amount) > 0 && ability.cost.resource
        ? { amount: Math.trunc(Number(ability.cost.amount)), resource: String(ability.cost.resource) }
        : null;
    return {
        id: String(ability?.id ?? generateId('h')),
        name: String(ability?.name ?? 'Habilidade'),
        description: String(ability?.description ?? ''),
        cost,
        check: ability?.check ? String(ability.check) : null,
        effect: String(ability?.effect ?? ''),
        // O que fazer com o efeito quando ninguém diz: tirar da Vida do alvo, curar, ou só rolar.
        effectMode: ['heal', 'damage'].includes(ability?.effectMode) ? ability.effectMode : 'none',
        fields: ability?.fields && typeof ability.fields === 'object' ? { ...ability.fields } : {},
    };
}

function normalizeSheet(sheet) {
    return {
        id: String(sheet.id),
        name: String(sheet.name ?? 'Sem nome'),
        kind: sheet.kind === 'player' ? 'player' : 'npc',
        role: sheet.kind === 'player' ? null : ROLES[sheet.role] ? sheet.role : 'npc',
        threat: THREATS[sheet.threat] ? sheet.threat : null,
        profile: normalizeProfile(sheet.profile),
        tags: normalizeTags(sheet.tags),
        traits: normalizeTraits(sheet.traits),
        body: normalizeBody(sheet.body),
        systemId: sheet.systemId ? String(sheet.systemId) : null,
        saved: sheet.saved && typeof sheet.saved === 'object' ? structuredClone(sheet.saved) : {},
        notes: String(sheet.notes ?? ''),
        attributes: sheet.attributes && typeof sheet.attributes === 'object' ? { ...sheet.attributes } : {},
        skills: sheet.skills && typeof sheet.skills === 'object' ? { ...sheet.skills } : {},
        resources: sheet.resources && typeof sheet.resources === 'object' ? structuredClone(sheet.resources) : {},
        stats: sheet.stats && typeof sheet.stats === 'object' ? { ...sheet.stats } : {},
        training: sheet.training && typeof sheet.training === 'object' ? { ...sheet.training } : {},
        power: normalizeSheetPower(sheet.power),
        abilities: Array.isArray(sheet.abilities) ? sheet.abilities.map(normalizeAbility) : [],
        items: Array.isArray(sheet.items) ? sheet.items.map(normalizeItem) : [],
        conditions: Array.isArray(sheet.conditions) ? sheet.conditions.map(normalizeCondition) : [],
        money: Number.isFinite(Number(sheet.money)) ? Math.max(0, Math.trunc(Number(sheet.money))) : 0,
        attitude: typeof sheet.attitude === 'string' ? sheet.attitude.slice(0, MAX_ATTITUDE) : '',
        link: sheet.link && typeof sheet.link.book === 'string' ? { ...sheet.link } : null,
        updatedAt: sheet.updatedAt ?? null,
    };
}

/**
 * Acha um item pelo id ou nome, tolerando acentos/maiúsculas e nomes dentro de frases
 * ("Teste de Furtividade" acha "Furtividade"). Só aceita um resultado inequívoco.
 */
export function findByName(list, reference) {
    const raw = String(reference ?? '').trim();
    if (!raw) return null;
    const wanted = normalizeName(raw);
    const exact = list.find(item => item.id === raw) ?? list.find(item => normalizeName(item.name) === wanted);
    if (exact) return exact;
    if (!wanted) return null;
    const words = name => new RegExp(`(^|[^a-z0-9])${normalizeName(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`);
    const inside = list.filter(item => words(item.name).test(wanted));
    if (inside.length === 1) return inside[0];
    if (inside.length > 1) return inside.sort((a, b) => b.name.length - a.name.length)[0];
    const prefix = list.filter(item => wanted.length >= 3 && normalizeName(item.name).startsWith(wanted));
    if (prefix.length === 1) return prefix[0];
    // Alguns modelos perdem os espaços: "ArmasdeFogo", "TestedeFurtividade".
    const glued = compactName(wanted);
    const bare = glued.replace(/^(teste|rolagem|pericia|atributo)(de|da|do|em)?/, '');
    const same = list.filter(item => [glued, bare].includes(compactName(item.name)));
    return same.length === 1 ? same[0] : null;
}

/** Aceita lista [{name, score}] ou mapa {"Força": 14} / {"Vida": {"max": 20}}. */
function toChangeList(input) {
    if (input === undefined || input === null) return [];
    let value = input;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { throw new Error('Expected a list like [{"name": "...", ...}].'); }
    }
    if (Array.isArray(value)) return value.filter(item => item && typeof item === 'object');
    if (typeof value === 'object') {
        if ('name' in value) return [value];
        return Object.entries(value).map(([name, item]) => (item && typeof item === 'object' ? { name, ...item } : { name, value: item }));
    }
    throw new Error('Expected a list like [{"name": "...", ...}].');
}

/** "dado6+2", "2 dados de 6", "Rolagem: 1 d 6 + 2" e "d%" viram a escrita comum: "1d6+2", "2d6", "1d6 + 2", "d100". */
function readableDice(expression) {
    return String(expression ?? '').normalize('NFC')
        .replace(/[−–]/g, '-')
        .replace(/^\s*(?:rolagem|rolar|role|rola|roll)\b\s*:?\s*(?:de\s+)?/i, '')
        .replace(/^\s*(?:rolagem|rolar|role|rola|roll)(?=\d*\s*(?:d\s*\d|dado))/i, '')
        .replace(/(\d*)\s*dados?\s*(?:de\s*)?(\d+)(?:\s*(?:lados|faces))?/gi, (match, count, sides) => `${count || 1}d${sides}`)
        .replace(/(\d+)\s+d\s*(\d+)/gi, '$1d$2')
        .replace(/\bd%/gi, 'd100')
        .trim();
}

/**
 * Rola uma expressão como "2d6+3", "1d8 + FOR" ou "d10 + Destreza - 1". Atributos (nome ou
 * abreviação de 3 letras), perícias e estatísticas viram seus modificadores/totais.
 * Devolve null se a expressão não for rolável (texto livre como "atordoa o alvo").
 * @param {string} expression
 * @param {{ attributes: any[], skills: any[], stats: any[] }} view
 * @param {(sides: number) => number} rollDie
 */
export function rollExpression(expression, view, rollDie, { critical = false, multiplier = 2 } = {}) {
    const text = readableDice(expression);
    if (!text || text.length > 120) return null;
    const terms = text.replace(/\s+/g, '').split(/(?=[+-])/);
    let total = 0;
    const parts = [];
    let hasDice = false;
    for (const rawTerm of terms) {
        const sign = rawTerm.startsWith('-') ? -1 : 1;
        const term = rawTerm.replace(/^[+-]/, '');
        if (!term) return null;
        const dice = /^(\d*)d(\d+)$/i.exec(term);
        if (dice) {
            const baseCount = dice[1] ? Number(dice[1]) : 1;
            const sides = Number(dice[2]);
            if (baseCount < 1 || baseCount > 100 || sides < 2 || sides > 1000) return null;
            const count = critical ? Math.min(200, baseCount * multiplier) : baseCount;
            const rolls = Array.from({ length: count }, () => rollDie(sides));
            const sum = rolls.reduce((a, b) => a + b, 0);
            total += sign * sum;
            parts.push(`${sign < 0 ? '- ' : parts.length ? '+ ' : ''}${count}d${sides} (${rolls.join('+')})`);
            hasDice = true;
            continue;
        }
        if (/^\d+$/.test(term)) {
            total += sign * Number(term);
            parts.push(`${sign < 0 ? '- ' : parts.length ? '+ ' : ''}${term}`);
            continue;
        }
        // Os espaços já saíram do termo: compara os nomes sem espaços ("Armas de Fogo").
        const compact = name => normalizeName(name).replace(/\s+/g, '');
        const wanted = compact(term);
        const attribute = view.attributes.find(a => compact(a.name) === wanted)
            ?? view.attributes.find(a => abbreviation(a.name) === wanted.toUpperCase());
        const skill = attribute ? null : view.skills.find(s => compact(s.name) === wanted);
        const stat = attribute || skill ? null : view.stats.find(s => compact(s.name) === wanted);
        // No D&D o atributo entra como modificador; nos outros métodos, como o próprio valor.
        const value = attribute ? (attribute.termValue ?? attribute.modifier) : (skill?.total ?? stat?.total);
        if (value === undefined) return null;
        total += sign * value;
        parts.push(`${sign < 0 ? '- ' : parts.length ? '+ ' : ''}${term} (${formatModifier(value)})`);
    }
    if (!hasDice && terms.length === 1 && !/^\d+$/.test(terms[0].replace(/^[+-]/, ''))) return null;
    return { total: Math.max(0, total), detail: `${parts.join(' ')} = ${Math.max(0, total)}` };
}

/** O efeito é um número ("5") ou tem dados ("2d4+2")? Senão, é só texto. */
const isRollable = text => /\d*d\d+/i.test(text) || /^\s*\d+\s*$/.test(text);

/** Item no formato compacto que a IA recebe. */
function itemToolView(item) {
    const result = { name: item.name };
    if (item.kind && item.kind !== 'other') result.type = item.kind;
    if (item.quantity !== 1) result.quantity = item.quantity;
    if (item.description) result.description = item.description;
    if (item.bonus) result.bonus = `${formatModifier(item.bonus.value)} ${item.bonus.targetName}`;
    if (item.kind === 'weapon') {
        if (item.attackName) result.attack_with = item.attackName;
        if (item.damage) result.damage = `${item.damage}${item.damageType ? ` ${item.damageType}` : ''}`;
        if (item.range) result.range = item.range;
        if (item.crit) result.critical = item.crit;
    }
    if (item.effect) {
        const dice = isRollable(item.effect);
        result.on_use = dice && item.effectMode !== 'none'
            ? `${item.effectMode === 'damage' ? 'damage' : 'restores'} ${item.effect} ${item.effectResourceName ?? ''}`.trim()
            : item.effect;
    }
    if (item.value) result.value = item.value;
    return result;
}

/** "Espada Longa: Luta, 1d8+FOR corte" */
export function itemLabel(item) {
    if (item.kind === 'weapon') {
        return [item.attackName, item.damage ? `${item.damage}${item.damageType ? ` ${item.damageType}` : ''}` : null, item.range, item.crit ? `crítico ${item.crit}` : null].filter(Boolean).join(' · ');
    }
    if (item.effect) return `${item.effectMode === 'damage' ? 'dano' : item.effectMode === 'none' ? 'efeito' : 'recupera'} ${item.effect}${item.effectResourceName ? ` ${item.effectResourceName}` : ''}`;
    return '';
}

/** Habilidade no formato compacto que a IA recebe. */
function abilityToolView(ability) {
    const result = { name: ability.name };
    if (ability.description) result.description = ability.description;
    if (ability.cost) result.cost = `${ability.cost.amount} ${ability.cost.resource}`;
    if (ability.checkName) result.check = ability.checkName;
    if (ability.effect) result.effect = ability.effect;
    if (ability.effect && ability.effectMode !== 'none') result.effect_mode = ability.effectMode;
    for (const field of ability.fields) {
        if (field.value) result[field.name] = field.value;
    }
    return result;
}

/** Quem é: papel, tipo, descrição, personalidade, tags e características, para a IA. O segredo só vai na ficha completa. */
function npcToolView(view, { full = false } = {}) {
    const result = {};
    if (view.role) result.role = view.role;
    if (view.threat) result.threat = view.threat;
    if (view.profile.type) result.type = view.profile.type;
    if (full) {
        for (const field of ['description', 'appearance', 'personality', 'goal']) if (view.profile[field]) result[field] = view.profile[field];
        if (view.body.length) result.body = bodyText(view.body);
        if (view.profile.secret && view.kind !== 'player') result.secret_gm_only = view.profile.secret;
    }
    if (view.tags.length) result.tags = view.tags.join(', ');
    const traits = traitsText(view.traits);
    if (traits) result.traits = traits;
    if (view.down) result.down = true;
    return result;
}

function defaultRandom() {
    const buffer = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buffer);
    return buffer[0] / 2 ** 32;
}

export class SystemService {
    /**
     * @param {import('./storage.js').Storage} storage
     * @param {import('./lorebook.js').LorebookService} lore
     * @param {{ random?: () => number }} [options] random em [0, 1), substituível nos testes
     */
    constructor(storage, lore, { random = defaultRandom } = {}) {
        this.storage = storage;
        this.lore = lore;
        this.random = random;
        this.enqueue = createSerialQueue();
        /** Sistemas salvos; `definition` é sempre o do personagem aberto. */
        this.library = new SystemLibrary(this);
        this.definition = null;
        /** @type {import('./bestiary.js').BestiaryService|null} preenchido pelo bestiário */
        this.bestiary = null;
        /** id -> { name, kind, scope: { type: 'player', key } | { type: 'lore', book, uid } } */
        this.index = null;
        this.sheetCache = new Map();
        this.listeners = new Set();
        /** @type {import('./journal.js').RunJournal|null} */
        this.journal = null;
        lore.sheetLinksForBook = book => this.sheetLinksForBook(book);
    }

    // ---------- infraestrutura ----------

    normalizeSheet(stored) {
        return normalizeSheet(stored);
    }

    onChange(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit(change) {
        for (const listener of this.listeners) {
            try { listener(change); } catch (error) { console.error(LOG_PREFIX, error); }
        }
    }

    context() {
        return SillyTavern.getContext();
    }

    async load() {
        if (!this.index) {
            const stored = await this.storage.get(META_TABLE, SHEET_INDEX_KEY);
            this.index = stored?.items && typeof stored.items === 'object' ? stored.items : {};
        }
        await this.library.load();
        this.definition = this.library.activate();
    }

    run(task) {
        return this.enqueue(async () => {
            await this.load();
            return task();
        });
    }

    /** Grava as regras no sistema em uso. */
    async saveDefinition() {
        this.library.active.definition = this.definition;
        this.library.active.updatedAt = new Date().toISOString();
        await this.library.save();
    }

    async saveIndex() {
        await this.storage.set(META_TABLE, SHEET_INDEX_KEY, { items: this.index });
    }

    sheetLinksForBook(book) {
        const result = new Map();
        for (const entry of Object.values(this.index ?? {})) {
            if (entry.scope?.type === 'lore' && entry.scope.book === book) result.set(entry.scope.uid, entry.name);
        }
        return result;
    }

    // ---------- regras (definição do sistema) ----------

    getDefinition() {
        return this.run(() => structuredClone(this.definition));
    }

    findItem(kind, reference) {
        return findByName(this.definition[kind], reference);
    }

    requireItem(kind, reference) {
        const item = this.findItem(kind, reference);
        if (item) return item;
        const label = { attributes: 'attribute', skills: 'skill', resources: 'resource', stats: 'stat', abilityFields: 'ability field', trainingLevels: 'training level', slots: 'body slot', traits: 'characteristic' }[kind];
        throw new Error(`Unknown ${label} "${reference}". Valid: ${this.definition[kind].map(i => i.name).join(', ')}.`);
    }

    /** Cria ou atualiza um atributo, perícia ou recurso. */
    saveItem(kind, input) {
        return this.run(async () => {
            if (!KINDS[kind]) throw new Error(`Invalid kind: ${kind}`);
            const list = this.definition[kind];
            const name = String(input?.name ?? '').trim();
            if (!name) throw new Error('O nome é obrigatório.');
            if (name.length > MAX_NAME) throw new Error(`O nome pode ter no máximo ${MAX_NAME} caracteres.`);
            const description = String(input?.description ?? '').trim().slice(0, MAX_DESCRIPTION);
            const existing = input?.id ? list.find(item => item.id === input.id) : null;
            if (input?.id && !existing) throw new Error('Item não encontrado.');
            const clash = list.find(item => item !== existing && normalizeName(item.name) === normalizeName(name));
            if (clash) throw new Error(`Já existe "${clash.name}".`);

            // Monta numa cópia: se algum valor for inválido, nada muda.
            const item = existing ? { ...existing } : { id: uniqueDefinitionId(this.definition, kind, name) };
            item.name = name;
            item.description = description;
            if (kind === KINDS.skills) {
                const attribute = input?.attribute ? this.definition.attributes.find(a => a.id === input.attribute) : null;
                if (input?.attribute && !attribute) throw new Error('Atributo não encontrado.');
                item.attribute = attribute?.id ?? null;
            }
            if (kind === KINDS.resources) {
                item.defaultMax = toInt(input?.defaultMax ?? 10, 'máximo padrão', RESOURCE_RANGE);
            }
            if (kind === KINDS.traits) item.options = splitList(input?.options);
            if (kind === KINDS.trainingLevels) {
                item.bonus = toInt(input?.bonus ?? 0, 'bônus', { min: -100, max: 1000 });
            }
            if (kind === KINDS.stats) {
                const attribute = input?.attribute ? this.definition.attributes.find(a => a.id === input.attribute) : null;
                if (input?.attribute && !attribute) throw new Error('Atributo não encontrado.');
                item.attribute = attribute?.id ?? null;
                item.base = toInt(input?.base ?? 0, 'valor base', { min: -100, max: 1000 });
                item.defense = input?.defense === true || input?.defense === 'true';
                // Só uma estatística pode ser a Defesa (CD dos ataques).
                if (item.defense) {
                    for (const other of list) other.defense = false;
                }
            }
            if (existing) Object.assign(existing, item);
            else list.push(item);
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return structuredClone(item);
        });
    }

    deleteItem(kind, id) {
        return this.run(async () => {
            const list = this.definition[kind];
            const index = list.findIndex(item => item.id === id);
            if (index === -1) return;
            list.splice(index, 1);
            if (kind === KINDS.attributes) {
                for (const skill of this.definition.skills) {
                    if (skill.attribute === id) skill.attribute = null;
                }
                for (const stat of this.definition.stats) {
                    if (stat.attribute === id) stat.attribute = null;
                }
            }
            await this.saveDefinition();
            this.emit({ type: 'definition' });
        });
    }

    /** Muda campos do método de rolagem (vira "personalizado" se não bater com um modelo). */
    setDice(changes) {
        return this.run(async () => {
            const merged = withPreset({ ...this.definition.dice, ...changes });
            const score = changes.defaultScore === undefined
                ? this.definition.defaultScore
                : toInt(changes.defaultScore, 'valor inicial dos atributos', SCORE_RANGE);
            this.definition.dice = merged;
            this.definition.defaultScore = score;
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return { dice: { ...merged }, defaultScore: this.definition.defaultScore };
        });
    }

    /** Aplica um modelo (D&D, Ordem, Direto): método, valor inicial dos atributos e bônus de treinamento. */
    applyDicePreset(presetId) {
        return this.run(async () => {
            const preset = DICE_PRESETS[presetId];
            if (!preset) throw new Error('Modelo desconhecido.');
            this.definition.dice = withPreset({ ...preset.dice, naturalRule: this.definition.dice.naturalRule });
            this.definition.defaultScore = preset.defaultScore;
            const names = ['Treinado', 'Veterano', 'Especialista'];
            preset.training.forEach((bonus, index) => {
                const level = this.definition.trainingLevels[index];
                if (level) level.bonus = bonus;
                else this.definition.trainingLevels.push({ id: uniqueDefinitionId(this.definition, 'trainingLevels', names[index]), name: names[index], description: '', bonus });
            });
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return structuredClone(this.definition);
        });
    }

    /** Troca a configuração do sistema de poder (a tela manda tudo junto). */
    setPower(power) {
        return this.run(async () => {
            this.definition.power = normalizePower(power);
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return this.definition.power;
        });
    }

    /** Começa de um modelo pronto e liga. Valores das fichas com o mesmo nome e transformações suas continuam. */
    async applyPowerPreset(presetId) {
        const preset = POWER_PRESETS[presetId];
        if (!preset) throw new Error('Modelo desconhecido.');
        const { power } = await this.getDefinition();
        const ready = new Set(Object.values(POWER_PRESETS).flatMap(item => item.power.formList ?? []).map(form => normalizeName(form.name)));
        const mine = power.formList.filter(form => !ready.has(normalizeName(form.name)));
        return this.setPower({ ...preset.power, enabled: true, forms: preset.power.forms || mine.length > 0, formList: [...preset.power.formList ?? [], ...mine] });
    }

    // ---------- transformações ----------

    /** Se o sistema atual usa transformações (para mostrar ou esconder a ferramenta da IA). */
    usesForms() {
        return this.definition?.power?.enabled === true && this.definition.power.forms === true;
    }

    /** Recurso que paga uma transformação. Se não existir neste sistema, vale o depois da Vida. */
    formResource(form) {
        const { resources } = this.definition;
        return (form.resource ? findByName(resources, form.resource) : null) ?? resources[1] ?? resources[0] ?? null;
    }

    /** Alvo de um bônus de transformação: 'checks' ou o id de uma perícia, atributo ou estatística. */
    bonusTarget(reference) {
        try { return this.conditionTarget(reference); } catch { return null; }
    }

    /** Como descrever custos e bônus de transformações com os nomes deste sistema. */
    formNames() {
        const { skills, attributes, stats } = this.definition;
        return {
            resourceName: form => this.formResource(form)?.name ?? null,
            targetName: reference => {
                const id = this.bonusTarget(reference);
                return id === 'checks' ? 'todos os testes' : [...skills, ...attributes, ...stats].find(item => item.id === id)?.name ?? null;
            },
        };
    }

    /** Confere o que a pessoa escreveu no formulário (efeitos e bônus em texto). */
    buildForm(input, prefix) {
        const { power } = this.definition;
        const effect = (raw, where) => {
            const parsed = parseEffect(raw);
            if (parsed === undefined) throw new Error(`Não entendi "${raw}" em ${where}. Use ×50, +1000, +30% ou x2 +500.`);
            return parsed;
        };
        const values = Object.fromEntries(Object.entries(input.values ?? {}).map(([id, raw]) => [id, effect(raw, power.fields.find(field => field.id === id)?.name ?? id)]));
        let { bonuses } = input;
        if (typeof bonuses === 'string') {
            try { bonuses = readNumbers(bonuses, 'value', '"Defesa +2, Luta +1"')?.map(item => ({ target: item.name, value: item.value })) ?? []; } catch {
                throw new Error(`Não entendi os bônus "${input.bonuses}". Escreva como: Defesa +2, todos os testes +1.`);
            }
        }
        bonuses = (bonuses ?? []).map(item => {
            const target = this.bonusTarget(item.target);
            if (!target) throw new Error(`"${item.target}" não é perícia, atributo nem estatística deste sistema. Para tudo, use "todos os testes".`);
            return { target, value: item.value };
        });
        if (String(input.min ?? '').trim() && parsePowerNumber(input.min) === null) throw new Error(`Não entendi o poder mínimo "${input.min}".`);
        const form = normalizeForm({ ...input, total: effect(input.total, 'poder total'), values, bonuses }, power.fields, prefix);
        if (!form) throw new Error('A transformação precisa de um nome.');
        return form;
    }

    /** Cria ou edita uma transformação do sistema (sem `sheet`) ou só de um personagem. */
    saveForm(input, { sheet: reference = null } = {}) {
        return this.run(async () => {
            const form = this.buildForm(input, reference ? 'own-' : 'f-');
            if (reference) {
                const scope = this.scope();
                const item = await this.resolve(reference, scope);
                const saved = saveOwnForm(this.definition.power, item.sheet.power, { ...form, id: input.id });
                item.sheet.power = saved.power;
                await this.persist(item, scope);
                return saved.id;
            }
            const list = this.definition.power.formList;
            const index = list.findIndex(item => item.id === input.id);
            if (list.some((item, position) => position !== index && normalizeName(item.name) === normalizeName(form.name))) throw new Error(`Já existe uma transformação chamada "${form.name}".`);
            if (index < 0 && list.length >= MAX_FORMS) throw new Error(`No máximo ${MAX_FORMS} transformações.`);
            this.definition.power = normalizePower({ ...this.definition.power, forms: true, formList: index < 0 ? [...list, form] : list.map((item, position) => (position === index ? { ...form, id: item.id } : item)) });
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return this.definition.power.formList[index < 0 ? list.length : index].id;
        });
    }

    /** Junta várias de uma vez (as criadas pela IA). As de mesmo nome são trocadas. */
    addForms(forms) {
        return this.run(async () => {
            const built = forms.map(form => this.buildForm(form, 'f-'));
            const names = new Set(built.map(form => normalizeName(form.name)));
            const kept = this.definition.power.formList.map(form => {
                const fresh = built.find(item => normalizeName(item.name) === normalizeName(form.name));
                return fresh ? { ...fresh, id: form.id } : form;
            });
            const old = new Set(this.definition.power.formList.map(form => normalizeName(form.name)));
            this.definition.power = normalizePower({ ...this.definition.power, forms: true, formList: [...kept, ...built.filter(form => !old.has(normalizeName(form.name)))] });
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return names.size;
        });
    }

    removeForm(id, { sheet: reference = null } = {}) {
        return this.run(async () => {
            if (reference) {
                const scope = this.scope();
                const item = await this.resolve(reference, scope);
                const power = normalizeSheetPower(item.sheet.power);
                item.sheet.power = { ...power, own: power.own.filter(form => form.id !== id), active: power.active.filter(form => form.id !== id) };
                await this.persist(item, scope);
                return;
            }
            this.definition.power = normalizePower({ ...this.definition.power, formList: this.definition.power.formList.filter(form => form.id !== id) });
            await this.saveDefinition();
            this.emit({ type: 'definition' });
        });
    }

    /** Condição que fica quando uma transformação acaba ("Exausto -2 por 3 rodadas"). */
    leaveAftermath(sheet, forms) {
        const left = [];
        for (const { after } of forms) {
            if (!after) continue;
            const list = (sheet.conditions ?? []).filter(entry => normalizeName(entry.name) !== normalizeName(after.name));
            if (list.length >= MAX_CONDITIONS) continue;
            sheet.conditions = [...list, normalizeCondition({ name: after.name, target: after.value ? 'checks' : null, value: after.value, rounds: after.rounds })];
            left.push(after.name);
        }
        return left;
    }

    /**
     * Entra ou sai de uma transformação, ou libera uma. Cobra o custo e confere requisito e liberação, a não
     * ser com `free` (o painel, onde quem manda é a pessoa, dispensa requisito e liberação, mas não o custo).
     */
    transform(reference, { form: wanted, action = 'enter', effect, description, free = false, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const config = this.definition.power;
            if (!config.enabled || !config.forms) throw new Error('These rules have no transformations (the user turns them on in the "Poder" tab).');
            const item = await this.resolve(reference, scope);
            const { sheet } = item;
            const names = this.formNames();
            const before = powerView(config, sheet.power, names);
            const list = before.forms.filter(form => !form.locked).map(form => `${form.name}${form.effect ? ` (${form.effect})` : ''}`).join(', ') || 'none';
            const parsed = parseEffect(effect);
            if (parsed === undefined) throw new Error(`Could not read the effect "${effect}". Use "x3", "+500", "+30%" or "x2 +500".`);
            const text = String(wanted ?? '').normalize('NFC').trim();

            // Sair: de uma, ou de todas.
            if (action === 'leave' || (action === 'enter' && isBaseForm(text))) {
                const one = isBaseForm(text) ? null : findForm(before.active.map(entry => entry.form), text);
                if (!isBaseForm(text) && !one) throw new Error(`${sheet.name} is not in "${text}". Active: ${before.form || 'none (base form)'}.`);
                const ended = one ? [one] : before.active.map(entry => entry.form);
                await this.captureSheet(runId, item, scope);
                sheet.power = setActiveForms(config, sheet.power, before.active.map(entry => entry.id).filter(id => !ended.some(form => form.id === id)));
                const aftermath = this.leaveAftermath(sheet, ended);
                await this.persist(item, scope);
                return this.transformResult(sheet, before, { left: ended.map(form => form.name), aftermath });
            }
            if (!text) throw new Error(`"form" is required. Available: ${list}.`);

            // "Super Saiyajin + Kaioken", se o sistema deixa somar.
            const parts = config.stackForms && text.includes('+') && !findForm(before.forms, text, { exact: true }) ? text.split('+').map(part => part.trim()).filter(Boolean) : [text];
            let power = normalizeSheetPower(sheet.power);
            const chosen = [];
            const totals = {};
            let note;
            for (const name of parts) {
                let form = findForm(before.forms, name, { exact: Boolean(parsed) });
                if (form?.variable) {
                    if (parsed) totals[form.id] = parsed;
                } else if (form && parsed && !form.own) note = `${form.name} is defined by the user's rules, so the effect you passed was ignored.`;
                else if (parsed && (form || config.improvise || free)) {
                    const saved = saveOwnForm(config, power, { ...form, name: form?.name ?? name, total: parsed, description: description ?? form?.description });
                    power = saved.power;
                    form = { ...power.own.find(entry => entry.id === saved.id), own: true, locked: false };
                }
                if (!form) {
                    throw new Error(config.improvise
                        ? `"${name}" is not a known transformation of ${sheet.name}. Available: ${list}. To create it for them, pass "effect" (e.g. "x3").`
                        : `"${name}" is not in the user's list. Use one of: ${list}.`);
                }
                chosen.push(form);
            }

            if (action === 'unlock') {
                power.known = [...new Set([...power.known, ...chosen.filter(form => !form.own).map(form => form.id)])];
                await this.captureSheet(runId, item, scope);
                sheet.power = power;
                await this.persist(item, scope);
                const unlocked = chosen.map(form => form.name).join(', ');
                return { read_this: `${sheet.name} can now use: ${unlocked}. Not transformed yet.`, sheet: sheet.name, unlocked, summary: `${sheet.name} liberou ${unlocked}` };
            }

            const activeIds = before.active.map(entry => entry.id);
            const fresh = chosen.filter(form => !activeIds.includes(form.id));
            if (!free) {
                const locked = fresh.find(form => form.locked);
                if (locked) throw new Error(`${sheet.name} has not unlocked "${locked.name}". Available: ${list}. If the story just gave it to them, use action "unlock" first.`);
                const weak = fresh.find(form => form.min && (before.base ?? 0) < form.min);
                if (weak) throw new Error(`"${weak.name}" needs a base power of ${weak.min}; ${sheet.name} has ${before.base ?? 0}.`);
            }
            // Custos somados por recurso, conferidos antes de cobrar qualquer um.
            const costs = new Map();
            for (const form of fresh.filter(entry => entry.cost)) {
                const resource = this.formResource(form);
                if (resource) costs.set(resource, (costs.get(resource) ?? 0) + form.cost);
            }
            const valueOf = resource => sheet.resources[resource.id] ?? { current: resource.defaultMax, max: resource.defaultMax };
            for (const [resource, cost] of costs) {
                if (valueOf(resource).current < cost) throw new Error(`Not enough ${resource.name}: ${sheet.name} has ${valueOf(resource).current}, "${fresh.map(form => form.name).join(' + ')}" costs ${cost}.`);
            }
            await this.captureSheet(runId, item, scope);
            const paid = [];
            for (const [resource, cost] of costs) {
                const value = valueOf(resource);
                sheet.resources[resource.id] = { ...value, current: value.current - cost };
                paid.push(`${resource.name} ${value.current} → ${value.current - cost}`);
            }
            sheet.power = setActiveForms(config, power, [...(config.stackForms ? activeIds : []), ...chosen.map(form => form.id)], totals);
            await this.persist(item, scope);
            return this.transformResult(sheet, before, { entered: chosen.map(form => form.name), paid, note });
        });
    }

    transformResult(sheet, before, { entered = [], left = [], paid = [], aftermath = [], note }) {
        const after = powerView(this.definition.power, sheet.power, this.formNames());
        const value = (view, format) => (view.set && view.total !== null ? format(view) : null);
        const change = value(after, () => `${formatPower(before.total)} → ${formatPower(after.total)}${after.unit ? ` ${after.unit}` : ''}`);
        const story = [
            entered.length ? `${sheet.name} is now in ${after.form}` : left.length ? `${sheet.name} left ${left.join(', ')}${after.form ? ` (still in ${after.form})` : ' and is back to normal'}` : `${sheet.name} was already in the base form`,
            after.set ? `power ${powerText(before, { detail: false })} → ${powerText(after)}` : 'their base power is not set yet: set it with sheet_update "power"',
            paid.length ? `paid: ${paid.join(', ')}` : null,
            aftermath.length ? `new condition: ${aftermath.join(', ')}` : null,
        ];
        const result = {
            read_this: `${story.filter(Boolean).join('; ')}. Already applied: narrate it and do not multiply anything by hand.`,
            sheet: sheet.name,
            form: after.form || 'base',
            power: powerText(after),
            summary: `${sheet.name}: ${entered.length ? after.form : after.form ? `saiu de ${left.join(', ')}` : 'forma base'}${change ? ` (${change})` : ''}${paid.length ? `, ${paid.join(', ')}` : ''}${aftermath.length ? `, ficou ${aftermath.join(', ')}` : ''}`,
        };
        if (note) result.note = note;
        return result;
    }

    /**
     * Passa uma rodada para as transformações: cobra a manutenção e conta a duração. Sem recurso ou sem
     * rodadas, a pessoa volta ao normal. Devolve { ended: [{ sheet, form, reason }], paid: [texto] }.
     */
    tickForms(sheetIds, { runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const config = this.definition.power;
            const report = { ended: [], paid: [] };
            if (!config.enabled || !config.forms) return report;
            for (const id of new Set(sheetIds)) {
                let item;
                try { item = await this.resolve(id, scope); } catch { continue; }
                const { sheet } = item;
                const { active } = powerView(config, sheet.power);
                if (!active.some(entry => entry.rounds || entry.form.upkeep)) continue;
                await this.captureSheet(runId, item, scope);
                const ended = [];
                const stay = [];
                for (const { form, rounds } of active) {
                    const resource = form.upkeep ? this.formResource(form) : null;
                    const value = resource ? sheet.resources[resource.id] ?? { current: resource.defaultMax, max: resource.defaultMax } : null;
                    let reason = null;
                    if (rounds === 1) reason = 'acabou o tempo';
                    else if (value && value.current < form.upkeep) reason = `faltou ${resource.name}`;
                    if (reason) {
                        ended.push(form);
                        report.ended.push({ sheet: sheet.name, form: form.name, reason });
                        continue;
                    }
                    if (value) {
                        sheet.resources[resource.id] = { ...value, current: value.current - form.upkeep };
                        report.paid.push(`${sheet.name}: ${resource.name} ${value.current} → ${value.current - form.upkeep} (${form.name})`);
                    }
                    stay.push({ id: form.id, rounds: rounds ? rounds - 1 : null, total: form.chosen ? form.total : null });
                }
                sheet.power = { ...normalizeSheetPower(sheet.power), active: stay };
                this.leaveAftermath(sheet, ended);
                await this.persist(item, scope);
            }
            return report;
        });
    }

    resetDefinition() {
        return this.run(async () => {
            this.definition = structuredClone(DEFAULT_SYSTEM);
            await this.saveDefinition();
            this.emit({ type: 'definition' });
        });
    }

    // ---------- escopo atual ----------

    scope() {
        const context = this.context();
        const chatId = typeof context.getCurrentChatId === 'function' ? context.getCurrentChatId() : null;
        const character = context.characterId !== undefined && context.characterId !== null
            ? context.characters?.[context.characterId]
            : null;
        let playerKey = null;
        if (context.groupId) playerKey = `group:${context.groupId}`;
        else if (character?.avatar) playerKey = `char:${character.avatar}`;
        return {
            context,
            chatId: chatId || null,
            hasChat: Boolean(chatId && context.chatMetadata),
            playerKey,
            characterName: character?.name ?? (context.groupId ? 'grupo' : null),
            userName: context.name1 || 'Jogador',
        };
    }

    newSheet({ name, kind, threat = null, prefix }) {
        return normalizeSheet({
            id: generateId(prefix ?? (kind === 'player' ? 'p' : 'n')),
            name,
            kind,
            threat,
            systemId: this.library.activeId,
            ...startingValues(this.definition, threat),
            updatedAt: new Date().toISOString(),
        });
    }

    /**
     * Deixa a ficha com os números do sistema em uso: guarda os do sistema em que ela estava e recupera os
     * deste (ou os do sistema de que este foi copiado; na primeira vez, os valores iniciais).
     */
    adapt(sheet) {
        const active = this.library.activeId;
        const owner = sheet.systemId ?? this.library.data.legacyId ?? active;
        if (owner === active) {
            sheet.systemId = active;
            return sheet;
        }
        const current = {};
        for (const field of VALUE_FIELDS) current[field] = sheet[field];
        const saved = { ...(sheet.saved ?? {}), [owner]: current };
        const source = [active, ...this.library.lineage(active)].map(id => saved[id]).find(Boolean);
        const values = source ? structuredClone(source) : startingValues(this.definition, sheet.threat);
        delete saved[active];
        for (const field of VALUE_FIELDS) sheet[field] = values[field] ?? {};
        sheet.saved = saved;
        sheet.systemId = active;
        return sheet;
    }

    async loadStoredSheet(id) {
        if (this.sheetCache.has(id)) return this.sheetCache.get(id);
        const stored = await this.storage.get(SHEETS_TABLE, id);
        const sheet = stored ? normalizeSheet(stored) : null;
        if (sheet) this.sheetCache.set(id, sheet);
        return sheet;
    }

    chatSheets(scope) {
        if (!scope.hasChat) return {};
        const bag = scope.context.chatMetadata[CHAT_META_KEY];
        return bag?.sheets && typeof bag.sheets === 'object' ? bag.sheets : {};
    }

    async writeChatSheets(scope, sheets) {
        const meta = scope.context.chatMetadata;
        meta[CHAT_META_KEY] = { ...(meta[CHAT_META_KEY] ?? {}), sheets };
        await scope.context.saveMetadata();
    }

    async ensurePlayer(scope) {
        if (!scope.playerKey) return null;
        const found = Object.entries(this.index)
            .find(([, entry]) => entry.scope?.type === 'player' && entry.scope.key === scope.playerKey);
        if (found) {
            const stored = await this.loadStoredSheet(found[0]);
            if (stored) return this.adapt(stored);
            // O índice aponta para uma ficha que sumiu do armazenamento: começa outra.
            delete this.index[found[0]];
        }
        const sheet = this.newSheet({ name: scope.userName, kind: 'player' });
        await this.storage.set(SHEETS_TABLE, sheet.id, sheet);
        this.sheetCache.set(sheet.id, sheet);
        this.index[sheet.id] = { name: sheet.name, kind: 'player', scope: { type: 'player', key: scope.playerKey } };
        await this.saveIndex();
        // O personagem novo fica com o sistema em uso, mesmo que você escolha outro para os próximos.
        this.library.data.links[scope.playerKey] = this.library.activeId;
        await this.library.save();
        return sheet;
    }

    /** Fichas visíveis agora: jogador, NPCs do chat e NPCs vinculados a lorebooks ativos. */
    async visibleSheets(scope = this.scope()) {
        const list = [];
        const player = await this.ensurePlayer(scope);
        if (player) list.push({ sheet: player, location: 'player' });
        for (const sheet of Object.values(this.chatSheets(scope))) {
            list.push({ sheet: this.adapt(normalizeSheet(sheet)), location: 'chat' });
        }
        const linked = Object.entries(this.index).filter(([, entry]) => entry.scope?.type === 'lore');
        if (linked.length) {
            let active = new Set();
            try {
                active = await this.lore.activeBookNames();
            } catch (error) {
                console.warn(LOG_PREFIX, 'Não consegui ver os lorebooks ativos', error);
            }
            for (const [id, entry] of linked) {
                if (!active.has(entry.scope.book)) continue;
                const sheet = await this.loadStoredSheet(id);
                if (sheet) list.push({ sheet: this.adapt(sheet), location: 'lorebook' });
            }
        }
        return list;
    }

    async resolve(reference, scope = this.scope()) {
        const raw = typeof reference === 'string' ? reference.trim() : '';
        const template = raw.startsWith('b-') && this.bestiary ? await this.bestiary.get(raw) : null;
        if (template) return { sheet: this.adapt(template), location: 'bestiary' };
        const list = await this.visibleSheets(scope);
        if (PLAYER_ALIASES.has(normalizeName(raw))) {
            const player = list.find(item => item.location === 'player');
            if (!player) throw new Error('There is no player sheet here: open a chat with a character first.');
            return player;
        }
        const wanted = normalizeName(raw);
        let found = list.find(item => item.sheet.id === raw)
            ?? list.find(item => normalizeName(item.sheet.name) === wanted);
        // O nome da persona vale para a ficha do jogador, mesmo que ela tenha sido renomeada.
        if (!found && wanted === normalizeName(scope.userName)) found = list.find(item => item.location === 'player');
        if (!found) {
            const glued = list.filter(item => compactName(item.sheet.name) === compactName(raw));
            if (glued.length === 1) [found] = glued;
        }
        if (!found) {
            const partial = list.filter(item => normalizeName(item.sheet.name).includes(wanted));
            if (partial.length === 1) found = partial[0];
            else if (partial.length > 1) {
                throw new Error(`"${raw}" matches several sheets: ${partial.map(item => `"${item.sheet.name}"`).join(', ')}. Use the exact name.`);
            }
        }
        if (!found) {
            const names = list.map(item => `"${item.sheet.name}"`).join(', ') || 'none';
            throw new Error(`Sheet not found: "${raw}". Available sheets: ${names}.`);
        }
        return found;
    }

    async persist(item, scope) {
        item.sheet.updatedAt = new Date().toISOString();
        if (item.location === 'bestiary') {
            await this.bestiary.put(item.sheet);
        } else if (item.location === 'chat') {
            const sheets = { ...this.chatSheets(scope), [item.sheet.id]: item.sheet };
            await this.writeChatSheets(scope, sheets);
        } else {
            await this.storage.set(SHEETS_TABLE, item.sheet.id, item.sheet);
            this.sheetCache.set(item.sheet.id, item.sheet);
            const entry = this.index[item.sheet.id];
            if (entry && entry.name !== item.sheet.name) {
                entry.name = item.sheet.name;
                await this.saveIndex();
            }
        }
        this.emit({ type: 'sheet', id: item.sheet.id });
    }

    // ---------- leitura (formato compacto para a IA e para a interface) ----------

    view(item) {
        const definition = this.definition;
        const dice = definition.dice;
        const sheet = item.sheet;

        // Itens equipados (numa parte do corpo que ainda existe nas regras) dão bônus.
        const slotIds = new Set(definition.slots.map(slot => slot.id));
        const equipped = (sheet.items ?? []).filter(entry => entry.natural || (entry.slot && slotIds.has(entry.slot)));
        const itemBonus = targetId => equipped
            .filter(entry => entry.bonus?.target === targetId)
            .reduce((total, entry) => total + entry.bonus.value, 0);
        const conditions = sheet.conditions ?? [];
        // Transformações ativas também podem dar bônus: contam junto com as condições.
        const formBonuses = activeForms(definition.power, sheet.power).flatMap(form => form.bonuses)
            .map(entry => ({ target: this.bonusTarget(entry.target), value: entry.value }));
        const conditionBonus = targetId => [...conditions, ...formBonuses]
            .filter(entry => entry.target === targetId)
            .reduce((total, entry) => total + entry.value, 0);

        const attributes = definition.attributes.map(attribute => {
            const score = Number.isFinite(sheet.attributes[attribute.id]) ? sheet.attributes[attribute.id] : definition.defaultScore;
            const count = diceCount(dice, score);
            const fromConditions = conditionBonus(attribute.id);
            const rollBonus = attributeRollBonus(dice, score) + fromConditions;
            return {
                id: attribute.id,
                name: attribute.name,
                score,
                modifier: modifier(score),
                rollBonus,
                conditionBonus: fromConditions,
                termValue: attributeStatBonus(dice, score),
                diceCount: count,
                roll: formatRoll(dice, count, rollBonus),
            };
        });
        const byId = new Map(attributes.map(attribute => [attribute.id, attribute]));
        const levels = new Map(definition.trainingLevels.map(level => [level.id, level]));
        const skills = definition.skills.map(skill => {
            const bonus = Number.isFinite(sheet.skills[skill.id]) ? sheet.skills[skill.id] : 0;
            const level = levels.get(sheet.training?.[skill.id]) ?? null;
            const attribute = byId.get(skill.attribute) ?? null;
            const items = itemBonus(skill.id);
            const fromConditions = conditionBonus(skill.id);
            const total = (attribute?.rollBonus ?? 0) + (level?.bonus ?? 0) + bonus + items + fromConditions;
            const count = attribute ? attribute.diceCount : dice.fixedCount;
            return {
                id: skill.id,
                name: skill.name,
                attribute: attribute?.name ?? null,
                attributeId: attribute?.id ?? null,
                training: level?.id ?? null,
                trainingName: level?.name ?? null,
                trainingBonus: level?.bonus ?? 0,
                bonus,
                itemBonus: items,
                conditionBonus: fromConditions,
                total,
                diceCount: count,
                roll: formatRoll(dice, count, total),
            };
        });
        const resources = definition.resources.map(resource => {
            const value = sheet.resources[resource.id] ?? { current: resource.defaultMax, max: resource.defaultMax };
            return { id: resource.id, name: resource.name, current: value.current, max: value.max };
        });
        const stats = definition.stats.map(stat => {
            const bonus = Number.isFinite(sheet.stats?.[stat.id]) ? sheet.stats[stat.id] : 0;
            const attribute = byId.get(stat.attribute) ?? null;
            const items = itemBonus(stat.id);
            const fromConditions = conditionBonus(stat.id);
            return {
                id: stat.id,
                name: stat.name,
                base: stat.base,
                attribute: attribute?.name ?? null,
                attributeId: attribute?.id ?? null,
                bonus,
                itemBonus: items,
                conditionBonus: fromConditions,
                total: stat.base + (attribute?.termValue ?? 0) + bonus + items + fromConditions,
                // Ao rolar uma estatística (ex.: Iniciativa), o atributo define os dados no método "Ordem".
                rollBonus: stat.base + (attribute?.rollBonus ?? 0) + bonus + items + fromConditions,
                diceCount: attribute ? attribute.diceCount : dice.fixedCount,
                defense: stat.defense === true,
            };
        });
        const checkName = id => skills.find(s => s.id === id)?.name ?? attributes.find(a => a.id === id)?.name
            ?? stats.find(s => s.id === id)?.name ?? null;
        // Habilidades e itens valem em todos os sistemas. Se o teste ou o recurso deles não existe neste,
        // usa o equivalente: o teste de ataque do sistema, ou o recurso depois da Vida (sem ele, sem custo).
        const checkHere = id => (!id ? null : checkName(id) ? id : attackCheckOf(definition)?.id ?? null);
        const costHere = cost => {
            const resource = cost ? definition.resources.find(r => r.id === cost.resource) ?? definition.resources[1] : null;
            return resource ? { amount: cost.amount, resource: resource.name, resourceId: resource.id } : null;
        };
        const abilities = (sheet.abilities ?? []).map(ability => ({
            id: ability.id,
            name: ability.name,
            description: ability.description,
            cost: costHere(ability.cost),
            check: checkHere(ability.check),
            checkName: checkName(checkHere(ability.check)),
            effect: ability.effect,
            effectMode: ability.effectMode ?? 'none',
            fields: definition.abilityFields
                .map(field => ({ id: field.id, name: field.name, value: ability.fields?.[field.id] ?? '' })),
        }));
        const targetName = id => checkName(id) ?? id;
        const items = (sheet.items ?? []).map(entry => {
            const slot = entry.slot && slotIds.has(entry.slot) ? definition.slots.find(s => s.id === entry.slot) : null;
            return {
                id: entry.id,
                name: entry.name,
                description: entry.description,
                quantity: entry.quantity,
                slot: slot?.id ?? null,
                slotName: slot?.name ?? null,
                bonus: entry.bonus ? { target: entry.bonus.target, targetName: targetName(entry.bonus.target), value: entry.bonus.value } : null,
                kind: entry.kind ?? 'other',
                attack: checkHere(entry.attack),
                attackName: checkName(checkHere(entry.attack)),
                damage: entry.damage ?? '',
                damageType: entry.damageType ?? '',
                range: entry.range ?? '',
                effect: entry.effect ?? '',
                effectResource: entry.effectResource,
                effectResourceName: entry.effectResource
                    ? definition.resources.find(r => r.id === entry.effectResource)?.name ?? null
                    : (entry.effect ? definition.resources[0]?.name ?? null : null),
                effectMode: entry.effectMode ?? 'heal',
                crit: entry.crit ?? '',
                natural: entry.natural === true,
                value: entry.value ?? 0,
            };
        });
        const conditionList = conditions.map(entry => ({
            id: entry.id,
            name: entry.name,
            description: entry.description,
            target: entry.target,
            targetName: entry.target ? (ALL_CHECKS.has(entry.target) ? 'todos os testes' : targetName(entry.target)) : null,
            value: entry.value,
            rounds: entry.rounds,
        }));
        return {
            id: sheet.id,
            name: sheet.name,
            kind: sheet.kind,
            role: sheet.role ?? null,
            roleLabel: ROLES[sheet.role]?.label ?? null,
            hostile: ROLES[sheet.role]?.hostile === true,
            threat: sheet.threat ?? null,
            threatLabel: THREATS[sheet.threat]?.label ?? null,
            profile: { ...normalizeProfile(sheet.profile) },
            tags: [...sheet.tags ?? []],
            traits: traitsView(definition.traits, sheet.traits ?? []),
            body: normalizeBody(sheet.body),
            // Caído: o primeiro recurso (Vida) chegou a 0.
            down: Boolean(resources[0] && resources[0].max > 0 && resources[0].current === 0),
            location: item.location,
            link: sheet.link,
            notes: sheet.notes,
            conditions: conditionList,
            checkModifier: conditionBonus('checks'),
            conditionLabel: formBonuses.length ? (conditions.some(entry => entry.value) ? 'condições e transformação' : 'transformação') : 'condições',
            money: sheet.money ?? 0,
            currency: definition.currency,
            attitude: sheet.attitude ?? '',
            attributes,
            skills,
            resources,
            stats,
            power: powerView(definition.power, sheet.power, this.formNames()),
            abilities,
            items,
            updatedAt: sheet.updatedAt,
        };
    }

    toolView(item) {
        const view = this.view(item);
        const dnd = this.definition.dice.attributeBonus === 'modifier';
        const result = {
            id: view.id,
            name: view.name,
            kind: view.kind,
            location: view.location,
            ...npcToolView(view, { full: true }),
            ...(view.power ? { power: powerText(view.power) || 'not set yet: set it with sheet_update "power"' } : {}),
            ...(view.power?.forms.some(form => !form.locked) ? {
                transformations: view.power.forms.filter(form => !form.locked).slice(0, 20).map(form => `${form.name}${[form.effect, form.details].some(Boolean) ? `: ${[form.effect, form.details].filter(Boolean).join('; ')}` : ''}`),
            } : {}),
            resources: view.resources.map(r => ({ name: r.name, current: r.current, max: r.max })),
            stats: view.stats.map(s => {
                const stat = { name: s.name, total: s.total, bonus: s.bonus };
                if (s.itemBonus) stat.from_items = s.itemBonus;
                if (s.defense) stat.is_defense = true;
                return stat;
            }),
            attributes: view.attributes.map(a => (dnd
                ? { name: a.name, score: a.score, mod: formatModifier(a.modifier) }
                : { name: a.name, score: a.score, roll: a.roll })),
            skills: view.skills.map(s => {
                const skill = { name: s.name, attribute: s.attribute, roll: s.roll };
                if (s.trainingName) skill.training = `${s.trainingName} (${formatModifier(s.trainingBonus)})`;
                if (s.bonus) skill.extra_modifier = s.bonus;
                if (s.itemBonus) skill.from_items = s.itemBonus;
                return skill;
            }),
            abilities: view.abilities.map(abilityToolView),
            equipment: {},
            backpack: [],
        };
        for (const slot of this.definition.slots) {
            const worn = view.items.filter(entry => entry.slot === slot.id).map(itemToolView);
            if (worn.length) result.equipment[slot.name] = worn;
        }
        const natural = view.items.filter(entry => entry.natural).map(itemToolView);
        if (natural.length) result.natural_attacks = natural;
        result.backpack = view.items.filter(entry => !entry.slot && !entry.natural).map(itemToolView);
        if (view.conditions.length) result.conditions = view.conditions.map(conditionToolView);
        result.money = `${view.money} ${view.currency}`;
        if (view.attitude) result.attitude_to_player = view.attitude;
        if (view.link) result.linked_lorebook_entry = view.link;
        if (view.notes) result.notes = view.notes;
        return result;
    }

    systemInfo({ section = 'all' } = {}) {
        return this.run(() => {
            const wants = part => !section || section === 'all' || section === part;
            const definition = this.definition;
            const result = {};
            if (wants('rules')) {
                result.rules = rulesText(definition);
                result.dice_method = { ...definition.dice };
                result.default_score = definition.defaultScore;
            }
            if (wants('attributes')) {
                result.attributes = definition.attributes.map(a => ({ name: a.name, description: a.description }));
            }
            if (wants('skills')) {
                result.skills = definition.skills.map(s => ({
                    name: s.name,
                    attribute: definition.attributes.find(a => a.id === s.attribute)?.name ?? null,
                    description: s.description,
                }));
                result.training_levels = definition.trainingLevels.map(level => ({ name: level.name, bonus: level.bonus }));
            }
            if (wants('resources')) {
                result.resources = definition.resources.map(r => ({ name: r.name, description: r.description, default_max: r.defaultMax }));
            }
            if (wants('stats')) {
                const statAttribute = definition.dice.attributeBonus === 'modifier' ? 'modifier' : 'value';
                result.stats = definition.stats.map(s => {
                    const stat = {
                        name: s.name,
                        formula: `${s.base}${s.attribute ? ` + ${definition.attributes.find(a => a.id === s.attribute)?.name ?? '?'} ${statAttribute}` : ''} + sheet bonus + equipped items`,
                        description: s.description,
                    };
                    if (s.defense) stat.is_defense = true;
                    return stat;
                });
            }
            if (definition.power.enabled && (wants('power') || wants('rules'))) result.power_system = powerInfo(definition.power, this.formNames());
            if (definition.traits.length && wants('traits')) {
                result.characteristics = definition.traits.map(item => ({ name: item.name, description: item.description, suggestions: item.options.join(', ') }));
            }
            if (wants('abilities')) {
                result.ability_fields = definition.abilityFields.map(f => ({ name: f.name, description: f.description }));
            }
            if (wants('items')) {
                result.body_slots = definition.slots.map(slot => ({ name: slot.name, description: slot.description }));
                result.item_types = 'weapon (attack check + damage dice, used with item_use), armor (bonus to Defesa while equipped), consumable (effect dice on use, spends 1: potions, bombs), tool, other.';
                result.currency = definition.currency;
            }
            return result;
        });
    }

    listSheets({ location = 'all', role, tag } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const wantedRole = parseRole(role);
            const list = (await this.visibleSheets(scope))
                .filter(item => !location || location === 'all' || item.location === location)
                .filter(item => !wantedRole || item.sheet.role === wantedRole);
            return {
                chat_available: scope.hasChat,
                sheets: list.map(item => this.view(item)).filter(view => !tag || hasMark(view, tag)).map(view => {
                    const entry = {
                        id: view.id,
                        name: view.name,
                        kind: view.kind,
                        location: view.location,
                        ...npcToolView(view),
                        resources: view.resources.map(r => `${r.name} ${r.current}/${r.max}`).join(', '),
                    };
                    const defense = view.stats.find(s => s.defense);
                    if (defense) entry.defense = `${defense.name} ${defense.total}`;
                    if (view.power?.set) entry.power = powerText(view.power, { detail: false });
                    if (view.conditions.length) entry.conditions = view.conditions.map(conditionLabel).join('; ');
                    if (view.money || view.kind === 'player') entry.money = `${view.money} ${view.currency}`;
                    if (view.attitude) entry.attitude = view.attitude;
                    if (view.abilities.length) entry.abilities = view.abilities.map(a => a.name).join(', ');
                    if (view.link) entry.linked_lorebook_entry = view.link;
                    return entry;
                }),
            };
        });
    }

    readSheet(reference) {
        return this.run(async () => this.toolView(await this.resolve(reference)));
    }

    /** Para a interface: escopo atual + fichas visíveis já calculadas (e um modelo do bestiário, se pedido). */
    snapshot({ include = null } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const list = await this.visibleSheets(scope);
            if (include?.startsWith('b-')) {
                const template = await this.bestiary?.get(include);
                if (template) list.push({ sheet: this.adapt(template), location: 'bestiary' });
            }
            return {
                system: this.library.summary(this.library.active),
                definition: structuredClone(this.definition),
                scope: { chatId: scope.chatId, hasChat: scope.hasChat, playerKey: scope.playerKey, characterName: scope.characterName },
                sheets: list.map(item => this.view(item)),
            };
        });
    }

    // ---------- escrita ----------

    /**
     * Aplica mudanças numa ficha. Listas podem vir como [{name, score}] ou mapas {"Força": 14}.
     * `value` também é aceito no lugar de score/bonus; para recursos, `value` sozinho define o atual
     * (ou atual e máximo ao criar).
     */
    applyChanges(sheet, { name, notes, attributes, skills, resources, stats, attitude, role, threat, money, ...rest } = {}, { creating = false } = {}) {
        if (sheet.kind !== 'player') {
            if (role !== undefined && role !== null && role !== '') sheet.role = parseRole(role, { strict: true });
            if (threat !== undefined && threat !== null) {
                const next = parseThreat(threat, { strict: true });
                // Mudar a ameaça refaz os números da ficha; o que vier junto na chamada é aplicado por cima.
                if (next && next !== sheet.threat) Object.assign(sheet, startingValues(this.definition, next));
                sheet.threat = next;
            }
        }
        // Quem é. O jogador não tem segredo de narrador: ele mesmo lê a ficha.
        const profile = Object.fromEntries(PROFILE_FIELDS
            .filter(field => rest[field] !== undefined && rest[field] !== null && !(field === 'secret' && sheet.kind === 'player'))
            .map(field => [field, rest[field]]));
        if (Object.keys(profile).length) sheet.profile = normalizeProfile({ ...sheet.profile, ...profile });
        if (rest.tags !== undefined && rest.tags !== null) sheet.tags = changeTags(sheet.tags, rest.tags);
        if (rest.traits !== undefined && rest.traits !== null) sheet.traits = changeTraits(sheet.traits, rest.traits, this.definition.traits);
        // `body` muda só as partes citadas; `bodyList` (a ficha aberta) troca a lista toda.
        if (rest.body !== undefined && rest.body !== null) sheet.body = changeBody(sheet.body, rest.body);
        if (Array.isArray(rest.bodyList)) sheet.body = normalizeBody(rest.bodyList);
        const { power, powerShown, powerForm, powerMultiplier } = rest;
        // Sem sistema de poder, o que vier é ignorado: não vale derrubar a ficha inteira por isso.
        if (this.definition.power.enabled) {
            const given = value => value !== undefined && value !== null;
            if (given(power) || given(powerShown)) sheet.power = changePower(this.definition.power, sheet.power, { changes: toChangeList(power), shown: powerShown ?? undefined });
            if (given(powerForm) || given(powerMultiplier)) sheet.power = putInForm(this.definition.power, sheet.power, { form: powerForm, multiplier: powerMultiplier });
        }
        if (money !== undefined && money !== null && money !== '') sheet.money = toInt(money, 'money', { min: 0, max: MONEY_MAX });
        if (attitude !== undefined && attitude !== null) sheet.attitude = String(attitude).normalize('NFC').trim().slice(0, MAX_ATTITUDE);
        for (const change of toChangeList(stats)) {
            const stat = this.requireItem(KINDS.stats, change.name ?? change.id);
            sheet.stats = sheet.stats ?? {};
            sheet.stats[stat.id] = toInt(change.bonus ?? change.value, `${stat.name} bonus`, BONUS_RANGE);
        }
        if (name !== undefined && name !== null) {
            const clean = String(name).normalize('NFC').trim();
            if (!clean) throw new Error('Sheet name cannot be empty.');
            sheet.name = clean.slice(0, MAX_NAME);
        }
        if (notes !== undefined && notes !== null) sheet.notes = String(notes).normalize('NFC').slice(0, MAX_NOTES);
        for (const change of toChangeList(attributes)) {
            const attribute = this.requireItem(KINDS.attributes, change.name ?? change.id);
            sheet.attributes[attribute.id] = toInt(change.score ?? change.value, `${attribute.name} score`, SCORE_RANGE);
        }
        for (const change of toChangeList(skills)) {
            const skill = this.requireItem(KINDS.skills, change.name ?? change.id);
            const extra = change.bonus ?? change.value;
            if (extra !== undefined && extra !== null && extra !== '') {
                sheet.skills[skill.id] = toInt(extra, `${skill.name} bonus`, BONUS_RANGE);
            }
            const training = change.training ?? (change.loose ? this.trainingInName(change.name, skill, extra === undefined) : change.training);
            if (training !== undefined) {
                sheet.training = sheet.training ?? {};
                const wanted = training === null ? '' : normalizeName(training);
                if (!wanted || ['none', 'nenhum', 'destreinado', 'untrained', '0'].includes(wanted)) {
                    delete sheet.training[skill.id];
                } else {
                    sheet.training[skill.id] = this.requireItem(KINDS.trainingLevels, training).id;
                }
            }
        }
        for (const change of toChangeList(resources)) {
            const resource = this.requireItem(KINDS.resources, change.name ?? change.id);
            const value = sheet.resources[resource.id] ?? { current: resource.defaultMax, max: resource.defaultMax };
            let max = change.max;
            let current = change.current;
            if (change.value !== undefined && change.value !== null && max === undefined && current === undefined) {
                current = change.value;
                if (creating) max = change.value;
            }
            if (max !== undefined && max !== null) value.max = toInt(max, `${resource.name} max`, RESOURCE_RANGE);
            if (current !== undefined && current !== null) value.current = toInt(current, `${resource.name} current`, RESOURCE_RANGE);
            else if (creating && max !== undefined && max !== null) value.current = value.max;
            value.current = Math.min(value.current, value.max);
            sheet.resources[resource.id] = value;
        }
    }

    /** "Luta Veterano", sem dois-pontos: o que sobra depois do nome da perícia é o nível de treino. */
    trainingInName(text, skill, required) {
        const rest = normalizeName(String(text).normalize('NFC')).replace(normalizeName(skill.name), '').trim();
        if (!rest) return undefined;
        return required || this.findItem(KINDS.trainingLevels, rest) ? rest : undefined;
    }

    // ---------- diário de alterações (desfazer ao regenerar) ----------

    /** Guarda o estado da ficha antes da primeira mudança feita por uma run. */
    async captureSheet(runId, item, scope) {
        if (!runId || !this.journal) return;
        if (item.location === 'bestiary') {
            await this.bestiary.capture(runId, item.sheet.id);
            return;
        }
        await this.journal.capture(runId, `sheet:${item.sheet.id}`, async () => ({
            kind: 'sheet',
            id: item.sheet.id,
            chatId: scope.chatId,
            before: {
                location: item.location,
                sheet: structuredClone(item.sheet),
                indexEntry: this.index[item.sheet.id] ? structuredClone(this.index[item.sheet.id]) : null,
            },
        }));
    }

    async captureNewSheet(runId, id, scope) {
        if (!runId || !this.journal) return;
        await this.journal.capture(runId, `sheet:${id}`, async () => ({ kind: 'sheet', id, chatId: scope.chatId, before: null }));
    }

    /**
     * Volta as fichas tocadas por uma run ao estado anterior. Fichas de NPC guardadas num chat só
     * podem ser desfeitas com esse chat aberto.
     */
    undoEntries(entries, chatId) {
        return this.run(async () => {
            const scope = this.scope();
            const sameChat = !chatId || chatId === scope.chatId;
            let restored = 0;
            let skipped = 0;
            let chatSheets = scope.hasChat && sameChat ? { ...this.chatSheets(scope) } : null;
            let chatChanged = false;
            let indexChanged = false;

            for (const entry of [...entries].reverse()) {
                const touchesChat = entry.before === null ? Boolean(chatSheets?.[entry.id]) || !this.index[entry.id] : entry.before.location === 'chat';
                if (touchesChat && !chatSheets) {
                    skipped++;
                    continue;
                }
                // Remove a versão atual de onde quer que esteja.
                if (chatSheets?.[entry.id]) {
                    delete chatSheets[entry.id];
                    chatChanged = true;
                }
                if (this.index[entry.id]) {
                    delete this.index[entry.id];
                    indexChanged = true;
                    await this.storage.remove(SHEETS_TABLE, entry.id);
                    this.sheetCache.delete(entry.id);
                }
                // Recoloca a versão de antes (se existia).
                if (entry.before) {
                    const sheet = normalizeSheet(entry.before.sheet);
                    if (entry.before.location === 'chat') {
                        chatSheets[entry.id] = sheet;
                        chatChanged = true;
                    } else {
                        await this.storage.set(SHEETS_TABLE, entry.id, sheet);
                        this.sheetCache.set(entry.id, sheet);
                        if (entry.before.indexEntry) {
                            this.index[entry.id] = structuredClone(entry.before.indexEntry);
                            indexChanged = true;
                        }
                    }
                }
                restored++;
            }
            if (chatChanged) await this.writeChatSheets(scope, chatSheets);
            if (indexChanged) await this.saveIndex();
            if (restored) this.emit({ type: 'undo' });
            return { restored, skipped };
        });
    }

    /** Estado atual das fichas das entradas (para refazer ao voltar numa swipe). */
    snapshotEntries(entries) {
        return this.run(async () => {
            const scope = this.scope();
            const chatSheets = this.chatSheets(scope);
            const result = [];
            for (const entry of entries) {
                if (entry.kind !== 'sheet') continue;
                let before = null;
                if (chatSheets[entry.id]) {
                    before = { location: 'chat', sheet: structuredClone(chatSheets[entry.id]), indexEntry: null };
                } else if (this.index[entry.id]) {
                    const sheet = await this.loadStoredSheet(entry.id);
                    if (sheet) {
                        before = {
                            location: this.index[entry.id].scope?.type ?? 'stored',
                            sheet: structuredClone(sheet),
                            indexEntry: structuredClone(this.index[entry.id]),
                        };
                    }
                }
                result.push({ key: entry.key, kind: 'sheet', id: entry.id, chatId: scope.chatId, before });
            }
            return result;
        });
    }

    /** Monta (sem gravar) a ficha de um NPC: ameaça, papel, valores, habilidades e itens. */
    buildNpc({ name, threat, abilities, items, role, ...values }, { prefix = 'n' } = {}) {
        const clean = String(name ?? '').normalize('NFC').trim();
        if (!clean) throw new Error('"name" is required.');
        const threatId = parseThreat(threat, { strict: true });
        const sheet = this.newSheet({ name: clean.slice(0, MAX_NAME), kind: 'npc', threat: threatId, prefix });
        this.applyChanges(sheet, { ...values, role: role || (threatId === 'boss' ? 'boss' : undefined) }, { creating: true });
        for (const input of Array.isArray(abilities) ? abilities.slice(0, MAX_ABILITIES) : []) {
            if (!input?.name || sheet.abilities.some(a => normalizeName(a.name) === normalizeName(input.name))) continue;
            sheet.abilities.push(this.buildAbility(null, input));
        }
        for (const input of Array.isArray(items) ? items.slice(0, MAX_ITEMS) : []) {
            if (!input?.name) continue;
            sheet.items.push(this.buildItem(null, { quantity: 1, ...input }));
        }
        // Uma criatura com ameaça sempre tem com o que atacar.
        if (threatId && !sheet.items.some(item => item.kind === 'weapon')) sheet.items.push(normalizeItem(basicAttack(this.definition, threatId)));
        return sheet;
    }

    /** Cópia de uma ficha, descansada e com id novo. */
    cloneSheet(source, { name, prefix = 'n' } = {}) {
        const sheet = normalizeSheet({ ...structuredClone(source), id: generateId(prefix), kind: 'npc', link: null, updatedAt: new Date().toISOString() });
        if (name) sheet.name = String(name).slice(0, MAX_NAME);
        sheet.conditions = sheet.conditions.filter(condition => !condition.rounds);
        for (const value of Object.values(sheet.resources)) value.current = value.max;
        return sheet;
    }

    /** Grava fichas novas no chat aberto. */
    async addToChat(sheets, scope, runId) {
        if (!scope.hasChat) throw new Error('No chat is open. Open a chat, or link the sheet to a lorebook entry with link_lorebook.');
        const all = { ...this.chatSheets(scope) };
        for (const sheet of sheets) {
            await this.captureNewSheet(runId, sheet.id, scope);
            all[sheet.id] = sheet;
        }
        await this.writeChatSheets(scope, all);
        this.emit({ type: 'sheet', id: sheets[0]?.id });
    }

    createSheet({ linkLorebook, count = 1, rename = false, runId, ...input } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const copies = toInt(count ?? 1, 'count', { min: 1, max: MAX_COPIES });
            const first = this.buildNpc(input);
            const names = (await this.visibleSheets(scope)).map(item => item.sheet.name);
            const clash = names.find(name => normalizeName(name) === normalizeName(first.name));
            if (copies > 1) {
                if (linkLorebook) throw new Error('"count" cannot be used with link_lorebook: only one sheet can be linked to an entry.');
                const sheets = numberedNames(first.name, copies, names).map(name => this.cloneSheet(first, { name }));
                await this.addToChat(sheets, scope, runId);
                return { created: sheets.map(sheet => sheet.name), ...this.toolView({ sheet: sheets[0], location: 'chat' }), note: 'All copies are equal; this is the first one.' };
            }
            if (clash && rename) [first.name] = numberedNames(first.name, 1, names);
            else if (clash) throw new Error(`A sheet named "${clash}" already exists here. Use sheet_update to change it.`);

            if (linkLorebook) {
                const link = await this.lore.describeEntry(linkLorebook.book, linkLorebook.uid);
                await this.captureNewSheet(runId, first.id, scope);
                first.link = { book: link.book, uid: link.uid, title: link.title };
                this.index[first.id] = { name: first.name, kind: 'npc', scope: { type: 'lore', book: link.book, uid: link.uid } };
                await this.saveIndex();
                await this.persist({ sheet: first, location: 'lorebook' }, scope);
                return this.toolView({ sheet: first, location: 'lorebook' });
            }
            await this.addToChat([first], scope, runId);
            return this.toolView({ sheet: first, location: 'chat' });
        });
    }

    /** Copia uma ficha de NPC no chat ("Goblin" → "Goblin 2", "Goblin 3"). Devolve os ids. */
    duplicateSheet(reference, { count = 1, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const source = await this.resolve(reference, scope);
            const copies = toInt(count, 'count', { min: 1, max: MAX_COPIES });
            const names = (await this.visibleSheets(scope)).map(item => item.sheet.name);
            const stem = source.sheet.name.replace(/\s+\d+$/, '');
            const sheets = [];
            for (let i = 0; i < copies; i++) {
                const [name] = numberedNames(stem, 1, [stem, ...names, ...sheets.map(sheet => sheet.name)]);
                sheets.push(this.cloneSheet(source.sheet, { name }));
            }
            await this.addToChat(sheets, scope, runId);
            return sheets.map(sheet => ({ id: sheet.id, name: sheet.name }));
        });
    }

    updateSheet(reference, { linkLorebook, unlinkLorebook, runId, ...changes } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            // Valida numa cópia antes de registrar e mexer de verdade.
            const draft = structuredClone(item.sheet);
            this.applyChanges(draft, changes);
            if (normalizeName(draft.name) !== normalizeName(item.sheet.name) && item.location !== 'bestiary') {
                const clash = (await this.visibleSheets(scope)).find(other => other.sheet.id !== item.sheet.id && normalizeName(other.sheet.name) === normalizeName(draft.name));
                if (clash) throw new Error(`A sheet named "${clash.sheet.name}" already exists here.`);
            }
            let link = null;
            if (linkLorebook) {
                if (item.location === 'bestiary') throw new Error('Bestiary creatures are templates: spawn one in the chat first.');
                if (item.sheet.kind === 'player') throw new Error('The player sheet cannot be linked to a lorebook.');
                link = await this.lore.describeEntry(linkLorebook.book, linkLorebook.uid);
            } else if (unlinkLorebook && item.location === 'lorebook' && !scope.hasChat) {
                throw new Error('Open a chat to move the sheet back into it.');
            }

            await this.captureSheet(runId, item, scope);
            Object.assign(item.sheet, draft);

            if (link) {
                item.sheet.link = { book: link.book, uid: link.uid, title: link.title };
                if (item.location === 'chat') {
                    const sheets = { ...this.chatSheets(scope) };
                    delete sheets[item.sheet.id];
                    await this.writeChatSheets(scope, sheets);
                }
                this.index[item.sheet.id] = { name: item.sheet.name, kind: 'npc', scope: { type: 'lore', book: link.book, uid: link.uid } };
                await this.saveIndex();
                item.location = 'lorebook';
            } else if (unlinkLorebook && item.location === 'lorebook') {
                delete this.index[item.sheet.id];
                await this.saveIndex();
                await this.storage.remove(SHEETS_TABLE, item.sheet.id);
                this.sheetCache.delete(item.sheet.id);
                item.sheet.link = null;
                item.location = 'chat';
            }

            await this.persist(item, scope);
            return this.toolView(item);
        });
    }

    // ---------- mexer na ficha com IA (o plano vem de sheet-plan.js) ----------

    /** O que a IA precisa saber para mexer nesta ficha. */
    sheetForPlan(reference) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const others = (await this.visibleSheets(scope)).filter(other => other.sheet.id !== item.sheet.id).map(other => this.view(other));
            return {
                definition: structuredClone(this.definition),
                view: this.view(item),
                current: this.toolView(item),
                others: others.filter(view => view.power?.set).slice(0, 15).map(view => `${view.name} ${powerText(view.power, { detail: false })}`),
            };
        });
    }

    /** Confere o plano numa cópia: nada é gravado. */
    previewSheetPlan(reference, plan) {
        return this.run(async () => checkSheetPlan({ system: this, item: await this.resolve(reference), plan }));
    }

    /** Aplica as mudanças escolhidas de uma vez. Devolve a ficha de antes, para desfazer. */
    applySheetPlan(reference, changes) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const draft = structuredClone(item.sheet);
            const failed = [];
            for (const { title, change } of changes) {
                const attempt = structuredClone(draft);
                try {
                    applySheetChange(this, attempt, change);
                    Object.assign(draft, attempt);
                } catch (error) {
                    failed.push(`${change.entry?.name ?? title}: ${error.message}`);
                }
            }
            const clash = item.location !== 'bestiary' && normalizeName(draft.name) !== normalizeName(item.sheet.name)
                && (await this.visibleSheets(scope)).find(other => other.sheet.id !== item.sheet.id && normalizeName(other.sheet.name) === normalizeName(draft.name));
            if (clash) {
                draft.name = item.sheet.name;
                failed.push(`nome: já existe "${clash.sheet.name}"`);
            }
            const before = structuredClone(item.sheet);
            Object.assign(item.sheet, draft);
            await this.persist(item, scope);
            return { id: before.id, before, failed };
        });
    }

    /** Volta uma ficha ao que era (o "Desfazer" depois de mexer com IA). */
    restoreSheet(before) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(before.id, scope);
            Object.assign(item.sheet, normalizeSheet(before));
            await this.persist(item, scope);
            return item.sheet.name;
        });
    }

    adjustResource(reference, { resource, delta, set, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const definition = this.requireItem(KINDS.resources, resource);
            const current = item.sheet.resources[definition.id] ?? { current: definition.defaultMax, max: definition.defaultMax };
            const before = current.current;
            let target;
            if (set !== undefined && set !== null) target = toInt(set, 'set', { min: -RESOURCE_RANGE.max, max: RESOURCE_RANGE.max });
            else if (delta !== undefined && delta !== null) target = before + toInt(delta, 'delta', { min: -RESOURCE_RANGE.max, max: RESOURCE_RANGE.max });
            else throw new Error('Pass "delta" (e.g. -5 for damage, 3 for healing) or "set".');

            await this.captureSheet(runId, item, scope);
            const value = { ...current, current: Math.max(0, Math.min(current.max, target)) };
            item.sheet.resources[definition.id] = value;
            await this.persist(item, scope);
            const result = { sheet: item.sheet.name, resource: definition.name, before, after: value.current, max: value.max };
            if (value.current === 0) result.note = `${definition.name} reached 0.`;
            if (target > value.max) result.note = `Capped at the max (${value.max}).`;
            return result;
        });
    }

    deleteSheet(reference, { runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            if (item.location === 'player') throw new Error('The player sheet cannot be deleted.');
            await this.captureSheet(runId, item, scope);
            if (item.location === 'bestiary') {
                await this.bestiary.drop(item.sheet.id);
            } else if (item.location === 'chat') {
                const sheets = { ...this.chatSheets(scope) };
                delete sheets[item.sheet.id];
                await this.writeChatSheets(scope, sheets);
            } else {
                delete this.index[item.sheet.id];
                await this.saveIndex();
                await this.storage.remove(SHEETS_TABLE, item.sheet.id);
                this.sheetCache.delete(item.sheet.id);
            }
            this.emit({ type: 'sheet', id: item.sheet.id });
            return { deleted: item.sheet.name };
        });
    }

    // ---------- testes ----------

    d20() {
        return this.die(20);
    }

    die(sides) {
        return Math.min(sides, Math.floor(this.random() * sides) + 1);
    }

    /** Estatística de defesa de uma ficha (a marcada como Defesa, ou a que se chama "Defesa"). */
    defenseOf(view, statName) {
        const stat = statName
            ? findByName(view.stats, statName)
            : view.stats.find(s => s.defense) ?? findByName(view.stats, 'Defesa');
        if (!stat) {
            throw new Error(statName
                ? `Unknown stat "${statName}" on ${view.name}. Stats: ${view.stats.map(s => s.name).join(', ') || 'none'}.`
                : `No defense stat in the rules; pass "dc" instead of a target.`);
        }
        return stat;
    }

    /**
     * Rola um teste de perícia, atributo ou estatística conforme o método de rolagem das regras,
     * contra uma CD ou contra a Defesa de outra ficha. Não grava nada.
     */
    async performCheck(view, { check, dc, against, againstStat, againstCheck, mode = 'normal', bonus = 0, extraDice = 0, critFrom = 20, scope }) {
        const wanted = String(check ?? '').normalize('NFC').trim();
        if (!wanted) throw new Error('"check" is required (a skill, attribute or stat name).');
        const skill = findByName(view.skills, wanted);
        const attribute = skill ? null : findByName(view.attributes, wanted);
        const stat = skill || attribute ? null : findByName(view.stats, wanted);
        if (!skill && !attribute && !stat) {
            const names = [...view.skills, ...view.attributes, ...view.stats].map(item => item.name).join(', ');
            throw new Error(`Unknown check "${wanted}". Use a skill, attribute or stat: ${names}.`);
        }
        const dice = this.definition.dice;
        const rollMode = ['advantage', 'disadvantage'].includes(mode) ? mode : 'normal';
        const situational = toInt(bonus ?? 0, 'bonus', BONUS_RANGE);
        const subject = skill ?? attribute ?? stat;
        const flat = skill ? skill.total : attribute ? attribute.rollBonus : stat.rollBonus;
        const allChecks = view.checkModifier ?? 0;
        const pool = rollPool(dice, subject.diceCount, {
            mode: rollMode,
            extraDice: toInt(extraDice ?? 0, 'extra_dice', { min: -10, max: 10 }),
            rollDie: sides => this.die(sides),
        });
        let total = pool.result + flat + allChecks + situational;

        let target = dc === undefined || dc === null || dc === '' ? null : toInt(dc, 'dc', { min: 0, max: 1000 });
        let defense = null;
        let opposed = null;
        let edge = null;
        if (target === null && against && againstCheck) {
            // Teste resistido: o alvo rola a perícia dele; empate fica com o alvo.
            const opponent = await this.resolve(against, scope);
            const theirs = await this.performCheck(this.view(opponent), { check: againstCheck, scope });
            edge = powerEdge(this.definition.power, view.power, this.view(opponent).power);
            opposed = { sheet: theirs.sheet, check: theirs.check, total: theirs.total, math: theirs.math };
            target = theirs.total;
        } else if (target === null && against) {
            const opponent = await this.resolve(against, scope);
            const opponentView = this.view(opponent);
            const defenseStat = this.defenseOf(opponentView, againstStat);
            edge = powerEdge(this.definition.power, view.power, opponentView.power);
            target = defenseStat.total;
            defense = { sheet: opponentView.name, stat: defenseStat.name, value: defenseStat.total };
        }

        // Quem é bem mais forte leva vantagem, se o usuário ligou isso no sistema de poder.
        if (edge) total += edge.bonus;

        // De onde vem cada número somado (para a IA não precisar adivinhar).
        const parts = [];
        if (skill) {
            const attr = view.attributes.find(a => a.id === skill.attributeId);
            if (attr?.rollBonus) parts.push([attr.name, attr.rollBonus]);
            if (skill.trainingBonus) parts.push([`treino ${skill.trainingName}`, skill.trainingBonus]);
            if (skill.bonus) parts.push(['modificador extra', skill.bonus]);
            if (skill.itemBonus) parts.push(['itens', skill.itemBonus]);
            if (skill.conditionBonus) parts.push([view.conditionLabel, skill.conditionBonus]);
        } else if (attribute) {
            const base = attribute.rollBonus - attribute.conditionBonus;
            if (base) parts.push([dice.attributeBonus === 'modifier' ? `modificador de ${attribute.name}` : attribute.name, base]);
            if (attribute.conditionBonus) parts.push([view.conditionLabel, attribute.conditionBonus]);
        } else {
            const attr = view.attributes.find(a => a.id === stat.attributeId);
            if (stat.base) parts.push(['base', stat.base]);
            if (attr?.rollBonus) parts.push([attr.name, attr.rollBonus]);
            if (stat.bonus) parts.push(['bônus', stat.bonus]);
            if (stat.itemBonus) parts.push(['itens', stat.itemBonus]);
            if (stat.conditionBonus) parts.push([view.conditionLabel, stat.conditionBonus]);
        }
        const counted = parts.reduce((sum, [, value]) => sum + value, 0);
        if (counted !== flat) parts.push(['outros', flat - counted]);
        if (allChecks) parts.push([`${view.conditionLabel} (todos os testes)`, allChecks]);
        if (situational) parts.push(['situacional', situational]);
        if (edge?.bonus) parts.push([edge.label, edge.bonus]);

        const diceText = pool.keep === 'sum'
            ? `${pool.label} [${pool.rolls.join(' + ')}] = ${pool.result}`
            : pool.rolls.length === 1
                ? `${pool.label}: ${pool.result}`
                : `${pool.label} [${pool.rolls.join(', ')}] → fica ${pool.result}`;
        const math = diceText + parts.map(([label, value]) => ` ${value < 0 ? '-' : '+'} ${Math.abs(value)} (${label})`).join('') + ` = ${total}`;

        let natural = null;
        let critical = false;
        if (pool.keep !== 'sum' && dice.sides === 20) {
            if (pool.result === 20) natural = 20;
            if (pool.result === 1) natural = 1;
            critical = pool.result >= critFrom;
        }
        let outcome = null;
        let margin = null;
        let succeeded = opposed ? total > target : total >= target;
        // Regra opcional do sistema: 20 natural sempre passa e 1 natural sempre falha.
        if (dice.naturalRule === 'auto' && !opposed && natural) succeeded = natural === 20;
        if (target !== null) {
            margin = total - target;
            outcome = succeeded
                ? (critical ? 'CRITICAL SUCCESS' : 'SUCCESS')
                : (natural === 1 ? 'CRITICAL FAILURE' : 'FAILURE');
        }
        const versusEn = opposed
            ? `${opposed.sheet}'s ${opposed.check} ${target}, opposed roll; a tie goes to ${opposed.sheet}`
            : defense ? `${defense.stat} ${target} of ${defense.sheet}` : `DC ${target}`;
        const degree = margin === null ? '' : margin >= 10 ? ', a great success' : margin <= -10 ? ', a bad failure' : Math.abs(margin) <= 1 ? ', by a hair' : '';
        const readThis = outcome
            ? `${view.name} — ${subject.name}: ${outcome}${degree} (total ${total} vs ${versusEn}, margin ${formatModifier(margin)}). `
                + 'This result is final: narrate exactly this, without rerolling or recomputing.'
            : `${view.name} — ${subject.name}: total ${total} (no DC given). Compare it with the difficulty you had in mind `
                + '(10 easy, 15 medium, 20 hard) and narrate; do not reroll.';

        const result = {
            read_this: readThis,
            outcome: outcome ?? 'NO DC',
            total,
        };
        if (target !== null) {
            result.dc = target;
            result.margin = margin;
            result.success = succeeded;
        }
        if (defense) result.against = defense;
        if (opposed) result.opposed_by = opposed;
        Object.assign(result, {
            sheet: view.name,
            check: subject.name,
            type: skill ? 'skill' : attribute ? 'attribute' : 'stat',
            mode: rollMode,
            math,
            dice: pool.label,
            rolls: pool.rolls,
            kept_die: pool.result,
            modifier: formatModifier(flat + allChecks),
        });
        if (dice.sides === 20 && pool.keep !== 'sum') result.d20 = pool.result;
        if (situational) result.situational_bonus = formatModifier(situational);
        if (natural) result.natural = natural;
        if (critical) result.critical_threat = true;

        const versusPt = opposed
            ? ` vs ${opposed.check} de ${opposed.sheet} (${opposed.math})`
            : defense ? ` vs ${defense.stat} ${target} de ${defense.sheet}` : target !== null ? ` vs CD ${target}` : '';
        result.summary = `${subject.name} de ${view.name}: ${math}${versusPt}`
            + (outcome ? ` → ${OUTCOME_PT[outcome]} (margem ${formatModifier(margin)})` : '')
            + (natural === 20 ? ' (20 natural!)' : natural === 1 ? ' (1 natural!)' : '');
        return result;
    }

    roll(reference, { check, dc, against, againstStat, againstCheck, mode = 'normal', bonus = 0, extraDice = 0, reason, secret = false } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const result = await this.performCheck(this.view(item), { check, dc, against, againstStat, againstCheck, mode, bonus, extraDice, scope });
            if (reason) result.reason = String(reason).slice(0, 200);
            if (secret) markSecret(result);
            this.emit({ type: 'roll', result });
            return result;
        });
    }

    // ---------- dinheiro ----------

    /** Muda a moeda das regras (nome). */
    setCurrency(name) {
        return this.run(async () => {
            const clean = String(name ?? '').normalize('NFC').trim().slice(0, 30);
            if (!clean) throw new Error('O nome da moeda é obrigatório.');
            this.definition.currency = clean;
            await this.saveDefinition();
            this.emit({ type: 'definition' });
            return clean;
        });
    }

    /** Ganha, gasta ou acerta o dinheiro; com "to", paga de uma ficha para outra. */
    money(reference, { delta, set, to, reason, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const currency = this.definition.currency;
            const before = item.sheet.money ?? 0;
            if (to) {
                const recipient = await this.resolve(to, scope);
                if (recipient.sheet.id === item.sheet.id) throw new Error('"to" must be another sheet.');
                const amount = Math.abs(toInt(delta ?? set, 'amount', { min: -MONEY_MAX, max: MONEY_MAX }));
                if (!amount) throw new Error('Pass the amount in "delta".');
                if (amount > before) throw new Error(`Not enough money: ${item.sheet.name} has ${before} ${currency}, needs ${amount}.`);
                await this.captureSheet(runId, item, scope);
                await this.captureSheet(runId, recipient, scope);
                const theirBefore = recipient.sheet.money ?? 0;
                item.sheet.money = before - amount;
                recipient.sheet.money = Math.min(MONEY_MAX, theirBefore + amount);
                await this.persist(item, scope);
                await this.persist(recipient, scope);
                return {
                    read_this: `${item.sheet.name} paid ${amount} ${currency} to ${recipient.sheet.name}: ${item.sheet.name} ${before} → ${item.sheet.money}, ${recipient.sheet.name} ${theirBefore} → ${recipient.sheet.money}. Already applied.`,
                    sheet: item.sheet.name, before, after: item.sheet.money, to: recipient.sheet.name, amount, currency,
                    summary: `${item.sheet.name} pagou ${amount} ${currency} a ${recipient.sheet.name}${reason ? ` (${String(reason).slice(0, 80)})` : ''}`,
                };
            }
            let after;
            if (set !== undefined && set !== null && set !== '') after = toInt(set, 'set', { min: 0, max: MONEY_MAX });
            else if (delta !== undefined && delta !== null && delta !== '') after = before + toInt(delta, 'delta', { min: -MONEY_MAX, max: MONEY_MAX });
            else throw new Error('Pass "delta" (e.g. -15 to spend, 30 to gain) or "set".');
            if (after < 0) throw new Error(`Not enough money: ${item.sheet.name} has ${before} ${currency}, the change was ${after - before}. Nothing was changed.`);
            await this.captureSheet(runId, item, scope);
            item.sheet.money = Math.min(MONEY_MAX, after);
            await this.persist(item, scope);
            const change = item.sheet.money - before;
            return {
                read_this: `${item.sheet.name}: ${before} → ${item.sheet.money} ${currency} (${change >= 0 ? '+' : ''}${change}). Already applied.`,
                sheet: item.sheet.name, before, after: item.sheet.money, currency,
                summary: `${currency} de ${item.sheet.name}: ${before} → ${item.sheet.money}${reason ? ` (${String(reason).slice(0, 80)})` : ''}`,
            };
        });
    }

    // ---------- descanso ----------

    /**
     * Descanso longo: recursos no máximo e condições com duração acabam.
     * Curto: cada recurso recupera metade do máximo (arredondado para cima).
     */
    rest(reference, { kind = 'long', runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const long = kind !== 'short';
            const refs = Array.isArray(reference) ? reference : [reference];
            let items;
            const only = refs.length === 1 ? normalizeName(refs[0] ?? '') : '';
            if (ALL_SHEETS.has(only)) items = await this.visibleSheets(scope);
            else if (PARTY.has(only)) items = (await this.visibleSheets(scope)).filter(entry => entry.location === 'player' || entry.sheet.role === 'ally');
            else {
                items = [];
                for (const ref of refs) items.push(await this.resolve(ref, scope));
            }
            const results = [];
            for (const item of items) {
                await this.captureSheet(runId, item, scope);
                const view = this.view(item);
                const changes = [];
                for (const resource of view.resources) {
                    const gain = long ? resource.max - resource.current : Math.ceil(resource.max / 2);
                    const after = Math.min(resource.max, resource.current + Math.max(0, gain));
                    if (after !== resource.current) changes.push(`${resource.name} ${resource.current} → ${after}/${resource.max}`);
                    item.sheet.resources[resource.id] = { current: after, max: resource.max };
                }
                const ended = long ? (item.sheet.conditions ?? []).filter(c => c.rounds).map(c => c.name) : [];
                if (ended.length) item.sheet.conditions = item.sheet.conditions.filter(c => !c.rounds);
                await this.persist(item, scope);
                results.push({ sheet: item.sheet.name, recovered: changes, conditions_ended: ended });
            }
            const label = long ? 'long rest' : 'short rest';
            return {
                read_this: `${label}: ${results.map(r => `${r.sheet} (${r.recovered.join(', ') || 'nothing to recover'}${r.conditions_ended.length ? `; ended ${r.conditions_ended.join(', ')}` : ''})`).join('; ')}. Already applied. Advance the clock with game_time if time passed.`,
                kind: long ? 'long' : 'short',
                sheets: results,
                summary: `${long ? 'Descanso longo' : 'Descanso curto'}: ${results.map(r => r.sheet).join(', ')}`,
            };
        });
    }

    // ---------- rolagem livre ----------

    /** Rola uma expressão ("2d6+3", "1d100", "1d8+FOR" com ficha). Não grava nada. */
    rollDice({ expression, sheet, reason, secret = false } = {}) {
        return this.run(async () => {
            const text = String(expression ?? '').normalize('NFC').trim();
            if (!text) throw new Error('"expression" is required, e.g. "2d6+3" or "1d100".');
            let view = { name: null, attributes: [], skills: [], stats: [] };
            // Nomes de atributo sem dizer de quem: usa a ficha do jogador.
            const named = /[a-zà-ÿ]{3}/i.test(text.replace(/\d*d\d+/gi, ' '));
            if (sheet || named) {
                try {
                    view = this.view(await this.resolve(sheet || 'player', this.scope()));
                } catch (error) {
                    if (sheet) throw error;
                }
            }
            const rolled = rollExpression(text, view, sides => this.die(sides));
            if (!rolled) {
                throw new Error(`Invalid expression "${text}". Use dice and numbers like "2d6+3", "1d100", "d20-1"${sheet ? ', or attribute/skill names of the sheet like "1d8+FOR"' : ' (pass "sheet" to use attribute names)'}.`);
            }
            const result = {
                read_this: `${reason ? `${String(reason).slice(0, 120)}: ` : ''}${text} = ${rolled.total} (${rolled.detail}). This number is final: use it as it is.`,
                total: rolled.total,
                expression: text,
                detail: rolled.detail,
                summary: `${reason ? `${String(reason).slice(0, 80)}: ` : ''}${view.name ? `${view.name} ` : ''}rolou ${rolled.detail}`,
            };
            if (secret) markSecret(result);
            this.emit({ type: 'roll', result });
            return result;
        });
    }

    // ---------- condições ----------

    /** Acha o alvo de uma condição: "todos os testes", ou uma perícia, atributo ou estatística. */
    conditionTarget(reference) {
        const raw = String(reference ?? '').normalize('NFC').trim();
        if (!raw) return null;
        if (ALL_CHECKS.has(normalizeName(raw))) return 'checks';
        const definition = this.definition;
        const found = findByName(definition.skills, raw) ?? findByName(definition.attributes, raw) ?? findByName(definition.stats, raw);
        if (!found) {
            const names = [...definition.skills, ...definition.attributes, ...definition.stats].map(item => item.name).join(', ');
            throw new Error(`Unknown condition target "${raw}". Use "checks" (all checks) or a skill, attribute or stat: ${names}.`);
        }
        return found.id;
    }

    /** Adiciona/atualiza, remove ou limpa condições (Envenenado, Atordoado, Abençoado...). */
    condition(reference, { action = 'add', name, description, target, value, rounds, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const list = item.sheet.conditions ?? [];
            const act = ['add', 'remove', 'clear'].includes(action) ? action : 'add';
            if (act === 'clear') {
                await this.captureSheet(runId, item, scope);
                item.sheet.conditions = [];
                await this.persist(item, scope);
                return { sheet: item.sheet.name, removed: list.map(c => c.name), conditions: [] };
            }
            const clean = String(name ?? '').normalize('NFC').trim();
            if (!clean) throw new Error('"name" is required (e.g. "Envenenado").');
            const existing = findByName(list, clean);
            if (act === 'remove') {
                if (!existing) {
                    throw new Error(`${item.sheet.name} has no condition "${clean}". Conditions: ${list.map(c => c.name).join(', ') || 'none'}.`);
                }
                await this.captureSheet(runId, item, scope);
                item.sheet.conditions = list.filter(c => c !== existing);
            } else {
                if (!existing && list.length >= MAX_CONDITIONS) throw new Error(`Too many conditions (max ${MAX_CONDITIONS}).`);
                const targetId = target === undefined || target === null || target === '' ? existing?.target ?? null : this.conditionTarget(target);
                const amount = value === undefined || value === null || value === '' ? existing?.value ?? 0 : toInt(value, 'value', BONUS_RANGE);
                if (amount && !targetId) throw new Error('A condition with a "value" needs a "target" ("checks" or a skill/attribute/stat).');
                const entry = normalizeCondition({
                    id: existing?.id,
                    name: clean,
                    description: description ?? existing?.description ?? '',
                    target: targetId,
                    value: amount,
                    rounds: rounds === undefined ? existing?.rounds ?? null : rounds === null || rounds === '' ? null : toInt(rounds, 'rounds', { min: 0, max: 1000 }),
                });
                await this.captureSheet(runId, item, scope);
                item.sheet.conditions = existing ? list.map(c => (c === existing ? entry : c)) : [...list, entry];
            }
            await this.persist(item, scope);
            const view = this.view(item);
            return {
                sheet: view.name,
                [act === 'remove' ? 'removed' : existing ? 'updated' : 'added']: act === 'remove' ? existing.name : clean,
                conditions: view.conditions.map(conditionToolView),
            };
        });
    }

    /**
     * Passa uma rodada para estas fichas: condições com duração perdem 1 rodada e as que chegam a 0 acabam.
     * Devolve as condições que acabaram.
     */
    tickConditions(sheetIds, { runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const expired = [];
            for (const id of new Set(sheetIds)) {
                let item;
                try { item = await this.resolve(id, scope); } catch { continue; }
                const list = item.sheet.conditions ?? [];
                if (!list.some(c => c.rounds)) continue;
                await this.captureSheet(runId, item, scope);
                const next = [];
                for (const condition of list) {
                    if (!condition.rounds) next.push(condition);
                    else if (condition.rounds > 1) next.push({ ...condition, rounds: condition.rounds - 1 });
                    else expired.push({ sheet: item.sheet.name, condition: condition.name });
                }
                item.sheet.conditions = next;
                await this.persist(item, scope);
            }
            this.emit({ type: 'sheet' });
            return expired;
        });
    }

    // ---------- itens ----------

    /** Monta/valida um item a partir do que veio da IA ou da interface. */
    buildItem(base, input) {
        const entry = normalizeItem(base ?? {});
        if (input.name !== undefined && input.name !== null) {
            const name = String(input.name).normalize('NFC').trim();
            if (!name) throw new Error('Item name cannot be empty.');
            entry.name = name.slice(0, MAX_NAME);
        }
        if (input.description !== undefined && input.description !== null) {
            entry.description = String(input.description).normalize('NFC').slice(0, MAX_DESCRIPTION);
        }
        if (input.quantity !== undefined && input.quantity !== null && input.quantity !== '') {
            entry.quantity = toInt(input.quantity, 'quantity', { min: 0, max: 1_000_000 });
        }
        if (input.slot !== undefined) {
            const wanted = input.slot === null ? '' : normalizeName(input.slot);
            entry.natural = ['natural', 'corpo a corpo natural', 'body'].includes(wanted) && !this.findItem(KINDS.slots, input.slot);
            if (entry.natural || !wanted || ['mochila', 'backpack', 'bag', 'inventario', 'inventory', 'none', 'nenhum', 'bolsa'].includes(wanted)) {
                entry.slot = null;
            } else {
                entry.slot = this.requireItem(KINDS.slots, input.slot).id;
            }
        }
        const textField = (key, max = MAX_ITEM_TEXT) => {
            if (input[key] !== undefined && input[key] !== null) entry[key] = String(input[key]).normalize('NFC').trim().slice(0, max);
        };
        if (input.kind !== undefined && input.kind !== null && input.kind !== '') {
            const wanted = normalizeName(input.kind);
            const kinds = { arma: 'weapon', weapon: 'weapon', armadura: 'armor', armor: 'armor', escudo: 'armor', shield: 'armor', consumivel: 'consumable', consumable: 'consumable', pocao: 'consumable', potion: 'consumable', ferramenta: 'tool', tool: 'tool', outro: 'other', other: 'other', misc: 'other' };
            const kind = kinds[wanted] ?? Object.keys(ITEM_KINDS).find(key => normalizeName(ITEM_KINDS[key]) === wanted);
            if (!kind) throw new Error(`Unknown item type "${input.kind}". Use: weapon, armor, consumable, tool, other.`);
            entry.kind = kind;
        }
        textField('damage');
        textField('damageType', 40);
        textField('range', 40);
        textField('effect', MAX_EFFECT);
        if (input.crit !== undefined && input.crit !== null) entry.crit = formatCrit(parseCrit(input.crit));
        if (input.damage && input.kind === undefined && entry.kind === 'other') entry.kind = 'weapon';
        if (input.effect && input.kind === undefined && entry.kind === 'other') entry.kind = 'consumable';
        if (entry.damage && !/^[\s\dd+\-a-zÀ-ÿ]+$/i.test(entry.damage)) throw new Error(`Invalid damage "${entry.damage}". Use dice like "1d8+FOR" or "3d6".`);
        if (input.attack !== undefined) {
            if (input.attack === null || input.attack === '' || ['none', 'nenhum'].includes(normalizeName(input.attack))) entry.attack = null;
            else {
                const found = findByName(this.definition.skills, input.attack)
                    ?? findByName(this.definition.attributes, input.attack)
                    ?? findByName(this.definition.stats, input.attack);
                if (!found) {
                    const names = [...this.definition.skills, ...this.definition.attributes].map(item => item.name).join(', ');
                    throw new Error(`Unknown attack check "${input.attack}" for the weapon. Use a skill or attribute: ${names}.`);
                }
                entry.attack = found.id;
            }
        }
        if (input.effectResource !== undefined) {
            entry.effectResource = input.effectResource ? this.requireItem(KINDS.resources, input.effectResource).id : null;
        }
        if (input.effectMode !== undefined && input.effectMode !== null && input.effectMode !== '') {
            const mode = normalizeName(input.effectMode);
            entry.effectMode = ['damage', 'dano', 'harm'].includes(mode) ? 'damage' : ['none', 'nenhum', 'text', 'texto'].includes(mode) ? 'none' : 'heal';
        }
        if (input.value !== undefined && input.value !== null && input.value !== '') {
            entry.value = toInt(input.value, 'value', { min: 0, max: MONEY_MAX });
        }
        if (input.bonusTarget !== undefined || input.bonusValue !== undefined) {
            const value = input.bonusValue === undefined || input.bonusValue === null || input.bonusValue === ''
                ? (entry.bonus?.value ?? 0)
                : toInt(input.bonusValue, 'bonus_value', BONUS_RANGE);
            const targetRef = input.bonusTarget === undefined ? entry.bonus?.target : input.bonusTarget;
            if (!value || !targetRef) {
                entry.bonus = null;
            } else {
                const target = findByName(this.definition.stats, targetRef) ?? findByName(this.definition.skills, targetRef);
                if (!target) {
                    const names = [...this.definition.stats, ...this.definition.skills].map(item => item.name).join(', ');
                    throw new Error(`Item bonuses can target a stat or skill: ${names}. Unknown: "${targetRef}".`);
                }
                entry.bonus = { target: target.id, value };
            }
        }
        return entry;
    }

    /**
     * Passa itens de uma ficha para outra (entregar, vender, saquear). Com `item` "all", passa tudo;
     * `money: true` leva também o dinheiro.
     */
    transferItems(from, to, { item: itemRef, quantity, money = false, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const giver = await this.resolve(from, scope);
            const receiver = await this.resolve(to, scope);
            if (giver.sheet.id === receiver.sheet.id) throw new Error('"to" must be another sheet.');
            const all = ['all', 'todos', 'tudo', 'everything'].includes(normalizeName(itemRef));
            const chosen = all
                ? giver.sheet.items.filter(entry => !entry.natural)
                : itemRef ? [findByName(giver.sheet.items, itemRef)] : [];
            if (itemRef && !all && !chosen[0]) {
                throw new Error(`Item "${itemRef}" not found on ${giver.sheet.name}. Items: ${giver.sheet.items.map(entry => entry.name).join(', ') || 'none'}.`);
            }
            const amount = money ? giver.sheet.money ?? 0 : 0;
            if (!chosen.length && !amount) throw new Error(`${giver.sheet.name} has nothing to hand over.`);
            const moved = [];
            let theirs = [...receiver.sheet.items];
            let mine = [...giver.sheet.items];
            for (const entry of chosen) {
                const count = quantity === undefined || quantity === null || quantity === '' || all
                    ? entry.quantity
                    : toInt(quantity, 'quantity', { min: 1, max: 1_000_000 });
                if (count > entry.quantity) throw new Error(`${giver.sheet.name} has only ${entry.quantity} × ${entry.name}.`);
                // Chega na mochila de quem recebe.
                const copy = normalizeItem({ ...entry, id: generateId('i'), slot: null, natural: false, quantity: count });
                const stack = theirs.find(existing => canStack(existing, copy));
                if (stack) theirs = theirs.map(existing => (existing === stack ? mergeStack(stack, copy) : existing));
                else theirs.push(copy);
                mine = count >= entry.quantity
                    ? mine.filter(other => other.id !== entry.id)
                    : mine.map(other => (other.id === entry.id ? { ...other, quantity: other.quantity - count } : other));
                moved.push(`${count > 1 ? `${count} × ` : ''}${entry.name}`);
            }
            if (theirs.length > MAX_ITEMS) throw new Error(`A sheet can have at most ${MAX_ITEMS} items.`);
            await this.captureSheet(runId, giver, scope);
            await this.captureSheet(runId, receiver, scope);
            giver.sheet.items = mine;
            receiver.sheet.items = theirs;
            if (amount) {
                giver.sheet.money = 0;
                receiver.sheet.money = Math.min(MONEY_MAX, (receiver.sheet.money ?? 0) + amount);
                moved.push(`${amount} ${this.definition.currency}`);
            }
            await this.persist(giver, scope);
            await this.persist(receiver, scope);
            return {
                read_this: `${giver.sheet.name} → ${receiver.sheet.name}: ${moved.join(', ')}. Already applied (items arrive in the backpack).`,
                action: 'transferred', sheet: giver.sheet.name, to: receiver.sheet.name, moved,
                summary: `${giver.sheet.name} → ${receiver.sheet.name}: ${moved.join(', ')}`,
            };
        });
    }

    /**
     * Cria, edita ou remove um item de uma ficha. `slot` equipa numa parte do corpo (ou "mochila");
     * `quantityDelta` soma/subtrai (chegando a 0, o item some).
     * @param {'add'|'update'|'remove'} action
     */
    editItem(reference, { action = 'add', item: itemRef, quantityDelta, runId, ...input } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const sheetItem = await this.resolve(reference, scope);
            const items = sheetItem.sheet.items ?? [];
            const op = ['add', 'update', 'remove'].includes(action) ? action : 'add';
            const finish = async nextItems => {
                await this.captureSheet(runId, sheetItem, scope);
                sheetItem.sheet.items = nextItems;
                await this.persist(sheetItem, scope);
            };
            const describeEntry = id => {
                const viewItem = this.view(sheetItem).items.find(entry => entry.id === id);
                return viewItem ? { ...itemToolView(viewItem), location: viewItem.slotName ?? 'backpack' } : null;
            };

            if (op === 'add') {
                if (!input.name) throw new Error('"name" is required to add an item.');
                // Mesmo nome, mesmo lugar e nada em conflito: soma a quantidade (ex.: poções). O que o item
                // de antes não tinha (descrição, dano, valor...) é completado.
                const entry = this.buildItem(null, { quantity: 1, ...input });
                const stack = items.find(existing => canStack(existing, entry));
                if (stack) {
                    const merged = mergeStack(stack, entry);
                    await finish(items.map(existing => (existing.id === stack.id ? merged : existing)));
                    return { sheet: sheetItem.sheet.name, action: 'stacked', item: describeEntry(stack.id) };
                }
                if (items.length >= MAX_ITEMS) throw new Error(`A sheet can have at most ${MAX_ITEMS} items.`);
                await finish([...items, entry]);
                return { sheet: sheetItem.sheet.name, action: 'added', item: describeEntry(entry.id) };
            }

            const current = findByName(items, itemRef ?? input.name);
            if (!current) {
                throw new Error(`Item "${itemRef ?? input.name}" not found on ${sheetItem.sheet.name}. Items: ${items.map(entry => entry.name).join(', ') || 'none'}.`);
            }
            if (op === 'remove') {
                await finish(items.filter(entry => entry.id !== current.id));
                return { sheet: sheetItem.sheet.name, action: 'removed', item: current.name };
            }
            const updated = this.buildItem(current, input);
            if (quantityDelta !== undefined && quantityDelta !== null && quantityDelta !== '') {
                updated.quantity = Math.max(0, updated.quantity + toInt(quantityDelta, 'quantity_delta', { min: -1_000_000, max: 1_000_000 }));
            }
            if (updated.quantity === 0) {
                await finish(items.filter(entry => entry.id !== current.id));
                return { sheet: sheetItem.sheet.name, action: 'used_up', item: current.name };
            }
            await finish(items.map(entry => (entry.id === current.id ? updated : entry)));
            return { sheet: sheetItem.sheet.name, action: 'updated', item: describeEntry(updated.id) };
        });
    }

    // ---------- usar item (atacar com arma, usar consumível) ----------

    /**
     * Acha a ficha do alvo antes de rolar ou gastar. Com uma CD fixa, o alvo pode não ter ficha: aí nada
     * é aplicado, e a nota avisa. Quem mira em si mesmo recebe a mesma ficha já aberta (`owner`).
     */
    async findTarget(target, { owner, dc, scope }) {
        if (!target) return { recipient: null, name: null };
        try {
            const found = await this.resolve(target, scope);
            const recipient = found.sheet.id === owner.sheet.id ? owner : found;
            return { recipient, name: recipient.sheet.name };
        } catch (error) {
            if (dc === undefined || dc === null || dc === '') throw error;
            return { recipient: null, name: String(target), note: `"${target}" has no sheet here, so nothing was applied to it.` };
        }
    }

    /** Dano ajustado pela diferença de poder, se o usuário ligou. Devolve { total, text }. */
    damageByPower(view, recipient, total) {
        const edge = recipient ? powerEdge(this.definition.power, view.power, this.view(recipient).power) : null;
        if (!edge || edge.damage === 1 || total <= 0) return { total, text: '' };
        return { total: Math.max(1, Math.round(total * edge.damage)), text: `${edge.label}: ×${Math.round(edge.damage * 100) / 100}` };
    }

    /**
     * Arma: rola o ataque (perícia da arma) contra a Defesa do alvo ou uma CD; se acertar, rola o dano
     * (crítico dobra os dados) e tira da Vida do alvo (apply "damage", o padrão com alvo).
     * Consumível/item com efeito: rola o efeito, aplica em quem usa (ou no alvo) e gasta 1.
     */
    useItem(reference, { item: itemRef, target, dc, mode = 'normal', bonus = 0, apply, resource: applyResource, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const owner = await this.resolve(reference, scope);
            const view = this.view(owner);
            const entry = findByName(view.items, itemRef);
            if (!entry) {
                throw new Error(`Item "${itemRef ?? ''}" not found on ${view.name}. Items: ${view.items.map(i => i.name).join(', ') || 'none'}.`);
            }
            // O alvo é resolvido antes de rolar ou gastar qualquer coisa.
            const { recipient, name: targetName, note } = await this.findTarget(target, { owner, dc, scope });
            const story = [];
            const summary = [];
            const result = { sheet: view.name, item: entry.name };
            if (note) result.note = note;

            if (entry.kind === 'weapon') {
                if (!entry.damage && !entry.attack) throw new Error(`"${entry.name}" has no attack or damage. Set them with sheet_item (attack, damage).`);
                if (!entry.slot && !entry.natural) result.note = `${entry.name} is in the backpack (not equipped). If that matters, equip it first with sheet_item.`;
                const crit = parseCrit(entry.crit);
                let check = null;
                if (entry.attack) {
                    check = await this.performCheck(view, { check: entry.attack, dc, against: recipient?.sheet.id, mode, bonus, critFrom: crit.from, scope });
                    result.attack = check;
                }
                const hit = !check || check.success !== false;
                // Sem alvo (rolagem do painel) não há acerto certo, mas a ameaça de crítico já dobra os dados.
                const critical = check?.outcome === 'CRITICAL SUCCESS' || (check?.outcome === 'NO DC' && check.critical_threat === true);
                let damage = null;
                if (hit && entry.damage) {
                    damage = rollExpression(entry.damage, view, sides => this.die(sides), { critical, multiplier: crit.multiplier });
                    if (!damage) throw new Error(`The damage "${entry.damage}" of ${entry.name} is invalid. Fix it with sheet_item.`);
                    const adjusted = this.damageByPower(view, recipient, damage.total);
                    if (adjusted.text) damage = { ...damage, total: adjusted.total, detail: `${damage.detail} → ${adjusted.total} (${adjusted.text})`, power: adjusted.text };
                    result.damage = { expression: entry.damage, total: damage.total, detail: damage.detail, type: entry.damageType || undefined, critical: critical || undefined };
                }
                story.push(`${view.name} attacks${targetName ? ` ${targetName}` : ''} with ${entry.name}`);
                summary.push(`${entry.name} (${view.name}${targetName ? ` → ${targetName}` : ''})`);
                if (check) {
                    const versus = check.against ? `${check.against.stat} ${check.dc}` : check.dc !== undefined ? `DC ${check.dc}` : 'no DC';
                    story.push(`${hit ? 'HIT' : 'MISS'}: ${check.outcome} (total ${check.total} vs ${versus})`);
                    summary.push(check.summary.replace(`${check.check} de ${view.name}: `, `${check.check}: `));
                }
                if (damage) {
                    story.push(`damage ${entry.damage}${critical ? ` (critical: dice ×${crit.multiplier})` : ''}${damage.power ? ` (${damage.power})` : ''} = ${damage.total}${entry.damageType ? ` ${entry.damageType}` : ''}`);
                    summary.push(`dano ${damage.detail}${critical ? ' (crítico)' : ''}`);
                }
                const applyMode = apply ?? (recipient ? 'damage' : 'none');
                if (damage && recipient && applyMode === 'damage') {
                    const resourceDefinition = applyResource ? this.requireItem(KINDS.resources, applyResource) : this.definition.resources[0];
                    if (resourceDefinition) {
                        await this.captureSheet(runId, recipient, scope);
                        const value = recipient.sheet.resources[resourceDefinition.id] ?? { current: resourceDefinition.defaultMax, max: resourceDefinition.defaultMax };
                        const after = Math.max(0, value.current - damage.total);
                        recipient.sheet.resources[resourceDefinition.id] = { ...value, current: after };
                        await this.persist(recipient, scope);
                        result.applied = { type: 'damage', sheet: recipient.sheet.name, resource: resourceDefinition.name, before: value.current, after, max: value.max };
                        story.push(`applied: ${resourceDefinition.name} of ${recipient.sheet.name} ${value.current} → ${after}/${value.max}${after === 0 ? ' (reached 0!)' : ''}`);
                        summary.push(`${resourceDefinition.name} de ${recipient.sheet.name} ${value.current} → ${after}`);
                    }
                } else if (check && !hit) {
                    story.push('no damage');
                }
                result.hit = hit;
            } else {
                if (!entry.effect) throw new Error(`"${entry.name}" has no effect to use. Give it one with sheet_item (effect), or just narrate it.`);
                const rolled = isRollable(entry.effect) ? rollExpression(entry.effect, view, sides => this.die(sides)) : null;
                story.push(`${view.name} uses ${entry.name}${targetName ? ` on ${targetName}` : ''}`);
                summary.push(`${entry.name} (${view.name}${targetName ? ` → ${targetName}` : ''})`);
                if (rolled && entry.effectMode !== 'none' && (recipient || !target)) {
                    const receiver = recipient ?? owner;
                    const resourceDefinition = entry.effectResource
                        ? this.definition.resources.find(r => r.id === entry.effectResource)
                        : this.definition.resources[0];
                    if (resourceDefinition) {
                        if (receiver.sheet.id !== owner.sheet.id) await this.captureSheet(runId, receiver, scope);
                        await this.captureSheet(runId, owner, scope);
                        const value = receiver.sheet.resources[resourceDefinition.id] ?? { current: resourceDefinition.defaultMax, max: resourceDefinition.defaultMax };
                        const after = entry.effectMode === 'damage'
                            ? Math.max(0, value.current - rolled.total)
                            : Math.min(value.max, value.current + rolled.total);
                        receiver.sheet.resources[resourceDefinition.id] = { ...value, current: after };
                        if (receiver.sheet.id !== owner.sheet.id) await this.persist(receiver, scope);
                        result.effect = { expression: entry.effect, total: rolled.total, detail: rolled.detail };
                        result.applied = { type: entry.effectMode, sheet: receiver.sheet.name, resource: resourceDefinition.name, before: value.current, after, max: value.max };
                        story.push(`${entry.effect} rolled ${rolled.total}: ${resourceDefinition.name} of ${receiver.sheet.name} ${value.current} → ${after}/${value.max}`);
                        summary.push(`${rolled.detail}; ${resourceDefinition.name} de ${receiver.sheet.name} ${value.current} → ${after}`);
                    }
                } else {
                    result.effect = { text: entry.effect, total: rolled?.total };
                    story.push(`effect: ${entry.effect}${rolled ? ` (rolled ${rolled.total})` : ''}`);
                }
                // Consumível gasta 1.
                if (entry.kind === 'consumable') {
                    await this.captureSheet(runId, owner, scope);
                    const items = owner.sheet.items ?? [];
                    const left = Math.max(0, entry.quantity - 1);
                    owner.sheet.items = left ? items.map(i => (i.id === entry.id ? { ...i, quantity: left } : i)) : items.filter(i => i.id !== entry.id);
                    result.remaining = left;
                    story.push(left ? `${left} ${entry.name} left` : `that was the last ${entry.name}`);
                }
                await this.persist(owner, scope);
            }
            result.read_this = `${story.join('; ')}. Sheets are already updated: narrate exactly this and do not apply it again.`;
            result.summary = summary.join('; ');
            this.emit({ type: 'roll', result });
            return result;
        });
    }

    // ---------- habilidades ----------

    /** Monta/valida os dados de uma habilidade a partir do que veio da IA ou da interface. */
    buildAbility(base, input) {
        const ability = normalizeAbility(base ?? {});
        if (input.name !== undefined && input.name !== null) {
            const name = String(input.name).normalize('NFC').trim();
            if (!name) throw new Error('Ability name cannot be empty.');
            ability.name = name.slice(0, MAX_NAME);
        }
        if (input.description !== undefined && input.description !== null) {
            ability.description = String(input.description).normalize('NFC').slice(0, MAX_DESCRIPTION);
        }
        if (input.effect !== undefined && input.effect !== null) {
            ability.effect = String(input.effect).normalize('NFC').slice(0, MAX_EFFECT);
        }
        if (input.effectMode !== undefined && input.effectMode !== null && input.effectMode !== '') {
            const mode = normalizeName(input.effectMode);
            ability.effectMode = ['damage', 'dano', 'harm'].includes(mode) ? 'damage' : ['heal', 'cura', 'healing', 'recupera'].includes(mode) ? 'heal' : 'none';
        }
        if (input.check !== undefined) {
            if (input.check === null || input.check === '' || normalizeName(input.check) === 'none' || normalizeName(input.check) === 'nenhum') {
                ability.check = null;
            } else {
                const found = findByName(this.definition.skills, input.check)
                    ?? findByName(this.definition.attributes, input.check)
                    ?? findByName(this.definition.stats, input.check);
                if (!found) {
                    const names = [...this.definition.skills, ...this.definition.attributes].map(item => item.name).join(', ');
                    throw new Error(`Unknown check "${input.check}". Use a skill or attribute: ${names}.`);
                }
                ability.check = found.id;
            }
        }
        if (input.cost !== undefined || input.costResource !== undefined) {
            const amount = input.cost === undefined || input.cost === null || input.cost === ''
                ? (ability.cost?.amount ?? 0)
                : toInt(input.cost, 'cost', { min: 0, max: RESOURCE_RANGE.max });
            if (!amount) {
                ability.cost = null;
            } else {
                const resourceRef = input.costResource ?? ability.cost?.resource ?? this.definition.resources.find(r => r.id === 'mana')?.id ?? this.definition.resources[0]?.id;
                const resource = this.requireItem(KINDS.resources, resourceRef);
                ability.cost = { amount, resource: resource.id };
            }
        }
        for (const change of toChangeList(input.fields)) {
            const field = this.requireItem(KINDS.abilityFields, change.name ?? change.id);
            const value = change.value ?? '';
            ability.fields[field.id] = String(value).normalize('NFC').slice(0, MAX_FIELD_VALUE);
        }
        return ability;
    }

    /**
     * Cria, edita ou remove uma habilidade de uma ficha.
     * @param {'add'|'update'|'remove'} action
     */
    editAbility(reference, { action = 'add', ability: abilityRef, runId, ...input } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const abilities = item.sheet.abilities ?? [];
            const op = ['add', 'update', 'remove'].includes(action) ? action : 'add';

            if (op === 'add') {
                if (!input.name) throw new Error('"name" is required to add an ability.');
                if (abilities.length >= MAX_ABILITIES) throw new Error(`A sheet can have at most ${MAX_ABILITIES} abilities.`);
                const clash = abilities.find(a => normalizeName(a.name) === normalizeName(input.name));
                if (clash) throw new Error(`${item.sheet.name} already has "${clash.name}". Use action "update" to change it.`);
                const ability = this.buildAbility(null, input);
                await this.captureSheet(runId, item, scope);
                item.sheet.abilities = [...abilities, ability];
                await this.persist(item, scope);
                return { sheet: item.sheet.name, action: 'added', ability: abilityToolView(this.view(item).abilities.find(a => a.id === ability.id)) };
            }

            const current = findByName(abilities, abilityRef ?? input.name);
            if (!current) {
                throw new Error(`Ability "${abilityRef ?? input.name}" not found on ${item.sheet.name}. Abilities: ${abilities.map(a => a.name).join(', ') || 'none'}.`);
            }
            await this.captureSheet(runId, item, scope);
            if (op === 'remove') {
                item.sheet.abilities = abilities.filter(a => a.id !== current.id);
                await this.persist(item, scope);
                return { sheet: item.sheet.name, action: 'removed', ability: current.name };
            }
            const updated = this.buildAbility(current, input);
            item.sheet.abilities = abilities.map(a => (a.id === current.id ? updated : a));
            await this.persist(item, scope);
            return { sheet: item.sheet.name, action: 'updated', ability: abilityToolView(this.view(item).abilities.find(a => a.id === updated.id)) };
        });
    }

    /**
     * Usa uma habilidade: gasta o custo, rola o teste (contra uma CD ou a Defesa do alvo) e o efeito.
     * Sem `apply`, vale o modo da própria habilidade (effectMode). Com 'damage', o efeito rolado sai de um recurso do alvo (Vida, por padrão) se acertar;
     * com 'heal', soma no alvo (ou no próprio personagem, sem alvo).
     */
    useAbility(reference, { ability: abilityRef, target, dc, mode = 'normal', bonus = 0, apply, resource: applyResource, runId } = {}) {
        return this.run(async () => {
            const scope = this.scope();
            const item = await this.resolve(reference, scope);
            const view = this.view(item);
            const ability = findByName(view.abilities, abilityRef);
            if (!ability) {
                throw new Error(`Ability "${abilityRef}" not found on ${view.name}. Abilities: ${view.abilities.map(a => a.name).join(', ') || 'none'}.`);
            }
            // Alvo e recurso são conferidos antes de gastar o custo.
            const { recipient: targetSheet, name: targetName, note } = await this.findTarget(target, { owner: item, dc, scope });
            const applyMode = ['damage', 'heal', 'none'].includes(apply) ? apply : ability.effectMode;
            const resourceDefinition = applyResource ? this.requireItem(KINDS.resources, applyResource) : this.definition.resources[0];
            const recipient = targetSheet ?? (applyMode === 'heal' && !target ? item : null);
            const result = { sheet: view.name, ability: ability.name };
            if (note) result.note = note;
            const summary = [`${ability.name} (${view.name}${targetName ? ` → ${targetName}` : ''})`];

            // 1) Custo.
            if (ability.cost) {
                const resource = item.sheet.resources[ability.cost.resourceId] ?? view.resources.find(r => r.id === ability.cost.resourceId);
                const available = resource?.current ?? 0;
                if (available < ability.cost.amount) {
                    throw new Error(`Not enough ${ability.cost.resource}: ${view.name} has ${available}, "${ability.name}" costs ${ability.cost.amount}.`);
                }
            }
            // 2) Teste (antes de gastar, para não gastar se o alvo não existir).
            let check = null;
            if (ability.check) {
                check = await this.performCheck(view, { check: ability.check, dc, against: targetSheet?.sheet.id, mode, bonus, scope });
                result.check = check;
            }
            // 3) Efeito.
            const hit = !check || check.success !== false;
            const effectRoll = ability.effect ? rollExpression(ability.effect, view, sides => this.die(sides)) : null;
            if (effectRoll) result.effect = { expression: ability.effect, total: effectRoll.total, detail: effectRoll.detail };
            else if (ability.effect) result.effect = { text: ability.effect };

            await this.captureSheet(runId, item, scope);
            if (ability.cost) {
                const definition = this.definition.resources.find(r => r.id === ability.cost.resourceId);
                const value = item.sheet.resources[ability.cost.resourceId] ?? { current: definition?.defaultMax ?? 0, max: definition?.defaultMax ?? 0 };
                const before = value.current;
                item.sheet.resources[ability.cost.resourceId] = { ...value, current: Math.max(0, before - ability.cost.amount) };
                result.cost = { resource: ability.cost.resource, before, after: before - ability.cost.amount };
                summary.push(`-${ability.cost.amount} ${ability.cost.resource}`);
            }
            await this.persist(item, scope);
            if (check) summary.push(check.summary.replace(`${check.check} de ${view.name}: `, `${check.check}: `));
            if (result.effect?.detail) summary.push(`efeito ${result.effect.detail}`);

            // 4) Efeito aplicado: dano no alvo, ou cura no alvo (sem alvo, cura o próprio personagem).
            if (applyMode !== 'none' && recipient && effectRoll && hit) {
                if (resourceDefinition) {
                    await this.captureSheet(runId, recipient, scope);
                    const value = recipient.sheet.resources[resourceDefinition.id] ?? { current: resourceDefinition.defaultMax, max: resourceDefinition.defaultMax };
                    const before = value.current;
                    const adjusted = applyMode === 'damage' ? this.damageByPower(view, recipient, effectRoll.total) : { total: effectRoll.total, text: '' };
                    if (adjusted.text) {
                        result.effect.total = adjusted.total;
                        result.effect.power = adjusted.text;
                        summary.push(`${adjusted.text} → ${adjusted.total}`);
                    }
                    const after = applyMode === 'damage'
                        ? Math.max(0, before - adjusted.total)
                        : Math.min(value.max, before + effectRoll.total);
                    recipient.sheet.resources[resourceDefinition.id] = { ...value, current: after };
                    await this.persist(recipient, scope);
                    result.applied = { type: applyMode, sheet: recipient.sheet.name, resource: resourceDefinition.name, before, after, max: value.max };
                    summary.push(`${resourceDefinition.name} de ${recipient.sheet.name} ${before} → ${after}`);
                    if (after === 0) result.applied.note = `${resourceDefinition.name} reached 0.`;
                }
            } else if (applyMode !== 'none' && check && !hit) {
                result.applied = { note: 'Missed: nothing applied.' };
            }
            result.hit = hit;
            result.summary = summary.join('; ');
            const story = [`${ability.name} used by ${view.name}${targetName ? ` on ${targetName}` : ''}`];
            if (result.cost) story.push(`paid ${ability.cost.amount} ${ability.cost.resource} (${result.cost.before} → ${Math.max(0, result.cost.after)})`);
            if (check) story.push(`${hit ? 'HIT' : 'MISS'}: ${check.outcome} (total ${check.total} vs ${check.against ? `${check.against.stat} ${check.dc}` : `DC ${check.dc ?? '-'}`})`);
            if (result.effect?.total !== undefined) story.push(`effect ${result.effect.expression} rolled ${effectRoll.total}${result.effect.power ? ` (${result.effect.power}) = ${result.effect.total}` : ''}`);
            else if (result.effect?.text) story.push(`effect: ${result.effect.text}`);
            if (result.applied?.type) {
                story.push(`${result.applied.type === 'damage' ? 'damage' : 'healing'} applied: ${result.applied.resource} of ${result.applied.sheet} ${result.applied.before} → ${result.applied.after}/${result.applied.max}${result.applied.after === 0 ? ' (reached 0!)' : ''}`);
            } else if (check && !hit) {
                story.push('nothing applied');
            }
            result.read_this = `${story.join('; ')}. The sheets are already updated: narrate exactly this and do not apply it again.`;
            this.emit({ type: 'roll', result });
            return result;
        });
    }
}
