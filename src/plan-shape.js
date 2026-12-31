// Arruma o formato do que a IA respondeu antes de conferir: chaves em português, uma habilidade solta em vez de
// uma lista, habilidade posta em "skills", custo escrito como "5 de Mana"... Sem isto, o que ela criou se perde.

import { findByName, ITEM_KINDS } from './system.js';
import { normalizeName } from './system-definition.js';
import { isNothing } from './traits.js';

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** "costResource", "Cost Resource" e "cost-resource" são a mesma chave. */
const keyName = key => normalizeName(String(key).replace(/([a-z])([A-Z])/g, '$1_$2')).replace(/[\s-]+/g, '_');
const aliases = table => Object.fromEntries(Object.entries(table).flatMap(([key, names]) => names.map(name => [name, key])));

const ENTRY_KEYS = aliases({
    name: ['nome', 'title', 'titulo'], new_name: ['novo_nome', 'rename', 'rename_to'], description: ['descricao', 'desc'], action: ['acao', 'operation', 'op'],
    cost: ['custo'], check: ['teste'], effect: ['efeito'], effect_mode: ['modo', 'modo_do_efeito'], fields: ['campos'],
    kind: ['tipo', 'type', 'category', 'categoria'], quantity: ['quantidade', 'qtd'], attack: ['ataque', 'attack_with'], damage: ['dano'], damage_type: ['tipo_de_dano'],
    value: ['valor'], values: ['valores'], score: ['pontuacao'], training: ['treinamento', 'treino'], max: ['maximo'], current: ['atual'], total: ['multiplicador', 'multiplier'],
    rounds: ['rodadas'],
});

const SECTIONS = aliases({
    reply: ['reply', 'resposta', 'answer', 'message', 'mensagem'], name: ['name', 'nome'], type: ['type', 'tipo'], description: ['description', 'descricao'],
    appearance: ['appearance', 'aparencia'], personality: ['personality', 'personalidade'], goal: ['goal', 'objetivo'], notes: ['notes', 'notas'], secret: ['secret', 'segredo'],
    attitude: ['attitude', 'disposicao', 'atitude'], money: ['money', 'dinheiro', 'moedas'], tags: ['tags', 'tag', 'etiquetas'],
    body: ['body', 'corpo', 'looks', 'body_parts'], traits: ['traits', 'trait', 'caracteristicas', 'caracteristica', 'characteristics'],
    attributes: ['attributes', 'attribute', 'atributos', 'atributo'], skills: ['skills', 'skill', 'pericias', 'pericia'], resources: ['resources', 'recursos', 'recurso'],
    stats: ['stats', 'stat', 'estatisticas', 'estatistica'], power: ['power', 'poder'],
    abilities: ['abilities', 'ability', 'habilidades', 'habilidade', 'tecnicas', 'tecnica', 'techniques', 'technique', 'magias', 'magia', 'spells', 'spell', 'jutsus', 'jutsu', 'golpes', 'golpe', 'poderes', 'powers', 'talentos', 'talents'],
    items: ['items', 'item', 'itens', 'equipment', 'equipamento', 'equipamentos', 'inventory', 'inventario', 'weapons', 'weapon', 'armas', 'arma', 'backpack', 'mochila'],
    conditions: ['conditions', 'condition', 'condicoes', 'condicao'], transformations: ['transformations', 'transformation', 'transformacoes', 'transformacao', 'forms', 'form', 'formas'],
});
const VALUE_KEYS = { traits: 'values', attributes: 'score', skills: 'training', resources: 'max', stats: 'bonus', abilities: 'description', items: 'description', conditions: 'description', transformations: 'total' };
const WRAPPERS = new Set(['sheet', 'ficha', 'plan', 'plano', 'changes', 'mudancas', 'character', 'personagem', 'result', 'resultado', 'data', 'response']);
const ACTIONS = { add: 'add', create: 'add', new: 'add', adicionar: 'add', criar: 'add', update: 'update', edit: 'update', change: 'update', editar: 'update', mudar: 'update', remove: 'remove', delete: 'remove', remover: 'remove', excluir: 'remove', tirar: 'remove' };
const KINDS = { arma: 'weapon', armadura: 'armor', escudo: 'armor', consumivel: 'consumable', pocao: 'consumable', ferramenta: 'tool', outro: 'other' };

/** Só uma habilidade tem isto; uma perícia ou característica, não. */
const ABILITY_KEYS = ['cost', 'cost_resource', 'effect', 'effect_mode', 'check'];
const ITEM_KEYS = ['damage', 'damage_type', 'quantity', 'slot', 'attack', 'bonus_target', 'range'];
const hasAny = (entry, keys) => keys.some(key => entry[key] !== undefined && entry[key] !== null);

/** Chaves com o nome certo. Quem já veio certo ganha de um apelido. */
function renameKeys(entry) {
    const result = {};
    for (const [key, value] of Object.entries(entry)) {
        const plain = keyName(key);
        const name = ENTRY_KEYS[plain] ?? plain;
        if (name === plain || result[name] === undefined) result[name] = value;
    }
    return result;
}

/** "Rasengan: esfera de chakra" → { name, [valueKey] }. */
function readLine(text, valueKey) {
    const match = /^\s*(?:[-•*]\s+)?([^:\n]{1,80}?)\s*:\s*([\s\S]+)$/.exec(text);
    return match ? { name: match[1], [valueKey]: match[2].trim() } : { name: text.replace(/^\s*[-•*]\s+/, '').trim() };
}

/**
 * Uma lista de entradas, venha como vier: lista, uma entrada só, { "Força": 14 }, { add: [...], remove: [...] }
 * ou texto. `valueKey` é o campo de um valor sem nome.
 */
export function toList(value, valueKey) {
    if (value === undefined || value === null || value === '') return [];
    if (typeof value === 'string') return isNothing(value) ? [] : value.split('\n').filter(line => line.trim()).map(line => readLine(line, valueKey));
    if (Array.isArray(value)) {
        return value.flatMap(item => {
            if (typeof item === 'string') return item.trim() ? [readLine(item, valueKey)] : [];
            if (!isObject(item)) return [];
            const entry = renameKeys(item);
            const [only, ...others] = Object.keys(item);
            // [{ "Força": 14 }]: o nome veio como chave.
            return entry.name === undefined && only && !others.length && !(keyName(only) in { value: 1, values: 1, [valueKey]: 1 }) ? toList(item, valueKey) : [entry];
        });
    }
    if (!isObject(value)) return [];
    const keys = Object.keys(value);
    if (typeof renameKeys(value).name === 'string') return [renameKeys(value)];
    if (keys.length && keys.every(key => ACTIONS[keyName(key)])) {
        return keys.flatMap(key => toList(value[key], valueKey).map(entry => ({ ...entry, action: ACTIONS[keyName(key)] })));
    }
    return Object.entries(value).map(([name, item]) => (isObject(item) ? { name, ...renameKeys(item) } : { name, [valueKey]: item }));
}

/** Custo em qualquer forma ("5 de Mana", { Mana: 5 }), dano no lugar do efeito e campos soltos. */
export function tidyAbility(entry, definition) {
    const result = { ...entry };
    let amount = entry.cost;
    let resource = entry.cost_resource ?? entry.resource ?? entry.recurso;
    if (amount && typeof amount === 'object') {
        const first = Array.isArray(amount) ? amount[0] ?? {} : amount;
        const [key, value] = Object.entries(first)[0] ?? [];
        resource ??= first.resource ?? first.name ?? key;
        amount = first.amount ?? first.value ?? value;
    }
    if (typeof amount === 'string' && !/^\s*\d+\s*$/.test(amount)) {
        resource ??= findByName(definition.resources, amount.replace(/[\d:]+/g, ' '))?.name;
        amount = /\d+/.exec(amount)?.[0] ?? 0;
    }
    if (entry.cost !== undefined && entry.cost !== null) result.cost = Number(amount) || 0;
    if (resource) result.cost_resource = resource;
    for (const [key, mode] of [['damage', 'damage'], ['heal', 'heal'], ['healing', 'heal'], ['cura', 'heal']]) {
        if (result.effect || !result[key]) continue;
        result.effect = result[key];
        result.effect_mode ??= mode;
    }
    const loose = Object.entries(entry).filter(([key, value]) => !(key in { name: 1, description: 1 }) && typeof value !== 'object')
        .map(([key, value]) => ({ name: definition.abilityFields.find(field => keyName(field.name) === key)?.name, value })).filter(field => field.name);
    if (loose.length || result.fields) result.fields = [...loose, ...toList(result.fields, 'value')];
    return result;
}

export function tidyItem(entry) {
    const result = { ...entry, range: entry.range ?? entry.alcance };
    const kind = normalizeName(entry.kind);
    if (KINDS[kind]) result.kind = KINDS[kind];
    if (result.range === undefined) delete result.range;
    return result;
}

function sectionOfEntry(entry) {
    const named = SECTIONS[keyName(entry.section ?? entry.kind ?? '')];
    if (VALUE_KEYS[named]) return named;
    return hasAny(entry, ITEM_KEYS) || ITEM_KINDS[entry.kind] || KINDS[normalizeName(entry.kind)] ? 'items' : 'abilities';
}

/**
 * O plano com as chaves certas e cada seção em lista. Aceita também uma entrada solta ou uma lista de entradas.
 * @returns {Record<string, any>|null} null se não houver nada para ler
 */
export function shapePlan(raw, definition) {
    let source = raw;
    let reply = '';
    for (let depth = 0; depth < 3 && isObject(source); depth += 1) {
        const says = Object.entries(source).find(([key, value]) => SECTIONS[keyName(key)] === 'reply' && typeof value === 'string');
        if (says) [, reply] = says;
        const rest = Object.entries(source).filter(([key]) => key !== says?.[0]);
        if (rest.length !== 1 || !WRAPPERS.has(keyName(rest[0][0])) || typeof rest[0][1] !== 'object' || !rest[0][1]) break;
        [[, source]] = rest;
    }
    const plan = { reply };
    const add = (section, entries) => { plan[section] = [...(plan[section] ?? []), ...entries]; };
    if (Array.isArray(source)) {
        const entries = toList(source, 'description');
        if (!entries.length) return null;
        for (const entry of entries) add(sectionOfEntry(entry), [entry]);
    } else if (isObject(source)) {
        // { "name": "Rasengan", "cost": 5, ... }: é a habilidade pedida, e não o novo nome do personagem.
        const loose = renameKeys(source);
        if (typeof loose.name === 'string' && hasAny(loose, [...ABILITY_KEYS, ...ITEM_KEYS, 'action'])) {
            add(sectionOfEntry(loose), [Object.fromEntries(Object.entries(loose).filter(([key, value]) => typeof value !== 'object' || !VALUE_KEYS[SECTIONS[key]]))]);
            source = Object.fromEntries(Object.entries(source).filter(([key, value]) => typeof value === 'object' && VALUE_KEYS[SECTIONS[keyName(key)]]));
        }
        for (const [key, value] of Object.entries(source)) {
            let section = SECTIONS[keyName(key)];
            if (!section || section === 'reply' || value === undefined || value === null) continue;
            if (section === 'appearance' && typeof value === 'object') section = 'body';
            if (VALUE_KEYS[section]) add(section, toList(value, VALUE_KEYS[section]));
            else if (section === 'body') plan.body = value;
            else plan[section] = value;
        }
    } else {
        return null;
    }

    // "skills", para muita gente, são as habilidades. O que tem custo, efeito ou descrição é uma.
    for (const section of ['skills', 'traits']) {
        const list = section === 'skills' ? definition.skills : [];
        const misplaced = (plan[section] ?? []).filter(entry => hasAny(entry, section === 'skills' ? [...ABILITY_KEYS, 'description', 'damage', 'fields'] : ABILITY_KEYS)
            && !list.some(item => normalizeName(item.name) === normalizeName(entry.name)) && !(entry.training && findByName(list, entry.name)));
        if (!misplaced.length) continue;
        plan[section] = plan[section].filter(entry => !misplaced.includes(entry));
        add('abilities', misplaced);
    }
    if (plan.traits) plan.traits = plan.traits.map(entry => ({ ...entry, values: entry.values ?? entry.value ?? (entry.description ? [entry.description] : undefined) }));
    if (plan.abilities) plan.abilities = plan.abilities.map(entry => tidyAbility(entry, definition));
    if (plan.items) plan.items = plan.items.map(tidyItem);
    if (plan.conditions) plan.conditions = plan.conditions.map(entry => ({ ...entry, target: entry.target ?? entry.alvo, rounds: entry.rounds ?? entry.duracao ?? entry.duration }));
    if (plan.transformations) plan.transformations = plan.transformations.map(entry => ({ ...entry, total: entry.total ?? entry.effect }));
    return plan;
}
