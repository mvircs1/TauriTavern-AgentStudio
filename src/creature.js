// Papéis e ameaça de NPCs e criaturas. A ameaça vira números que combinam com o sistema em uso: o mesmo
// "Forte" dá atributo 14 no estilo D&D e 2 dados no estilo Ordem, e o dano acompanha a Vida padrão.

import { normalizeName } from './system-definition.js';

/** Papel do NPC na história. `hostile` decide quem conta como inimigo no combate. */
export const ROLES = Object.freeze({
    npc: { label: 'NPC', plural: 'NPCs', icon: 'fa-user', hostile: false },
    ally: { label: 'Aliado', plural: 'Aliados', icon: 'fa-handshake-angle', hostile: false },
    enemy: { label: 'Inimigo', plural: 'Inimigos', icon: 'fa-skull', hostile: true },
    monster: { label: 'Monstro', plural: 'Monstros', icon: 'fa-dragon', hostile: true },
    boss: { label: 'Chefe', plural: 'Chefes', icon: 'fa-crown', hostile: true },
});

const ROLE_ALIASES = {
    aliado: 'ally', companheiro: 'ally', companion: 'ally', friend: 'ally', amigo: 'ally', party: 'ally',
    inimigo: 'enemy', hostile: 'enemy', hostil: 'enemy', rival: 'enemy', vilao: 'enemy', villain: 'enemy', bandido: 'enemy',
    monstro: 'monster', criatura: 'monster', creature: 'monster', animal: 'monster', fera: 'monster', beast: 'monster',
    chefe: 'boss', chefao: 'boss',
    personagem: 'npc', character: 'npc', neutro: 'npc', neutral: 'npc', civil: 'npc',
};

export const THREATS = Object.freeze({
    weak: { label: 'Fraco', life: 0.5, defense: -1, modifier: 9, value: 1, pool: 1, damage: 0.18, training: -1 },
    common: { label: 'Comum', life: 1, defense: 0, modifier: 11, value: 2, pool: 1, damage: 0.28, training: -1 },
    strong: { label: 'Forte', life: 2, defense: 2, modifier: 14, value: 3, pool: 2, damage: 0.4, training: 0 },
    elite: { label: 'Elite', life: 3.5, defense: 4, modifier: 16, value: 4, pool: 3, damage: 0.55, training: 1 },
    boss: { label: 'Chefe', life: 6, defense: 6, modifier: 18, value: 5, pool: 4, damage: 0.75, training: 2 },
});

const THREAT_ALIASES = {
    fraco: 'weak', easy: 'weak', facil: 'weak', minion: 'weak', low: 'weak',
    comum: 'common', normal: 'common', medium: 'common', medio: 'common', average: 'common',
    forte: 'strong', hard: 'strong', dificil: 'strong', high: 'strong',
    chefe: 'boss', legendary: 'boss', lendario: 'boss', deadly: 'boss', mortal: 'boss',
};

export function parseRole(value, { strict = false } = {}) {
    const key = normalizeName(value);
    if (!key) return null;
    const role = ROLES[key] ? key : ROLE_ALIASES[key] ?? null;
    if (!role && strict) throw new Error(`Unknown role "${value}". Use: ${Object.keys(ROLES).join(', ')}.`);
    return role;
}

export function parseThreat(value, { strict = false } = {}) {
    const key = normalizeName(value);
    if (!key || ['none', 'nenhuma', 'nenhum'].includes(key)) return null;
    const threat = THREATS[key] ? key : THREAT_ALIASES[key] ?? null;
    if (!threat && strict) throw new Error(`Unknown threat "${value}". Use: ${Object.keys(THREATS).join(', ')}.`);
    return threat;
}

const DAMAGE_DICE = [
    ['1d4', 2.5], ['1d6', 3.5], ['1d8', 4.5], ['2d4', 5], ['1d10', 5.5], ['2d6', 7], ['2d8', 9], ['3d6', 10.5],
    ['2d10', 11], ['3d8', 13.5], ['4d6', 14], ['4d8', 18], ['5d8', 22.5], ['6d8', 27],
];

/** Dados cuja média chega mais perto do valor pedido. */
export function diceForAverage(average) {
    if (average > 27) return `${Math.round(average / 5.5)}d10`;
    return DAMAGE_DICE.reduce((best, item) => (Math.abs(item[1] - average) < Math.abs(best[1] - average) ? item : best))[0];
}

/** Perícia (ou atributo) mais natural para atacar neste sistema. */
export function attackCheckOf(definition) {
    const pick = (list, pattern) => list.find(item => pattern.test(normalizeName(item.name)));
    return pick(definition.skills, /^(luta|briga|combate|corpo a corpo|melee|fight|armas brancas)/)
        ?? pick(definition.attributes, /^(forca|strength|corpo|body)/)
        ?? definition.attributes[0] ?? definition.skills[0] ?? null;
}

/** Números iniciais de uma ficha neste sistema; com ameaça, já equilibrados. */
export function startingValues(definition, threatId = null) {
    const threat = THREATS[threatId] ?? null;
    const { dice } = definition;
    let score = definition.defaultScore;
    if (threat) {
        if (dice.countMode === 'attribute') score = threat.pool;
        else if (dice.attributeBonus === 'modifier') score = threat.modifier;
        else if (dice.attributeBonus === 'value') score = threat.value;
    }
    const values = { attributes: {}, skills: {}, resources: {}, stats: {}, training: {} };
    for (const attribute of definition.attributes) values.attributes[attribute.id] = score;
    definition.resources.forEach((resource, index) => {
        // Só o primeiro recurso (Vida) cresce com a ameaça.
        const max = threat && index === 0 ? Math.max(1, Math.round(resource.defaultMax * threat.life)) : resource.defaultMax;
        values.resources[resource.id] = { current: max, max };
    });
    if (threat) {
        const defense = definition.stats.find(stat => stat.defense);
        if (defense && threat.defense) values.stats[defense.id] = threat.defense;
        const attack = attackCheckOf(definition);
        const level = definition.trainingLevels[Math.min(threat.training, definition.trainingLevels.length - 1)];
        if (level && threat.training >= 0 && definition.skills.includes(attack)) values.training[attack.id] = level.id;
    }
    return values;
}

/** Ataque simples para uma criatura que não veio com arma, no tamanho da ameaça. */
export function basicAttack(definition, threatId) {
    const threat = THREATS[threatId];
    if (!threat) return null;
    const life = definition.resources[0]?.defaultMax || 10;
    return {
        name: 'Ataque',
        description: 'Ataque natural ou arma simples.',
        kind: 'weapon',
        attack: attackCheckOf(definition)?.id ?? null,
        damage: diceForAverage(life * threat.damage),
        natural: true,
    };
}

const PROFILE_LIMITS = { description: 6000, type: 80, appearance: 1000, personality: 1000, goal: 600, secret: 2000 };
export const PROFILE_FIELDS = Object.keys(PROFILE_LIMITS);

export function normalizeProfile(profile) {
    const result = {};
    for (const [field, max] of Object.entries(PROFILE_LIMITS)) {
        result[field] = String(profile?.[field] ?? '').normalize('NFC').trim().slice(0, max);
    }
    return result;
}

/** "Goblin 1", "Goblin 2"... pulando os nomes já usados. Um só, com nome livre, fica sem número. */
export function numberedNames(base, count, taken) {
    const used = new Set([...taken].map(normalizeName));
    if (count === 1 && !used.has(normalizeName(base))) return [base];
    // "Goblin 2" vira a base "Goblin", para a contagem continuar.
    const stem = count === 1 ? base.replace(/\s+\d+$/, '') : base;
    const names = [];
    for (let n = count === 1 ? 2 : 1; names.length < count; n++) {
        const name = `${stem} ${n}`;
        if (!used.has(normalizeName(name))) names.push(name);
    }
    return names;
}
