// Lê o JSON que um modelo escreveu, mesmo com os erros comuns: texto em volta, vírgula sobrando ou faltando,
// "+2" sem aspas, aspas dentro do texto, quebra de linha no meio da frase, comentário ou resposta cortada.

const END = Symbol('fim do texto');

/** Leitor tolerante. Numa resposta cortada, fica o que já estava completo. */
class LooseReader {
    constructor(text, at) {
        this.text = text;
        this.at = at;
        this.cut = false;
    }

    skip() {
        const space = /(?:\s+|,|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
        space.lastIndex = this.at;
        space.exec(this.text);
        this.at = Math.max(this.at, space.lastIndex);
        if (this.at >= this.text.length) this.cut = true;
        return this.cut ? END : this.text[this.at];
    }

    value() {
        const char = this.skip();
        if (char === END) return END;
        if (char === '{') return this.object();
        if (char === '[') return this.array();
        if (char === '"' || char === '“') return this.string(char);
        return this.word();
    }

    object() {
        const result = {};
        this.at += 1;
        for (;;) {
            const char = this.skip();
            if (char === END) return result;
            if (char === '}' || char === ']') {
                if (char === '}') this.at += 1;
                return result;
            }
            const key = char === '"' || char === '“' ? this.string(char) : this.key();
            if (key === END || key === '') {
                if (!this.cut) throw new Error('chave sem nome');
                return result;
            }
            if (this.skip() !== ':') {
                if (this.cut) return result;
                throw new Error(`faltou ":" depois de "${key}"`);
            }
            this.at += 1;
            const value = this.value();
            // Um texto cortado no meio sai; uma lista cortada fica com o que já tinha.
            if (value !== END && !(this.cut && typeof value !== 'object')) result[key] = value;
            if (this.cut) return result;
        }
    }

    array() {
        const result = [];
        this.at += 1;
        for (;;) {
            const char = this.skip();
            if (char === END) return result;
            if (char === ']' || char === '}') {
                if (char === ']') this.at += 1;
                return result;
            }
            const value = this.value();
            if (this.cut) return result;
            result.push(value);
        }
    }

    key() {
        const match = /[^\s:{}[\],"]+/y;
        match.lastIndex = this.at;
        const found = match.exec(this.text)?.[0] ?? '';
        this.at += found.length;
        return found.replace(/^'|'$/g, '');
    }

    string(open) {
        const close = open === '“' ? /[”"]/ : /"/;
        let result = '';
        for (let index = this.at + 1; index < this.text.length; index += 1) {
            const char = this.text[index];
            if (char === '\\') {
                const next = this.text[index + 1];
                const code = next === 'u' ? /^[0-9a-f]{4}/i.exec(this.text.slice(index + 2))?.[0] : null;
                result += code ? String.fromCharCode(parseInt(code, 16)) : { n: '\n', t: '\t', r: '', b: '', f: '' }[next] ?? next ?? '';
                index += code ? 5 : 1;
            } else if (close.test(char) && this.closes(index + 1)) {
                this.at = index + 1;
                return result;
            } else {
                result += char;
            }
        }
        this.at = this.text.length;
        this.cut = true;
        return result;
    }

    /** Aspas no meio de uma fala ("grita "Kai!" e...") não terminam o texto. */
    closes(at) {
        const [, space, next] = /^(\s*)([\s\S]?)/.exec(this.text.slice(at, at + 200));
        return !next || /[,:}\]]/.test(next) || (space.includes('\n') && /["“/]/.test(next));
    }

    word() {
        const match = /[^,}\]\n]+/y;
        match.lastIndex = this.at;
        const found = match.exec(this.text)?.[0];
        if (!found) throw new Error('valor vazio');
        this.at += found.length;
        const word = found.replace(/\/\/.*$/, '').trim();
        if (this.at >= this.text.length) this.cut = true;
        if (/^[+-]?\d+(\.\d+)?$/.test(word)) return Number(word);
        if (/^true$/i.test(word)) return true;
        if (/^false$/i.test(word)) return false;
        if (/^(null|undefined|none)$/i.test(word)) return null;
        return word.replace(/^'|'$/g, '');
    }
}

const useful = value => (Array.isArray(value) ? value.some(item => item && typeof item === 'object') : Object.keys(value).length > 0);

/**
 * @param {any} response texto do modelo, ou o objeto já lido
 * @returns {{ value: any, truncated: boolean }} o maior JSON da resposta
 */
export function readAiJson(response) {
    if (response && typeof response === 'object') return { value: response, truncated: false };
    // O raciocínio que alguns modelos deixam antes da resposta também pode ter chaves.
    const text = String(response ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/^[\s\S]*<\/(?:think|thinking|reasoning)>/i, '').trim();
    if (!text) throw new Error('A IA não respondeu nada.');
    let best = null;
    let problem = null;
    let tries = 0;
    for (let at = text.search(/[{[]/); at !== -1 && at < text.length && tries < 60; tries += 1) {
        let end = at + 1;
        try {
            const reader = new LooseReader(text, at);
            const value = reader.value();
            if (useful(value)) {
                end = reader.at;
                if (!best || end - at > best.size) best = { value, size: end - at, truncated: reader.cut };
            }
        } catch (error) {
            problem ??= error;
        }
        const next = text.slice(end).search(/[{[]/);
        at = next === -1 ? -1 : end + next;
    }
    if (!best) throw new Error(problem ? `Não consegui ler o JSON (${problem.message}).` : 'O texto não tem um JSON.');
    return { value: best.value, truncated: best.truncated };
}
