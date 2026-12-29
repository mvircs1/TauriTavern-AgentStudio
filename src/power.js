// Sistema de poder (opcional): mede quão forte alguém é, à parte dos atributos. Pode ser um número (PDL),
// um gráfico de vários valores com escala (0 a 5) ou valores somados. Faz parte das regras de cada sistema.
//
// Nas regras: definition.power, com as transformações em `formList` (ver power-forms.js) e o peso do poder
// nos dados em `edge`. Na ficha: sheet.power = { values: { idDoValor: número }, active: [{ id, rounds, total }],
// own: [transformações só dela], known: [ids liberados], shown: quanto aparenta ter }.

import { applyForms, findForm, formDetailsText, formEffectText, formsOf, isBaseForm, MAX_FORMS, MAX_OWN_FORMS, normalizeForm, normalizeForms } from './power-forms.js';
import { changeNumber, clip, fold, formatPower, MAX_VALUE, normalizeEffect, parseEffect, parsePowerNumber, powerForAi, round } from './power-number.js';

export { formatPower, parsePowerNumber, powerForAi };

const MAX_FIELDS = 30;
const MAX_TIERS = 100;
const MAX_EDGES = 12;
const VIEWS = ['number', 'chart', 'bars'];
const TOTALS = ['sum', 'average', 'highest', 'none'];
/** Valores de "aparenta ter" que querem dizer "não esconde nada". */
const SHOWS_ALL = new Set(['none', 'real', 'normal', 'nao', 'nada', '-', '—']);

export const POWER_VIEWS = Object.freeze({ number: 'Número', chart: 'Gráfico (radar)', bars: 'Barras' });
export const POWER_TOTALS = Object.freeze({ sum: 'Soma de todos', average: 'Média', highest: 'O maior deles', none: 'Sem total' });

const GUIDE = 'Quem tem bem mais poder domina a luta e só perde por tática, fraqueza ou surpresa. Com poderes parecidos, a luta é equilibrada.';

export const POWER_PRESETS = Object.freeze({
    pdl: {
        label: 'Nível de luta (PDL)',
        hint: 'Um número sem limite, com transformações que multiplicam. Estilo Dragon Ball.',
        power: {
            name: 'Poder de Luta', unit: 'PDL', view: 'number', total: 'sum', forms: true, description: GUIDE,
            fields: [{ name: 'Poder de Luta' }],
            tiers: [
                { name: 'Pessoa comum', min: 0 }, { name: 'Lutador', min: 100 }, { name: 'Guerreiro', min: 1000 },
                { name: 'Elite', min: 10_000 }, { name: 'Destruidor de planetas', min: 1_000_000 }, { name: 'Lendário', min: 100_000_000 },
            ],
            formList: [
                { name: 'Kaioken', total: '×2', variable: true, description: 'Aura vermelha. Quanto maior o multiplicador, mais o corpo sofre.' },
                { name: 'Super Saiyajin', total: '×50', description: 'Cabelo dourado e aura intensa.' },
                { name: 'Super Saiyajin 2', total: '×100', description: 'Aura com faíscas elétricas.' },
            ],
        },
    },
    grafico: {
        label: 'Gráfico de 0 a 5',
        hint: 'Oito valores de 0 a 5 num gráfico, com total. Estilo Naruto.',
        power: {
            name: 'Dados ninja', unit: '', view: 'chart', total: 'sum', forms: true, description: GUIDE,
            fields: ['Ninjutsu', 'Taijutsu', 'Genjutsu', 'Inteligência', 'Força', 'Velocidade', 'Estamina', 'Selos'].map(name => ({ name, max: 5 })),
            tiers: [{ name: 'Genin', min: 0 }, { name: 'Chunin', min: 16 }, { name: 'Jonin', min: 24 }, { name: 'Kage', min: 32 }],
            formList: [
                { name: 'Modo Sábio', values: { Ninjutsu: '+1', Força: '+1', Velocidade: '+1' }, description: 'Energia da natureza em equilíbrio com o corpo.' },
            ],
        },
    },
    soma: {
        label: 'Magia + Força + Espírito',
        hint: 'Três valores sem limite que se somam num nível de poder. Estilo Nanatsu no Taizai.',
        power: {
            name: 'Nível de Poder', unit: '', view: 'bars', total: 'sum', forms: true, description: GUIDE,
            fields: [{ name: 'Magia' }, { name: 'Força' }, { name: 'Espírito' }],
            tiers: [{ name: 'Comum', min: 0 }, { name: 'Cavaleiro Sagrado', min: 500 }, { name: 'Grande Cavaleiro', min: 3000 }, { name: 'Mandamento', min: 25_000 }],
        },
    },
    ranque: {
        label: 'Ranques E a S',
        hint: 'De 0 a 100, mostrado como ranque.',
        power: {
            name: 'Ranque', unit: '', view: 'bars', total: 'sum', forms: false, description: GUIDE,
            fields: [{ name: 'Poder', max: 100 }],
            tiers: [{ name: 'E', min: 0 }, { name: 'D', min: 20 }, { name: 'C', min: 40 }, { name: 'B', min: 60 }, { name: 'A', min: 75 }, { name: 'S', min: 90 }],
        },
    },
    tecnica: {
        label: 'Seis categorias de energia',
        hint: 'Afinidade de 0 a 100 em seis tipos de energia, no gráfico. Estilo Hunter × Hunter.',
        power: {
            name: 'Nen', unit: '', view: 'chart', total: 'highest', forms: false,
            description: 'A categoria mais alta é a natural da pessoa: nela tudo sai melhor. Longe dela, as técnicas são fracas ou custam caro.',
            fields: ['Reforço', 'Transmutação', 'Materialização', 'Especialização', 'Manipulação', 'Emissão'].map(name => ({ name, max: 100 })),
            tiers: [{ name: 'Iniciante', min: 0 }, { name: 'Praticante', min: 40 }, { name: 'Mestre', min: 75 }, { name: 'Prodígio', min: 95 }],
        },
    },
    recompensa: {
        label: 'Recompensa pela cabeça',
        hint: 'Quanto pagam por alguém: mede a ameaça que o mundo enxerga. Estilo One Piece.',
        power: {
            name: 'Recompensa', unit: 'berries', view: 'number', total: 'sum', forms: false,
            description: 'Mostra o perigo que as autoridades enxergam, não a força exata: alguém forte e desconhecido vale pouco. Sobe com façanhas públicas.',
            fields: [{ name: 'Recompensa' }],
            tiers: [
                { name: 'Desconhecido', min: 0 }, { name: 'Procurado', min: 1_000_000 }, { name: 'Perigoso', min: 50_000_000 },
                { name: 'Supernova', min: 100_000_000 }, { name: 'Ameaça mundial', min: 1_000_000_000 },
            ],
        },
    },
    cultivo: {
        label: 'Reinos de cultivo',
        hint: 'Um número que sobe por reinos, com um abismo entre eles. Estilo xianxia.',
        power: {
            name: 'Cultivo', unit: 'qi', view: 'number', total: 'sum', forms: true,
            description: 'Um reino acima vence quase sempre; dois acima, a luta nem começa. Subir de reino exige treino, recursos ou uma revelação.',
            fields: [{ name: 'Qi' }],
            tiers: [
                { name: 'Mortal', min: 0 }, { name: 'Refinamento de Qi', min: 100 }, { name: 'Fundação', min: 1000 }, { name: 'Núcleo Dourado', min: 10_000 },
                { name: 'Alma Nascente', min: 100_000 }, { name: 'Transcendência', min: 1_000_000 }, { name: 'Imortal', min: 100_000_000 },
            ],
        },
    },
    vazio: {
        label: 'Do zero',
        hint: 'Um valor só. Você monta o resto.',
        power: { name: 'Poder', unit: '', view: 'number', total: 'sum', forms: true, description: '', fields: [{ name: 'Poder' }], tiers: [] },
    },
});

const slug = value => fold(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const pick = (value, options, fallback) => (options.includes(value) ? value : fallback);

/** Ponto de partida para o poder pesar nos dados. */
export const DEFAULT_EDGE = Object.freeze([{ from: 1.5, bonus: 2, damage: 1 }, { from: 3, bonus: 5, damage: 1.5 }, { from: 10, bonus: 10, damage: 2 }]);

/** Confere e completa a configuração. Sem nada salvo, fica desligado. */
export function normalizePower(stored) {
    const source = stored && typeof stored === 'object' ? stored : {};
    const list = (items, limit, extra) => {
        const taken = new Set();
        return (Array.isArray(items) ? items : []).map(item => (typeof item === 'string' ? { name: item } : item))
            .filter(item => item && clip(item.name, 60)).slice(0, limit).map(item => {
                const base = clip(item.id, 60) || slug(item.name) || 'valor';
                let id = base;
                for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
                taken.add(id);
                return { id, name: clip(item.name, 60), ...extra(item) };
            });
    };
    const fields = list(source.fields, MAX_FIELDS, item => {
        const max = parsePowerNumber(item.max);
        return { description: clip(item.description, 300), max: max > 0 ? Math.min(MAX_VALUE, max) : null };
    });
    return {
        enabled: source.enabled === true && fields.length > 0,
        name: clip(source.name, 60) || 'Poder',
        unit: clip(source.unit, 30),
        description: clip(source.description, 1000),
        view: pick(source.view, VIEWS, 'number'),
        total: pick(source.total, TOTALS, 'sum'),
        // Transformações: ligadas ou não, a lista do usuário e as regras de uso.
        forms: source.forms === true || (source.forms === undefined && Boolean((source.formList ?? source.transformations)?.length)),
        formList: normalizeForms(source.formList ?? source.transformations, fields),
        stackForms: source.stackForms === true,
        unlockForms: source.unlockForms === true,
        improvise: source.improvise !== false,
        // Peso nos dados: quanto mais forte que o alvo, mais bônus no teste e mais dano.
        edge: {
            enabled: source.edge?.enabled === true,
            mode: source.edge?.mode === 'difference' ? 'difference' : 'ratio',
            steps: (Array.isArray(source.edge?.steps) ? source.edge.steps : DEFAULT_EDGE).slice(0, MAX_EDGES).map(step => ({
                from: Math.max(0, parsePowerNumber(step?.from) ?? 0),
                bonus: Math.max(-1000, Math.min(1000, Math.trunc(Number(step?.bonus)) || 0)),
                damage: Math.min(1000, parsePowerNumber(step?.damage) ?? 1),
            })).sort((a, b) => a.from - b.from),
        },
        inPrompt: source.inPrompt !== false,
        fields,
        tiers: list(source.tiers, MAX_TIERS, item => ({ min: Math.max(0, parsePowerNumber(item.min) ?? 0) })).sort((a, b) => a.min - b.min),
    };
}

export function normalizeSheetPower(stored) {
    const values = {};
    for (const [id, value] of Object.entries(stored?.values ?? {})) {
        if (typeof value === 'number' && Number.isFinite(value)) values[id] = Math.min(MAX_VALUE, Math.max(0, value));
    }
    const own = normalizeForms(stored?.own, [], { prefix: 'own-', limit: MAX_OWN_FORMS });
    let active = (Array.isArray(stored?.active) ? stored.active : []).filter(item => item?.id)
        .map(item => ({ id: String(item.id), rounds: item.rounds > 0 ? Math.trunc(item.rounds) : null, total: item.total ? normalizeEffect(item.total) : null }));
    // Até a 0.12, a ficha guardava só o nome da forma e o multiplicador.
    const oldFactor = Number(stored?.multiplier ?? 1);
    if (!stored?.active && (clip(stored?.form, 60) || (Number.isFinite(oldFactor) && oldFactor !== 1))) {
        const form = normalizeForm({ name: clip(stored.form, 60) || 'Transformação', total: { mul: oldFactor } }, [], 'own-');
        if (!own.some(item => item.id === form.id)) own.push(form);
        active = [{ id: form.id, rounds: null, total: null }];
    }
    const shown = typeof stored?.shown === 'number' && Number.isFinite(stored.shown) ? Math.min(MAX_VALUE, Math.max(0, stored.shown)) : null;
    return { values, active, own, known: (Array.isArray(stored?.known) ? stored.known : []).map(String).slice(0, MAX_FORMS), shown };
}

/** As transformações ativas, com o efeito escolhido na hora quando ele é variável. */
const inForce = (sheet, available) => sheet.active.flatMap(item => {
    const form = available.find(entry => entry.id === item.id);
    return form ? [{ item, form: form.variable && item.total ? { ...form, total: item.total, chosen: true } : form }] : [];
});

/**
 * O poder de uma ficha já calculado, ou null se o sistema não usa.
 * @param {{ resourceName?: Function, targetName?: Function }} [names] para descrever custos e bônus
 */
export function powerView(config, stored, names = {}) {
    if (!config?.enabled) return null;
    const sheet = normalizeSheetPower(stored);
    const single = config.fields.length === 1;
    const mode = single ? 'sum' : config.total;
    const combine = list => ({
        sum: () => list.reduce((total, value) => total + value, 0),
        average: () => list.reduce((total, value) => total + value, 0) / list.length,
        highest: () => Math.max(...list),
        none: () => null,
    })[mode]();
    const plain = config.fields.map(field => ({ id: field.id, name: field.name, max: field.max, value: sheet.values[field.id] ?? null }));
    const known = plain.filter(field => field.value !== null).map(field => field.value);

    const available = formsOf(config, sheet);
    const active = inForce(sheet, available);
    const base = known.length ? combine(known) : null;
    const { now, total } = applyForms(plain, active.map(({ form }) => form), combine);
    return {
        name: config.name,
        unit: config.unit,
        view: config.view,
        // `value` é o da ficha; `now` já conta as transformações.
        fields: plain.map((field, index) => ({ ...field, now: now[index] })),
        single,
        set: known.length > 0,
        hasForms: config.forms,
        stack: config.stackForms,
        forms: available.map(form => ({
            ...form,
            active: active.some(item => item.form.id === form.id),
            effect: formEffectText(form, config.fields),
            details: formDetailsText(form, names),
        })),
        active: active.map(({ item, form }) => ({
            id: form.id, name: form.name, rounds: item.rounds, form,
            // Já em uso: mostra o efeito que vale agora, sem o aviso de "variável".
            effectForAi: formEffectText({ ...form, chosen: true }, config.fields, { ai: true }),
        })),
        form: active.map(({ form }) => form.name).join(' + '),
        base: base === null ? null : round(base),
        total,
        totalMax: plain.every(field => field.max) && mode !== 'none' ? round(combine(plain.map(field => field.max))) : null,
        shown: sheet.shown,
        tier: total === null ? null : config.tiers.filter(tier => tier.min <= total).at(-1)?.name ?? null,
    };
}

/** "18.000 PDL · Elite" para a interface; vazio se não foi definido. */
export function powerLabel(view) {
    if (!view?.set) return '';
    if (view.total === null) return view.fields.filter(field => field.now !== null).map(field => `${field.name} ${formatPower(field.now)}`).join(', ');
    return [`${formatPower(view.total)}${view.totalMax ? `/${formatPower(view.totalMax)}` : ''}${view.unit ? ` ${view.unit}` : ''}`, view.tier].filter(Boolean).join(' · ');
}

/** Uma linha para a IA: "8000 PDL [Guerreiro] (Kaioken ×2, base 4000)". */
export function powerText(view, { detail = true } = {}) {
    if (!view?.set) return '';
    const parts = [];
    if (view.total !== null) parts.push(`${powerForAi(view.total)}${view.totalMax ? `/${view.totalMax}` : ''}${view.unit ? ` ${view.unit}` : ''}`);
    if (view.tier) parts.push(`[${view.tier}]`);
    if (view.active.length) {
        const names = view.active.map(form => [form.name, form.effectForAi, form.rounds ? `[${form.rounds} rodada${form.rounds === 1 ? '' : 's'}]` : null].filter(Boolean).join(' '));
        parts.push(`(${[...names, view.base === null ? null : `base ${powerForAi(view.base)}`].filter(Boolean).join(', ')})`);
    }
    if (view.shown !== null) parts.push(`(esconde: aparenta ter ${powerForAi(view.shown)})`);
    if ((detail && !view.single) || view.total === null) {
        parts.push(`{${view.fields.filter(field => field.now !== null).map(field => `${field.name} ${powerForAi(field.now)}`).join(', ')}}`);
    }
    return parts.join(' ');
}

/**
 * Aplica mudanças aos valores de uma ficha. `changes` é [{ name|id, value }]; num sistema de um valor só, o
 * nome é opcional. null apaga; "+500", "-10%" e "x2" mudam o valor atual. `shown` é quanto aparenta ter.
 */
export function changePower(config, stored, { changes = [], shown } = {}) {
    const next = normalizeSheetPower(stored);
    for (const change of changes) {
        const reference = change.id ?? change.name;
        const wanted = fold(reference);
        const field = config.fields.find(item => item.id === reference)
            ?? config.fields.find(item => fold(item.name) === wanted)
            ?? config.fields.find(item => wanted.length >= 3 && fold(item.name).startsWith(wanted))
            ?? (config.fields.length === 1 ? config.fields[0] : null);
        if (!field) throw new Error(`Unknown power value "${reference ?? ''}". Use: ${config.fields.map(item => item.name).join(', ')}.`);
        const raw = change.value ?? change.score;
        if (raw === null || raw === undefined || raw === '') {
            delete next.values[field.id];
            continue;
        }
        const value = changeNumber(next.values[field.id], raw);
        if (value === undefined || value < 0 || value > (field.max ?? MAX_VALUE)) {
            throw new Error(`"${field.name}" must be a number from 0${field.max ? ` to ${field.max}` : ''} (got "${raw}").`);
        }
        next.values[field.id] = round(value);
    }
    if (shown !== undefined) {
        const text = fold(shown);
        const hides = Boolean(text) && !SHOWS_ALL.has(text);
        next.shown = hides ? parsePowerNumber(shown) : null;
        if (hides && next.shown === null) throw new Error(`The apparent power must be a number, or "none" to stop hiding it (got "${shown}").`);
    }
    return next;
}

// ---------- transformações numa ficha ----------

/** As transformações em vigor numa ficha. */
export function activeForms(config, stored) {
    if (!config?.enabled || !config.forms) return [];
    const sheet = normalizeSheetPower(stored);
    return inForce(sheet, formsOf(config, sheet)).map(({ form }) => form);
}

/** Cria ou troca uma transformação que é só desta ficha. */
export function saveOwnForm(config, stored, input) {
    const next = normalizeSheetPower(stored);
    const form = normalizeForm(input, config.fields, 'own-');
    if (!form) throw new Error('A transformation needs a name.');
    const index = next.own.findIndex(item => item.id === form.id || (!input.id && fold(item.name) === fold(form.name)));
    if (index >= 0) next.own[index] = { ...form, id: next.own[index].id };
    else {
        if (next.own.length >= MAX_OWN_FORMS) throw new Error(`At most ${MAX_OWN_FORMS} transformations of their own.`);
        while (next.own.some(item => item.id === form.id) || config.formList.some(item => item.id === form.id)) form.id += '-2';
        next.own.push(form);
    }
    return { power: next, id: index >= 0 ? next.own[index].id : form.id };
}

/** Põe as transformações `ids` como ativas, guardando duração e efeito das que já estavam. `totals`: id → efeito novo. */
export function setActiveForms(config, stored, ids, totals = {}) {
    const next = normalizeSheetPower(stored);
    const available = formsOf(config, next);
    next.active = [...new Set(ids)].map(id => available.find(form => form.id === id)).filter(Boolean).map(form => {
        const item = next.active.find(entry => entry.id === form.id) ?? { id: form.id, rounds: form.rounds, total: null };
        return { ...item, total: form.variable ? totals[form.id] ?? item.total : null };
    });
    return next;
}

/**
 * Forma escrita direto na ficha, sem custo nem requisito: ao criar um NPC ou por chamadas no formato antigo.
 * Um nome que não está na lista vira uma transformação só dele.
 */
export function putInForm(config, stored, { form, multiplier }) {
    const sheet = normalizeSheetPower(stored);
    if (!config.forms) return sheet;
    const effect = parseEffect(multiplier);
    if (effect === undefined) throw new Error(`Could not read the multiplier "${multiplier}". Use a number like 2 or 50.`);
    if (form !== undefined && form !== null && isBaseForm(form)) return { ...sheet, active: [] };
    const available = formsOf(config, sheet);
    const current = available.find(item => item.id === sheet.active.at(-1)?.id);
    const name = clip(form, 60) || current?.name || 'Transformação';
    const known = findForm(available, name, { exact: Boolean(effect) });
    if (known && (known.variable || !known.own || !effect)) return setActiveForms(config, sheet, [known.id], { [known.id]: effect });
    if (!known && !config.improvise) throw new Error(`Unknown transformation "${name}". Use: ${available.map(item => item.name).join(', ') || 'none'}.`);
    const saved = saveOwnForm(config, sheet, { ...known, name, total: effect });
    return setActiveForms(config, saved.power, [saved.id]);
}

// ---------- peso do poder nos dados ----------

/** Vantagem de `mine` contra `theirs` (visões de powerView). null se não pesa. */
export function powerEdge(config, mine, theirs) {
    if (!config?.enabled || !config.edge.enabled || !Number.isFinite(mine?.total) || !Number.isFinite(theirs?.total)) return null;
    if (mine.total === theirs.total) return null;
    const stronger = mine.total > theirs.total;
    const [high, low] = stronger ? [mine.total, theirs.total] : [theirs.total, mine.total];
    const ratio = config.edge.mode === 'ratio';
    const gap = ratio ? (low > 0 ? high / low : Infinity) : high - low;
    const step = config.edge.steps.filter(item => item.from <= gap).at(-1);
    if (!step || (!step.bonus && step.damage === 1)) return null;
    const size = !ratio ? formatPower(round(gap)) : gap === Infinity ? '∞×' : `${formatPower(Math.round(gap * 10) / 10)}×`;
    return {
        stronger,
        bonus: stronger ? step.bonus : -step.bonus,
        damage: stronger ? step.damage : step.damage ? 1 / step.damage : 1,
        label: `poder ${size} ${stronger ? 'maior' : 'menor'}`,
    };
}

/** O sistema de poder explicado para a IA (system_info). */
export function powerInfo(config, names = {}) {
    if (!config?.enabled) return null;
    const info = {
        name: config.name,
        how_to_use: config.description || 'Shows how strong someone really is. Compare the numbers to know who dominates a fight.',
        values: config.fields.map(field => ({ name: field.name, ...(field.max ? { from: 0, to: field.max } : {}), ...(field.description ? { description: field.description } : {}) })),
    };
    if (config.unit) info.unit = config.unit;
    if (config.fields.length > 1) info.total = config.total;
    if (config.tiers.length) info.tiers = config.tiers.map(tier => `${tier.name}: from ${powerForAi(tier.min)}`);
    if (config.forms) {
        info.transformations = config.formList.map(form => {
            const text = [formEffectText(form, config.fields, { ai: true }), formDetailsText(form, { ...names, ai: true })].filter(Boolean).join('; ');
            return `${form.name}${text ? `: ${text}` : ''}${form.description ? ` — ${form.description}` : ''}`;
        });
        info.how_to_transform = `Call transform {"sheet": "name", "form": "form name"}; "form": "base" goes back to normal. ${config.stackForms ? 'More than one can be active at once.' : 'Only one at a time.'} ${config.unlockForms ? 'Each character must unlock a form before using it (action "unlock", when the story gives it). ' : ''}${config.improvise ? 'For a form that is not listed, pass "effect" like "x3" and it is saved as that character\'s own.' : 'Do not invent forms that are not listed.'}`;
    }
    if (config.edge.enabled) {
        info.power_in_rolls = `Already added by the tools when there is a target with a sheet: ${config.edge.steps.map(step => `${config.edge.mode === 'ratio' ? `${step.from}x stronger` : `${step.from} above`} = ${step.bonus >= 0 ? '+' : ''}${step.bonus} to the check${step.damage !== 1 ? `, damage x${step.damage}` : ''}`).join('; ')}. The weaker side gets the opposite. Do not add it again.`;
    }
    return info;
}
