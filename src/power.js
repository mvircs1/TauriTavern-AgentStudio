// Sistema de poder (opcional): mede quão forte alguém é, à parte dos atributos. Pode ser um número (PDL),
// um gráfico de vários valores com escala (0 a 5) ou valores somados. Faz parte das regras de cada sistema.
//
// Nas regras: definition.power. Na ficha: sheet.power = { values: { idDoValor: número }, form, multiplier }.

const MAX_VALUE = 1e15;
const MAX_FIELDS = 16;
const MAX_TIERS = 30;
const VIEWS = ['number', 'chart', 'bars'];
const TOTALS = ['sum', 'average', 'highest', 'none'];
/** Nomes que querem dizer "voltou ao normal". */
const BASE_FORMS = new Set(['', 'base', 'normal', 'none', 'nenhuma', 'forma base']);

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
        },
    },
    grafico: {
        label: 'Gráfico de 0 a 5',
        hint: 'Oito valores de 0 a 5 num gráfico, com total. Estilo Naruto.',
        power: {
            name: 'Dados ninja', unit: '', view: 'chart', total: 'sum', forms: false, description: GUIDE,
            fields: ['Ninjutsu', 'Taijutsu', 'Genjutsu', 'Inteligência', 'Força', 'Velocidade', 'Estamina', 'Selos'].map(name => ({ name, max: 5 })),
            tiers: [{ name: 'Genin', min: 0 }, { name: 'Chunin', min: 16 }, { name: 'Jonin', min: 24 }, { name: 'Kage', min: 32 }],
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
    vazio: {
        label: 'Do zero',
        hint: 'Um valor só. Você monta o resto.',
        power: { name: 'Poder', unit: '', view: 'number', total: 'sum', forms: false, description: '', fields: [{ name: 'Poder' }], tiers: [] },
    },
});

const fold = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const slug = value => fold(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const clip = (value, max) => String(value ?? '').normalize('NFC').trim().slice(0, max);
const pick = (value, options, fallback) => (options.includes(value) ? value : fallback);
const round = value => Math.round(value * 100) / 100;

const SUFFIXES = [
    [/^(k|mil)$/, 1e3], [/^(m|mi|milhao|milhoes|million|millions)$/, 1e6],
    [/^(b|bi|bilhao|bilhoes|billion|billions)$/, 1e9], [/^(t|tri|trilhao|trilhoes|trillion|trillions)$/, 1e12],
];

/** Lê "9.000", "4,5", "9k" ou "1,5 milhão". Devolve null se não for um número. */
export function parsePowerNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const match = /^([\d.,]+)\s*([a-z]*)$/.exec(fold(value).replace(/(\d)\s+(?=\d)/g, '$1'));
    if (!match) return null;
    let digits = match[1];
    // Grupos de três são separador de milhar; o que sobrar é a casa decimal.
    if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) digits = digits.replace(/[.,]/g, '');
    else if (digits.includes(',') && digits.includes('.')) {
        const decimal = digits.lastIndexOf(',') > digits.lastIndexOf('.') ? ',' : '.';
        digits = digits.split(decimal === ',' ? '.' : ',').join('').replace(decimal, '.');
    } else digits = digits.replace(',', '.');
    const factor = match[2] ? SUFFIXES.find(([pattern]) => pattern.test(match[2]))?.[1] : 1;
    const number = Number(digits) * (factor ?? NaN);
    return Number.isFinite(number) ? number : null;
}

/** Para pessoas: "9.000", "4,5", "1,5 trilhão". */
export function formatPower(value) {
    if (value === null || value === undefined) return '—';
    if (value >= 1e12) return new Intl.NumberFormat('pt-BR', { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 2 }).format(value);
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
}

/** Para a IA: sem separador de milhar ("9.000" poderia virar 9), com o tamanho por extenso quando é grande. */
export function powerForAi(value) {
    if (value < 1e6) return String(value);
    return `${value} (${new Intl.NumberFormat('pt-BR', { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 2 }).format(value)})`;
}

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
        unit: clip(source.unit, 20),
        description: clip(source.description, 1000),
        view: pick(source.view, VIEWS, 'number'),
        total: pick(source.total, TOTALS, 'sum'),
        forms: source.forms === true,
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
    const multiplier = Number(stored?.multiplier);
    return { values, form: clip(stored?.form, 60), multiplier: stored?.multiplier !== undefined && Number.isFinite(multiplier) && multiplier >= 0 ? Math.min(1e9, multiplier) : 1 };
}

/** O poder de uma ficha já calculado, ou null se o sistema não usa. */
export function powerView(config, stored) {
    if (!config?.enabled) return null;
    const sheet = normalizeSheetPower(stored);
    const fields = config.fields.map(field => ({ id: field.id, name: field.name, max: field.max, value: sheet.values[field.id] ?? null }));
    const known = fields.filter(field => field.value !== null).map(field => field.value);
    const single = fields.length === 1;
    const mode = single ? 'sum' : config.total;
    const combine = list => ({
        sum: () => list.reduce((total, value) => total + value, 0),
        average: () => list.reduce((total, value) => total + value, 0) / list.length,
        highest: () => Math.max(...list),
        none: () => null,
    })[mode]();
    const base = known.length ? combine(known) : null;
    const multiplier = config.forms ? sheet.multiplier : 1;
    const total = base === null ? null : round(Math.min(MAX_VALUE, base * multiplier));
    return {
        name: config.name,
        unit: config.unit,
        view: config.view,
        fields,
        single,
        set: known.length > 0,
        forms: config.forms,
        form: config.forms ? sheet.form : '',
        multiplier,
        base: base === null ? null : round(base),
        total,
        totalMax: fields.every(field => field.max) && mode !== 'none' && !config.forms ? round(combine(fields.map(field => field.max))) : null,
        tier: total === null ? null : config.tiers.filter(tier => tier.min <= total).at(-1)?.name ?? null,
    };
}

/** "18.000 PDL · Elite" para a interface; vazio se não foi definido. */
export function powerLabel(view) {
    if (!view?.set) return '';
    if (view.total === null) return view.fields.filter(field => field.value !== null).map(field => `${field.name} ${formatPower(field.value)}`).join(', ');
    return [`${formatPower(view.total)}${view.totalMax ? `/${formatPower(view.totalMax)}` : ''}${view.unit ? ` ${view.unit}` : ''}`, view.tier].filter(Boolean).join(' · ');
}

/** Uma linha para a IA: "8000 PDL [Guerreiro] (Kaioken ×2, base 4000)". */
export function powerText(view, { detail = true } = {}) {
    if (!view?.set) return '';
    const parts = [];
    if (view.total !== null) parts.push(`${powerForAi(view.total)}${view.totalMax ? `/${view.totalMax}` : ''}${view.unit ? ` ${view.unit}` : ''}`);
    if (view.tier) parts.push(`[${view.tier}]`);
    if (view.form || view.multiplier !== 1) {
        parts.push(`(${[view.form, view.multiplier !== 1 ? `×${view.multiplier}, base ${view.base ?? '-'}` : null].filter(Boolean).join(' ')})`);
    }
    if ((detail && !view.single) || view.total === null) {
        parts.push(`{${view.fields.filter(field => field.value !== null).map(field => `${field.name} ${powerForAi(field.value)}`).join(', ')}}`);
    }
    return parts.join(' ');
}

/**
 * Aplica mudanças ao poder de uma ficha. `changes` é [{ name|id, value }]; num sistema de um valor só, o
 * nome é opcional. value null apaga. Trocar de forma sem dizer o multiplicador volta para ×1.
 */
export function changePower(config, stored, { changes = [], form, multiplier } = {}) {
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
        const value = parsePowerNumber(raw);
        if (value === null || value < 0 || value > (field.max ?? MAX_VALUE)) {
            throw new Error(`"${field.name}" must be a number from 0${field.max ? ` to ${field.max}` : ''} (got "${raw}").`);
        }
        next.values[field.id] = round(value);
    }
    if (form !== undefined && form !== null) {
        const name = BASE_FORMS.has(fold(form)) ? '' : clip(form, 60);
        if (name !== next.form) next.multiplier = 1;
        next.form = name;
    }
    if (multiplier !== undefined && multiplier !== null && multiplier !== '') {
        const value = parsePowerNumber(String(multiplier).replace(/^\s*[x×]\s*/i, ''));
        if (value === null || value < 0 || value > 1e9) throw new Error(`The power multiplier must be a number like 2 or 50 (got "${multiplier}").`);
        next.multiplier = value;
    }
    return next;
}

/** O sistema de poder explicado para a IA (system_info). */
export function powerInfo(config) {
    if (!config?.enabled) return null;
    const info = {
        name: config.name,
        how_to_use: config.description || 'Shows how strong someone really is. Compare the numbers to know who dominates a fight.',
        values: config.fields.map(field => ({ name: field.name, ...(field.max ? { from: 0, to: field.max } : {}), ...(field.description ? { description: field.description } : {}) })),
    };
    if (config.unit) info.unit = config.unit;
    if (config.fields.length > 1) info.total = config.total;
    if (config.tiers.length) info.tiers = config.tiers.map(tier => `${tier.name}: from ${powerForAi(tier.min)}`);
    if (config.forms) info.forms = 'Transformations multiply the total: sheet_update {"power_form": "name", "power_multiplier": 2}; "power_form": "base" ends it.';
    return info;
}
