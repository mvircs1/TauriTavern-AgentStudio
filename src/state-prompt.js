// Bloco curto de estado do jogo no prompt (modo normal e Agent), para a IA não esquecer nem inventar:
// hora do jogo, Vida/Mana e condições do jogador, combate (ordem e vez) e missões ativas.

import { formatClock } from './campaign.js';
import { powerText } from './power.js';
import { bodyText } from './looks.js';
import { traitsText } from './traits.js';
import { LOG_PREFIX } from './util.js';

export const STATE_PROMPT_KEY = 'agent_studio_state';
/** Só para o World Info ler: as tags de quem está em cena ativam entradas de lorebook. Não entra no prompt. */
export const MARKS_PROMPT_KEY = 'agent_studio_marks';
// Valores de extension_prompt_types / extension_prompt_roles (SillyTavern 1.19).
const NOT_INSERTED = -1;
const IN_CHAT = 1;
const SYSTEM_ROLE = 0;
const DEPTH = 1;
const MAX_QUESTS_IN_PROMPT = 4;
const MAX_ALLIES_IN_PROMPT = 4;
/** Quantos poderes vão no bloco, e quantos deles com cada valor (o resto leva só o total). */
const MAX_POWERS_IN_PROMPT = 14;
const MAX_DETAILED_POWERS = 6;
const MAX_FORMS_IN_PROMPT = 12;
const MAX_MARKED_SHEETS = 8;
const MAX_MARKS_CHARS = 280;
/** Você é descrito com mais detalhe do que os outros. */
const MAX_BODY_CHARS = { player: 900, others: 400 };
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** Junta quem tem o mesmo texto: "Goblin 1, Goblin 2: 5 PDL". */
function groupByText(entries) {
    const groups = new Map();
    for (const [name, text] of entries) groups.set(text, [...groups.get(text) ?? [], name]);
    return [...groups].map(([text, names]) => `${names.join(', ')}: ${text}`);
}

export class StatePrompt {
    /**
     * @param {{ campaign: import('./campaign.js').CampaignService, system: import('./system.js').SystemService, getSettings: () => Record<string, any> }} deps
     */
    constructor({ campaign, system, getSettings }) {
        this.campaign = campaign;
        this.system = system;
        this.getSettings = getSettings;
        this.timer = null;
        this.lastText = '';
    }

    /** Monta o texto do bloco (vazio se não houver nada útil). */
    async build() {
        const settings = this.getSettings();
        const campaign = await this.campaign.snapshot();
        if (!campaign.hasChat) return '';
        let sheets = [];
        try {
            sheets = (await this.system.listSheets()).sheets;
        } catch {
            sheets = [];
        }
        const lines = [];
        if (campaign.clock) lines.push(`Tempo: ${formatClock(campaign.clock)}${campaign.clock.note ? ` · ${campaign.clock.note}` : ''}`);

        const describe = sheet => {
            const bits = [];
            if (sheet.down && sheet.kind !== 'player') return `${sheet.name}: CAÍDO`;
            if (sheet.down) bits.push('CAÍDO');
            if (sheet.resources) bits.push(sheet.resources);
            if (sheet.defense) bits.push(sheet.defense);
            if (sheet.conditions) bits.push(`condições: ${sheet.conditions}`);
            if (sheet.kind === 'player' && sheet.money) bits.push(sheet.money);
            if (sheet.attitude) bits.push(`disposição: ${sheet.attitude}`);
            return `${sheet.name}: ${bits.join(' · ') || 'sem dados'}`;
        };
        const player = sheets.find(sheet => sheet.kind === 'player');
        if (player && settings.statePlayer !== false) lines.push(describe(player));

        // Aliados andam com o jogador: a Vida deles importa mesmo fora de combate.
        const fighting = new Set((campaign.combat?.order ?? []).map(entry => entry.sheetId));
        for (const ally of sheets.filter(sheet => sheet.role === 'ally' && !fighting.has(sheet.id)).slice(0, MAX_ALLIES_IN_PROMPT)) {
            lines.push(`Aliado ${describe(ally)}`);
        }

        if (campaign.combat) {
            const { combat } = campaign;
            const order = combat.order.map((entry, index) => `${index === combat.turn ? '▶' : ''}${entry.name} (${entry.initiative})`).join(', ');
            lines.push(`COMBATE, rodada ${combat.round}. Ordem: ${order}. Vez de: ${combat.order[combat.turn].name}.`);
            for (const entry of combat.order) {
                if (!entry.sheetId || entry.sheetId === player?.id) continue;
                const sheet = sheets.find(item => item.id === entry.sheetId);
                if (sheet) lines.push(`  ${describe(sheet)}`);
            }
        }

        const present = new Set([player?.id, ...fighting].filter(Boolean));
        const snapshot = await this.system.snapshot().catch(() => null);
        if (snapshot) {
            lines.push(...this.powerLines(present, snapshot));
            if (settings.stateMarks !== false) lines.push(...this.markLines(present, snapshot));
            if (settings.stateLooks !== false) lines.push(...this.lookLines(present, snapshot));
        }

        if (settings.stateQuests !== false) {
            const active = campaign.quests.filter(quest => quest.status === 'active');
            if (active.length) {
                const shown = active.slice(-MAX_QUESTS_IN_PROMPT).map(quest => {
                    const pending = quest.objectives.filter(o => !o.done).map(o => o.text);
                    return pending.length ? `${quest.title} (falta: ${pending.slice(0, 3).join('; ')}${pending.length > 3 ? '…' : ''})` : quest.title;
                });
                const more = active.length > MAX_QUESTS_IN_PROMPT ? ` (+${active.length - MAX_QUESTS_IN_PROMPT})` : '';
                lines.push(`Missões ativas${more}: ${shown.join(' · ')}`);
            }
        }
        if (!lines.length) return '';
        return `[Estado do jogo (Agent Studio, sempre atual; use estes números)]\n${lines.join('\n')}`;
    }

    /** O poder de cada um, do mais forte para o mais fraco: a IA compara sem abrir as fichas. */
    powerLines(present, snapshot) {
        const config = snapshot.definition.power;
        if (!config?.enabled || !config.inPrompt) return [];
        const matters = sheet => (present.has(sheet.id) || sheet.kind === 'player' || sheet.role === 'ally' ? 0 : 1);
        const known = snapshot.sheets.filter(sheet => sheet.power?.set).sort((a, b) => matters(a) - matters(b)).slice(0, MAX_POWERS_IN_PROMPT);
        const detailed = new Set(known.slice(0, MAX_DETAILED_POWERS).map(sheet => sheet.id));
        const unknown = snapshot.sheets.filter(sheet => !sheet.power?.set && matters(sheet) === 0).map(sheet => sheet.name);
        const lines = [];
        if (known.length) {
            const scale = config.fields.length > 1 && config.fields.every(field => field.max === config.fields[0].max) && config.fields[0].max ? `, valores de 0 a ${config.fields[0].max}` : '';
            const ranked = known.sort((a, b) => (b.power.total ?? 0) - (a.power.total ?? 0));
            lines.push(`${config.name} (poder real, do mais forte ao mais fraco${scale}): ${groupByText(ranked.map(sheet => [sheet.name, powerText(sheet.power, { detail: detailed.has(sheet.id) })])).join('; ')}`);
        }
        if (unknown.length) lines.push(`${config.name} ainda não definido: ${unknown.slice(0, 6).join(', ')}`);
        if (config.forms) lines.push(...this.formLines(config, snapshot.sheets.filter(sheet => matters(sheet) === 0)));
        return lines;
    }

    /** Quem importa agora: o jogador, os aliados e quem está na luta. */
    marked(present, snapshot) {
        return snapshot.sheets.filter(sheet => present.has(sheet.id) || sheet.kind === 'player' || sheet.role === 'ally').slice(0, MAX_MARKED_SHEETS);
    }

    /** Tags e características: "Aria: Konoha, Genin; Afinidades: Elétrico, Vento". */
    markLines(present, snapshot) {
        const entries = this.marked(present, snapshot).map(sheet => {
            const text = [sheet.tags.join(', '), traitsText(sheet.traits)].filter(Boolean).join('; ');
            return [sheet.name, cut(text, MAX_MARKS_CHARS)];
        }).filter(([, text]) => text);
        return entries.length ? [`Características: ${groupByText(entries).join(' | ')}`] : [];
    }

    /** A aparência em partes, para a IA não trocar a cor do cabelo de ninguém: "Aria (Cabelo: azul, 50cm; Olhos: verdes)". */
    lookLines(present, snapshot) {
        const people = this.marked(present, snapshot).filter(sheet => sheet.body.length && !(sheet.down && sheet.kind !== 'player'));
        return people.length ? [`Aparência: ${people.map(sheet => `${sheet.name} (${bodyText(sheet.body, { max: MAX_BODY_CHARS[sheet.kind === 'player' ? 'player' : 'others'] })})`).join('; ')}`] : [];
    }

    /** As mesmas palavras, soltas, para as entradas de lorebook que as têm como chave. */
    async marksText() {
        const { combat } = await this.campaign.snapshot();
        const snapshot = await this.system.snapshot();
        const present = new Set((combat?.order ?? []).map(entry => entry.sheetId).filter(Boolean));
        return [...new Set(this.marked(present, snapshot).flatMap(sheet => [...sheet.tags, ...sheet.traits.flatMap(trait => trait.values)]))].join(', ');
    }

    /** Transformações que dá para usar agora: as do sistema numa linha só, e as próprias (ou liberadas) de cada um. */
    formLines(config, sheets) {
        const describe = form => `${form.name}${form.effect ? ` ${form.effect}` : ''}`;
        const list = forms => `${forms.slice(0, MAX_FORMS_IN_PROMPT).map(describe).join(', ')}${forms.length > MAX_FORMS_IN_PROMPT ? ` (+${forms.length - MAX_FORMS_IN_PROMPT}, ver system_info "power")` : ''}`;
        const common = config.unlockForms ? [] : sheets[0]?.power?.forms.filter(form => !form.own) ?? [];
        const parts = common.length ? [`para todos: ${list(common)}`] : [];
        for (const sheet of sheets.slice(0, MAX_DETAILED_POWERS)) {
            const theirs = sheet.power?.forms.filter(form => (form.own || config.unlockForms) && !form.locked) ?? [];
            if (theirs.length) parts.push(`${sheet.name}: ${list(theirs)}`);
        }
        return parts.length ? [`Transformações (ative com transform): ${parts.join('; ')}`] : [];
    }

    async refresh() {
        const context = SillyTavern.getContext();
        if (typeof context.setExtensionPrompt !== 'function') return '';
        let text = '';
        try {
            text = this.getSettings().statePrompt !== false ? await this.build() : '';
        } catch (error) {
            console.warn(LOG_PREFIX, 'Não consegui montar o bloco de estado', error);
        }
        context.setExtensionPrompt(STATE_PROMPT_KEY, text, IN_CHAT, DEPTH, false, SYSTEM_ROLE);
        const marks = this.getSettings().marksLore === true ? await this.marksText().catch(() => '') : '';
        context.setExtensionPrompt(MARKS_PROMPT_KEY, marks, NOT_INSERTED, 0, Boolean(marks), SYSTEM_ROLE);
        this.lastText = text;
        return text;
    }

    scheduleRefresh() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.refresh().catch(error => console.warn(LOG_PREFIX, error)), 200);
    }

    install() {
        const context = SillyTavern.getContext();
        const types = context.eventTypes ?? context.event_types;
        if (context.eventSource && types?.GENERATION_STARTED) {
            context.eventSource.on(types.GENERATION_STARTED, () => this.refresh());
        }
        if (context.eventSource && types?.CHAT_CHANGED) {
            context.eventSource.on(types.CHAT_CHANGED, () => this.scheduleRefresh());
        }
        this.campaign.onChange(() => this.scheduleRefresh());
        this.system.onChange(() => this.scheduleRefresh());
        this.scheduleRefresh();
    }
}
