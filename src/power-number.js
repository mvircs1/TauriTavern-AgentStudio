// Números e efeitos do sistema de poder: ler o que as pessoas escrevem e mostrar de volta.

export const MAX_VALUE = 1e36;

export const fold = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const clip = (value, max) => String(value ?? '').normalize('NFC').trim().slice(0, max);
export const round = value => Math.round(value * 100) / 100;

/** [tamanho, singular, plural, abreviações e nomes aceitos (sem acento)] */
const SCALES = [
    [1e33, 'decilhão', 'decilhões', /^(dc|deci|decilh(ao|oes)|decillions?)$/],
    [1e30, 'nonilhão', 'nonilhões', /^(no|noni|nonilh(ao|oes)|nonillions?)$/],
    [1e27, 'octilhão', 'octilhões', /^(oc|octi|octilh(ao|oes)|octillions?)$/],
    [1e24, 'septilhão', 'septilhões', /^(sp|septi|septilh(ao|oes)|septillions?)$/],
    [1e21, 'sextilhão', 'sextilhões', /^(sx|sexti|sextilh(ao|oes)|sextillions?)$/],
    [1e18, 'quintilhão', 'quintilhões', /^(qi|quinti|quintilh(ao|oes)|quintillions?)$/],
    [1e15, 'quatrilhão', 'quatrilhões', /^(q|qa|quatri|quatrilh(ao|oes)|quadrilh(ao|oes)|quadrillions?)$/],
    [1e12, 'trilhão', 'trilhões', /^(t|tri|trilh(ao|oes)|trillions?)$/],
    [1e9, 'bilhão', 'bilhões', /^(b|bi|bilh(ao|oes)|billions?)$/],
    [1e6, 'milhão', 'milhões', /^(m|mi|milh(ao|oes)|millions?)$/],
    [1e3, 'mil', 'mil', /^(k|mil)$/],
];

/** Lê "9.000", "4,5", "9k", "1,5 milhão" ou "2 quintilhões". Devolve null se não for um número. */
export function parsePowerNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = fold(value).replace(/(\d)\s+(?=\d)/g, '$1');
    if (/^\d+(\.\d+)?e\+?\d+$/.test(text)) return Number(text);
    const match = /^([\d.,]+)\s*([a-z]*)$/.exec(text);
    if (!match || !/\d/.test(match[1])) return null;
    let digits = match[1];
    // Grupos de três são separador de milhar; o que sobrar é a casa decimal.
    if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) digits = digits.replace(/[.,]/g, '');
    else if (digits.includes(',') && digits.includes('.')) {
        const decimal = digits.lastIndexOf(',') > digits.lastIndexOf('.') ? ',' : '.';
        digits = digits.split(decimal === ',' ? '.' : ',').join('').replace(decimal, '.');
    } else digits = digits.replace(',', '.');
    const factor = match[2] ? SCALES.find(scale => scale[3].test(match[2]))?.[0] : 1;
    const number = Number(digits) * (factor ?? NaN);
    return Number.isFinite(number) ? number : null;
}

const decimals = (value, digits = 2) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits }).format(value);

/** 1,5e12 → "1,5 trilhão" */
function inWords(value) {
    const [size, one, many] = SCALES.find(scale => value >= scale[0]);
    const amount = round(value / size);
    return `${decimals(amount)} ${amount < 2 ? one : many}`;
}

/** Para pessoas: "9.000", "4,5", "1,5 trilhão". */
export function formatPower(value) {
    if (value === null || value === undefined) return '—';
    return value >= 1e12 ? inWords(value) : decimals(value);
}

/** Para a IA: sem separador de milhar ("9.000" poderia virar 9), com o tamanho por extenso quando é grande. */
export function powerForAi(value) {
    return value < 1e6 ? String(value) : `${value} (${inWords(value)})`;
}

// ---------- efeitos: "×50", "+1000", "+30%", "x2 +500" ----------

const MAX_FACTOR = 1e18;

/** Como um número muda: vezes `mul`, mais `add`. null = não muda. */
export function normalizeEffect(effect) {
    const mul = Number(effect?.mul ?? 1);
    const add = Number(effect?.add ?? 0);
    const result = {
        mul: Number.isFinite(mul) ? Math.min(MAX_FACTOR, Math.max(0, mul)) : 1,
        add: Number.isFinite(add) ? Math.min(MAX_VALUE, Math.max(-MAX_VALUE, add)) : 0,
    };
    return result.mul === 1 && result.add === 0 ? null : result;
}

/** Lê um efeito. Número sem sinal é multiplicador. Devolve null se estiver vazio e undefined se não der para ler. */
export function parseEffect(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object') return normalizeEffect(value);
    const text = fold(value).replace(/[×*]/g, 'x').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/\s*\bvezes\b/g, 'x').replace(/(\d)\s+x(?=\s|$)/g, '$1x');
    if (!text) return null;
    let mul = 1;
    let add = 0;
    for (const part of text.split(/\s*(?:\be\s+)?(?=[/+-])|\s+(?:e\s+)?(?=x)/).filter(Boolean)) {
        const [, sign, middle, suffix] = /^([x/+-]?)\s*(.+?)\s*(%|x)?$/.exec(part) ?? [];
        const number = parsePowerNumber(middle);
        if (number === null || (sign === '/' && number === 0)) return undefined;
        let factor = null;
        if (suffix === '%') factor = sign === '+' ? 1 + number / 100 : sign === '-' ? Math.max(0, 1 - number / 100) : number / 100;
        else if (sign === '/') factor = 1 / number;
        else if (sign !== '+' && sign !== '-') factor = number;
        if (factor === null) add += sign === '-' ? -number : number;
        else {
            mul *= factor;
            add *= factor;
        }
    }
    return normalizeEffect({ mul, add });
}

export const applyEffect = (value, effect) => (effect ? Math.min(MAX_VALUE, Math.max(0, value * effect.mul + effect.add)) : value);

/** { mul: 2, add: 500 } → "×2 +500". Para a IA, sem separador de milhar. */
export function formatEffect(effect, { ai = false } = {}) {
    if (!effect) return '';
    const number = value => (ai ? String(Math.round(value * 1e4) / 1e4) : value >= 1e12 ? inWords(value) : decimals(value, 4));
    return [
        effect.mul !== 1 ? `×${number(effect.mul)}` : null,
        effect.add ? `${effect.add < 0 ? '-' : '+'}${number(Math.abs(effect.add))}` : null,
    ].filter(Boolean).join(' ');
}

/**
 * Muda um valor a partir do que a pessoa escreveu: "9000" troca; "+500", "-10%" e "x2" mudam o atual.
 * Devolve undefined se não der para ler.
 */
export function changeNumber(current, raw) {
    const plain = parsePowerNumber(raw);
    if (plain !== null) return plain;
    if (typeof raw !== 'string' || !/^\s*[x×*/÷+−–-]|%\s*$|\dx(\s|$)/i.test(raw)) return undefined;
    const effect = parseEffect(raw);
    if (effect === undefined) return undefined;
    return effect ? round(applyEffect(current ?? 0, effect)) : current ?? 0;
}
