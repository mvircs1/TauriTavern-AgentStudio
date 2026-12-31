// Definição das regras (o "sistema"): o padrão, a validação e os nomes. Sem estado: quem guarda é a
// biblioteca de sistemas (system-library.js).

import { DEFAULT_DICE, normalizeDice, withPreset } from './dice.js';
import { normalizePower } from './power.js';
import { splitList } from './traits.js';

export const KINDS = Object.freeze({
    attributes: 'attributes',
    skills: 'skills',
    resources: 'resources',
    stats: 'stats',
    abilityFields: 'abilityFields',
    trainingLevels: 'trainingLevels',
    slots: 'slots',
    traits: 'traits',
});

/** Listas que aparecem juntas como alvo de testes, bônus e condições: os ids delas não podem se repetir. */
const CHECK_KINDS = ['attributes', 'skills', 'stats'];
const LIMITS = { name: 60, description: 600, perList: 80 };

export const DEFAULT_SYSTEM = Object.freeze({
    version: 1,
    defaultScore: 10,
    currency: 'Moedas',
    attributes: [
        { id: 'forca', name: 'Força', description: 'Poder físico: levantar, empurrar, golpear, quebrar.' },
        { id: 'destreza', name: 'Destreza', description: 'Agilidade, reflexos, precisão e equilíbrio.' },
        { id: 'constituicao', name: 'Constituição', description: 'Resistência física, saúde e fôlego.' },
        { id: 'inteligencia', name: 'Inteligência', description: 'Raciocínio, memória, conhecimento e atenção aos detalhes.' },
        { id: 'carisma', name: 'Carisma', description: 'Presença, persuasão, força de vontade e liderança.' },
    ],
    skills: [
        { id: 'atletismo', name: 'Atletismo', attribute: 'forca', description: 'Escalar, nadar, saltar, agarrar.' },
        { id: 'acrobacia', name: 'Acrobacia', attribute: 'destreza', description: 'Equilíbrio, piruetas, escapar de quedas.' },
        { id: 'furtividade', name: 'Furtividade', attribute: 'destreza', description: 'Mover-se sem ser visto ou ouvido.' },
        { id: 'resistencia', name: 'Resistência', attribute: 'constituicao', description: 'Aguentar dor, venenos, cansaço e clima.' },
        { id: 'investigacao', name: 'Investigação', attribute: 'inteligencia', description: 'Procurar pistas, deduzir, pesquisar.' },
        { id: 'percepcao', name: 'Percepção', attribute: 'inteligencia', description: 'Notar coisas, ouvir, perceber perigos.' },
        { id: 'persuasao', name: 'Persuasão', attribute: 'carisma', description: 'Convencer, negociar, inspirar.' },
        { id: 'intimidacao', name: 'Intimidação', attribute: 'carisma', description: 'Ameaçar, impor medo ou respeito.' },
    ],
    resources: [
        { id: 'vida', name: 'Vida', description: 'Pontos de vida. Em 0, o personagem cai (inconsciente ou pior, conforme a história).', defaultMax: 10 },
        { id: 'mana', name: 'Mana', description: 'Energia para magias e habilidades especiais.', defaultMax: 10 },
    ],
    // Estatísticas derivadas: total = base + modificador do atributo + bônus da ficha.
    stats: [
        { id: 'defesa', name: 'Defesa', description: 'Dificuldade para acertar o personagem: é a CD dos ataques contra ele. Bônus vêm de armadura, escudo, cobertura.', base: 10, attribute: 'destreza', defense: true },
        { id: 'iniciativa', name: 'Iniciativa', description: 'Ordem de ação no combate: role d20 + Iniciativa.', base: 0, attribute: 'destreza', defense: false },
        { id: 'deslocamento', name: 'Deslocamento', description: 'Metros que o personagem anda por turno.', base: 9, attribute: null, defense: false },
    ],
    // Campos extras de cada habilidade (além de custo, teste e efeito, que já existem sempre).
    abilityFields: [
        { id: 'alcance', name: 'Alcance', description: 'Até onde a habilidade chega (toque, 9 m, linha de visão...).' },
        { id: 'duracao', name: 'Duração', description: 'Quanto tempo o efeito dura (instantâneo, 1 minuto, até o fim da cena...).' },
        { id: 'recarga', name: 'Recarga', description: 'Com que frequência pode ser usada (à vontade, 1x por cena, 1x por descanso...).' },
    ],
    // Como os testes são rolados (ver dice.js). O padrão é o D&D.
    dice: { ...DEFAULT_DICE },
    // Sistema de poder (ver power.js): opcional, vem desligado.
    power: normalizePower(null),
    // Níveis de treinamento das perícias (nome e bônus editáveis).
    trainingLevels: [
        { id: 'treinado', name: 'Treinado', description: '', bonus: 2 },
        { id: 'veterano', name: 'Veterano', description: '', bonus: 4 },
        { id: 'especialista', name: 'Especialista', description: '', bonus: 6 },
    ],
    // Características que toda ficha tem (Afinidades, Clã, Vila...), com sugestões. Quem cria é o usuário.
    traits: [],
    // Partes do corpo onde itens podem ser equipados (o resto fica na mochila).
    slots: [
        { id: 'cabeca', name: 'Cabeça', description: 'Chapéus, elmos, máscaras, óculos.' },
        { id: 'torso', name: 'Torso', description: 'Armaduras, roupas, capas.' },
        { id: 'mao-principal', name: 'Mão principal', description: 'Arma ou ferramenta principal.' },
        { id: 'mao-secundaria', name: 'Mão secundária', description: 'Escudo, segunda arma, tocha, foco mágico.' },
        { id: 'pernas', name: 'Pernas', description: 'Calças, grevas.' },
        { id: 'pes', name: 'Pés', description: 'Botas, sapatos.' },
        { id: 'acessorios', name: 'Acessórios', description: 'Anéis, amuletos, cintos, brincos.' },
    ],
});
/** Normaliza para comparar nomes: minúsculas, sem acentos e sem espaços nas pontas. */
export function normalizeName(value) {
    return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
export function slugify(name) {
    return normalizeName(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
export function normalizeDefinition(stored) {
    const base = structuredClone(DEFAULT_SYSTEM);
    if (!stored || typeof stored !== 'object') return base;
    const clean = (list, extra) => (Array.isArray(list) ? list : [])
        .filter(item => item && typeof item.id === 'string' && typeof item.name === 'string')
        .map(item => ({ id: item.id, name: item.name, description: String(item.description ?? ''), ...extra(item) }));
    return {
        version: 1,
        defaultScore: Number.isFinite(stored.defaultScore) ? stored.defaultScore : 10,
        currency: typeof stored.currency === 'string' && stored.currency.trim() ? stored.currency.trim().slice(0, 30) : base.currency,
        attributes: Array.isArray(stored.attributes) ? clean(stored.attributes, () => ({})) : base.attributes,
        skills: Array.isArray(stored.skills) ? clean(stored.skills, item => ({ attribute: item.attribute ?? null })) : base.skills,
        resources: Array.isArray(stored.resources)
            ? clean(stored.resources, item => ({ defaultMax: Number.isFinite(item.defaultMax) ? item.defaultMax : 10 }))
            : base.resources,
        // Regras salvas antes da versão 0.5 não têm estatísticas nem campos de habilidade: usa o padrão.
        stats: Array.isArray(stored.stats)
            ? clean(stored.stats, item => ({
                base: Number.isFinite(item.base) ? item.base : 0,
                attribute: item.attribute ?? null,
                defense: item.defense === true,
            }))
            : base.stats,
        abilityFields: Array.isArray(stored.abilityFields) ? clean(stored.abilityFields, () => ({})) : base.abilityFields,
        // Regras salvas antes da versão 0.6 não têm método de rolagem, treinamento nem partes do corpo.
        dice: normalizeDice(stored.dice),
        power: normalizePower(stored.power),
        trainingLevels: Array.isArray(stored.trainingLevels)
            ? clean(stored.trainingLevels, item => ({ bonus: Number.isFinite(item.bonus) ? item.bonus : 0 }))
            : base.trainingLevels,
        slots: Array.isArray(stored.slots) ? clean(stored.slots, () => ({})) : base.slots,
        traits: clean(stored.traits, item => ({ options: splitList(item.options) })),
    };
}

/** Id novo para um item das regras. Atributos, perícias e estatísticas dividem o mesmo espaço de nomes. */
export function uniqueDefinitionId(definition, kind, name) {
    const lists = CHECK_KINDS.includes(kind) ? CHECK_KINDS : [kind];
    const taken = new Set(lists.flatMap(key => (definition[key] ?? []).map(item => item.id)));
    const base = slugify(name) || 'item';
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return id;
}

const clip = (value, max) => String(value ?? '').normalize('NFC').trim().slice(0, max);
const intOr = (value, fallback, min, max) => {
    const number = Math.trunc(Number(value));
    return value !== null && value !== '' && Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/**
 * Monta regras completas a partir de uma descrição simples, com atributos citados pelo nome. É o
 * formato dos modelos prontos e o que a IA devolve em "Criar com IA". Listas que não vierem usam o padrão.
 */
export function definitionFromPlan(plan) {
    const source = plan && typeof plan === 'object' ? plan : {};
    const definition = {
        version: 1,
        defaultScore: intOr(source.default_score ?? source.defaultScore, 10, 0, 99),
        currency: clip(source.currency, 30) || DEFAULT_SYSTEM.currency,
        attributes: [], skills: [], resources: [], stats: [], abilityFields: [], trainingLevels: [], slots: [], traits: [],
        dice: withPreset(source.dice),
        power: normalizePower(source.power ? { enabled: true, ...source.power } : null),
    };
    const attributeId = reference => {
        const wanted = normalizeName(reference);
        if (!wanted) return null;
        return definition.attributes.find(item => normalizeName(item.name) === wanted)?.id
            ?? definition.attributes.find(item => wanted.length >= 3 && normalizeName(item.name).startsWith(wanted))?.id
            ?? null;
    };
    const fill = (kind, items, extra = () => ({})) => {
        if (!Array.isArray(items)) {
            definition[kind] = structuredClone(DEFAULT_SYSTEM[kind]);
            return;
        }
        for (const raw of items.slice(0, LIMITS.perList)) {
            const item = typeof raw === 'string' ? { name: raw } : raw;
            const name = clip(item?.name, LIMITS.name);
            if (!name || definition[kind].some(other => normalizeName(other.name) === normalizeName(name))) continue;
            definition[kind].push({ id: uniqueDefinitionId(definition, kind, name), name, description: clip(item.description, LIMITS.description), ...extra(item) });
        }
    };
    fill('attributes', source.attributes);
    fill('skills', source.skills, item => ({ attribute: attributeId(item.attribute) }));
    fill('resources', source.resources, item => ({ defaultMax: intOr(item.default_max ?? item.defaultMax ?? item.max, 10, 0, 1_000_000) }));
    fill('stats', source.stats, item => ({ base: intOr(item.base, 0, -100, 1000), attribute: attributeId(item.attribute), defense: item.is_defense === true || item.defense === true }));
    // Só uma estatística é a Defesa.
    const defense = definition.stats.find(item => item.defense) ?? definition.stats.find(item => /defesa|defense|armadura|^ca$|^ac$/.test(normalizeName(item.name)));
    for (const stat of definition.stats) stat.defense = stat === defense;
    fill('abilityFields', source.ability_fields ?? source.abilityFields);
    fill('trainingLevels', source.training_levels ?? source.trainingLevels, item => ({ bonus: intOr(item.bonus, 0, -100, 1000) }));
    fill('slots', source.body_slots ?? source.slots);
    fill('traits', source.traits ?? source.characteristics, item => ({ options: splitList(item.options) }));
    // Perícias e estatísticas padrão podem apontar para atributos que este sistema não tem.
    const known = new Set(definition.attributes.map(item => item.id));
    for (const item of [...definition.skills, ...definition.stats]) if (item.attribute && !known.has(item.attribute)) item.attribute = null;
    return definition;
}
