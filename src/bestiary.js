// Bestiário: modelos de NPCs e criaturas, globais (valem em todos os chats). "Trazer para o chat" cria
// cópias numeradas da ficha. Os modelos têm id "b-..." e são editados pelas mesmas funções das fichas.
//
// Fica em meta/bestiary: { items: { id: ficha } }.

import { numberedNames, parseRole, ROLES } from './creature.js';
import { normalizeName } from './system-definition.js';
import { generateId, parseJsonLoose } from './util.js';

const META_TABLE = 'meta';
const KEY = 'bestiary';
const MAX_CREATURES = 500;
const MAX_SPAWN = 20;
export const BESTIARY_FILE_FORMAT = 'agent-studio-bestiary';

/** Criaturas prontas. Só têm a ameaça: os números saem do sistema em uso. */
export const STARTERS = [
    { name: 'Goblin', role: 'monster', threat: 'weak', type: 'humanoide pequeno', appearance: 'Pele esverdeada, olhos amarelos e uma faca enferrujada.', personality: 'Covarde sozinho, cruel em bando.' },
    { name: 'Lobo', role: 'monster', threat: 'weak', type: 'fera', appearance: 'Pelagem cinzenta e costelas à mostra.', personality: 'Caça em matilha e foge do fogo.' },
    { name: 'Rato Gigante', role: 'monster', threat: 'weak', type: 'fera', appearance: 'Do tamanho de um cachorro, com o pelo falhado.', personality: 'Ataca quem parece fraco.' },
    { name: 'Esqueleto', role: 'monster', threat: 'common', type: 'morto-vivo', appearance: 'Ossos amarelados presos por magia antiga.', personality: 'Não sente medo nem dor; obedece ordens simples.' },
    { name: 'Zumbi', role: 'monster', threat: 'common', type: 'morto-vivo', appearance: 'Carne podre e passos arrastados.', personality: 'Lento e insistente; persegue barulho.' },
    { name: 'Bandido', role: 'enemy', threat: 'common', type: 'humano', appearance: 'Roupas gastas e o rosto coberto.', personality: 'Quer o dinheiro, não a morte.', goal: 'Sair vivo e com lucro.' },
    { name: 'Guarda', role: 'npc', threat: 'common', type: 'humano', appearance: 'Uniforme da cidade e uma lança.', personality: 'Cumpre ordens e desconfia de estranhos.' },
    { name: 'Aldeão', role: 'npc', threat: 'weak', type: 'humano', appearance: 'Roupas simples e mãos calejadas.', personality: 'Curioso, mas assustado com armas.' },
    { name: 'Mercador', role: 'npc', threat: 'weak', type: 'humano', appearance: 'Roupas boas e um olho em cada bolsa.', personality: 'Simpático enquanto houver negócio.' },
    { name: 'Capitão Mercenário', role: 'enemy', threat: 'strong', type: 'humano', appearance: 'Armadura marcada por batalhas e voz de comando.', personality: 'Frio e profissional; respeita coragem.' },
    { name: 'Aranha Gigante', role: 'monster', threat: 'strong', type: 'fera', appearance: 'Patas negras do tamanho de lanças.', personality: 'Espera em silêncio e prende a presa na teia.' },
    { name: 'Ogro', role: 'monster', threat: 'strong', type: 'gigante', appearance: 'Três metros de músculos e mau cheiro.', personality: 'Burro e faminto; dá para enganar.' },
    { name: 'Espectro', role: 'monster', threat: 'elite', type: 'morto-vivo', appearance: 'Um vulto frio com um rosto que quase se reconhece.', personality: 'Preso ao lugar onde morreu.' },
    { name: 'Cultista Superior', role: 'enemy', threat: 'elite', type: 'humano', appearance: 'Manto bordado e símbolos na pele.', personality: 'Fanático e calmo.', goal: 'Completar o ritual.' },
    { name: 'Dragão', role: 'boss', threat: 'boss', type: 'dragão', appearance: 'Escamas como escudos e olhos antigos.', personality: 'Vaidoso, ganancioso e paciente.', goal: 'Proteger e aumentar o tesouro.' },
];

export class BestiaryService {
    /** @param {import('./system.js').SystemService} system */
    constructor(system) {
        this.system = system;
        this.items = null;
        /** @type {import('./journal.js').RunJournal|null} */
        this.journal = null;
        system.bestiary = this;
    }

    // ---------- uso interno (já dentro da fila do SystemService) ----------

    async load() {
        if (this.items) return;
        const stored = await this.system.storage.get(META_TABLE, KEY);
        this.items = stored?.items && typeof stored.items === 'object' ? stored.items : {};
    }

    async save() {
        await this.system.storage.set(META_TABLE, KEY, { items: this.items });
    }

    /** Cópia editável de um modelo (ou null). */
    async get(id) {
        await this.load();
        const stored = this.items[id];
        return stored ? this.system.normalizeSheet(stored) : null;
    }

    async put(sheet) {
        await this.load();
        if (!this.items[sheet.id] && Object.keys(this.items).length >= MAX_CREATURES) throw new Error(`O bestiário guarda até ${MAX_CREATURES} criaturas.`);
        this.items[sheet.id] = structuredClone(sheet);
        await this.save();
    }

    async drop(id) {
        await this.load();
        delete this.items[id];
        await this.save();
    }

    find(reference) {
        const raw = String(reference ?? '').trim();
        if (!raw) throw new Error('"creature" is required (a name from the bestiary).');
        if (this.items[raw]) return this.items[raw];
        const all = Object.values(this.items);
        const wanted = normalizeName(raw);
        const exact = all.find(item => normalizeName(item.name) === wanted);
        if (exact) return exact;
        const partial = all.filter(item => normalizeName(item.name).includes(wanted) || wanted.includes(normalizeName(item.name)));
        if (partial.length === 1) return partial[0];
        const names = (partial.length ? partial : all).slice(0, 40).map(item => `"${item.name}"`).join(', ') || 'none';
        throw new Error(`Creature "${raw}" ${partial.length ? 'is ambiguous' : 'not found in the bestiary'}. ${partial.length ? 'Matches' : 'Available'}: ${names}.`);
    }

    viewOf(stored) {
        return this.system.view({ sheet: this.system.adapt(this.system.normalizeSheet(stored)), location: 'bestiary' });
    }

    // ---------- diário (desfazer/refazer) ----------

    async capture(runId, id) {
        if (!runId || !this.journal) return;
        await this.load();
        await this.journal.capture(runId, `bestiary:${id}`, async () => ({
            kind: 'bestiary', id, before: this.items[id] ? structuredClone(this.items[id]) : null,
        }));
    }

    undoEntries(entries) {
        return this.system.run(async () => {
            await this.load();
            for (const entry of entries) {
                if (entry.before) this.items[entry.id] = structuredClone(entry.before);
                else delete this.items[entry.id];
            }
            if (entries.length) {
                await this.save();
                this.system.emit({ type: 'bestiary' });
            }
            return entries.length;
        });
    }

    snapshotEntries(entries) {
        return this.system.run(async () => {
            await this.load();
            return entries.map(entry => ({ key: entry.key, kind: 'bestiary', id: entry.id, before: this.items[entry.id] ? structuredClone(this.items[entry.id]) : null }));
        });
    }

    // ---------- ferramentas e painel ----------

    /** Todas as criaturas já calculadas no sistema em uso (painel). */
    snapshot() {
        return this.system.run(async () => {
            await this.load();
            return Object.values(this.items).map(item => this.viewOf(item)).sort((a, b) => a.name.localeCompare(b.name));
        });
    }

    list({ query, role } = {}) {
        return this.system.run(async () => {
            await this.load();
            const wanted = normalizeName(query);
            const wantedRole = parseRole(role);
            const found = Object.values(this.items)
                .filter(item => !wantedRole || item.role === wantedRole)
                .filter(item => !wanted || normalizeName(`${item.name} ${item.profile?.type ?? ''}`).includes(wanted))
                .map(item => this.viewOf(item))
                .sort((a, b) => a.name.localeCompare(b.name));
            return {
                total: found.length,
                creatures: found.slice(0, 100).map(view => {
                    const entry = { name: view.name, role: view.role };
                    if (view.threat) entry.threat = view.threat;
                    if (view.profile.type) entry.type = view.profile.type;
                    if (view.resources[0]) entry.life = `${view.resources[0].name} ${view.resources[0].max}`;
                    return entry;
                }),
            };
        });
    }

    read(reference) {
        return this.system.run(async () => {
            await this.load();
            const sheet = this.system.adapt(this.system.normalizeSheet(this.find(reference)));
            return this.system.toolView({ sheet, location: 'bestiary' });
        });
    }

    /** Guarda uma ficha do chat como modelo. Uma criatura com o mesmo nome é substituída. */
    saveFrom(reference, { name, runId } = {}) {
        return this.system.run(async () => {
            await this.load();
            const source = await this.system.resolve(reference);
            // "Goblin 2" vira o modelo "Goblin".
            const finalName = String(name ?? '').trim() || source.sheet.name.replace(/\s+\d+$/, '');
            const existing = Object.values(this.items).find(item => normalizeName(item.name) === normalizeName(finalName));
            const sheet = this.system.cloneSheet(source.sheet, { name: finalName, prefix: 'b' });
            if (existing) sheet.id = existing.id;
            await this.capture(runId, sheet.id);
            await this.put(sheet);
            this.system.emit({ type: 'bestiary' });
            return { saved: sheet.name, id: sheet.id, replaced: Boolean(existing) };
        });
    }

    /** Modelo novo a partir de valores (formulário, IA). Nome repetido ganha número. */
    create(input, { runId } = {}) {
        return this.system.run(async () => {
            await this.load();
            const sheet = this.system.buildNpc(input, { prefix: 'b' });
            [sheet.name] = numberedNames(sheet.name, 1, Object.values(this.items).map(item => item.name));
            await this.capture(runId, sheet.id);
            await this.put(sheet);
            this.system.emit({ type: 'bestiary' });
            return { id: sheet.id, name: sheet.name };
        });
    }

    /** Cria cópias no chat aberto. */
    spawn(reference, { count = 1, name, runId } = {}) {
        return this.system.run(async () => {
            await this.load();
            const { system } = this;
            const scope = system.scope();
            const copies = Math.trunc(Number(count ?? 1));
            if (!(copies >= 1 && copies <= MAX_SPAWN)) throw new Error(`"count" must be between 1 and ${MAX_SPAWN}.`);
            const template = system.adapt(system.normalizeSheet(this.find(reference)));
            const taken = (await system.visibleSheets(scope)).map(item => item.sheet.name);
            const sheets = numberedNames(String(name ?? '').trim() || template.name, copies, taken).map(copyName => system.cloneSheet(template, { name: copyName }));
            await system.addToChat(sheets, scope, runId);
            const view = system.toolView({ sheet: sheets[0], location: 'chat' });
            return { created: sheets.map(sheet => sheet.name), ids: sheets.map(sheet => sheet.id), sheet: view };
        });
    }

    remove(reference, { runId } = {}) {
        return this.system.run(async () => {
            await this.load();
            const item = this.find(reference);
            await this.capture(runId, item.id);
            await this.drop(item.id);
            this.system.emit({ type: 'bestiary' });
            return { removed: item.name };
        });
    }

    /** Adiciona as criaturas prontas que ainda não estão no bestiário. */
    addStarters() {
        return this.system.run(async () => {
            await this.load();
            const taken = new Set(Object.values(this.items).map(item => normalizeName(item.name)));
            let added = 0;
            for (const starter of STARTERS) {
                if (taken.has(normalizeName(starter.name))) continue;
                const sheet = this.system.buildNpc(starter, { prefix: 'b' });
                this.items[sheet.id] = sheet;
                added++;
            }
            if (added) {
                await this.save();
                this.system.emit({ type: 'bestiary' });
            }
            return added;
        });
    }

    exportCreatures() {
        return this.system.run(async () => {
            await this.load();
            return { format: BESTIARY_FILE_FORMAT, version: 1, creatures: Object.values(this.items).map(item => structuredClone(item)) };
        });
    }

    /** Importa um arquivo exportado. Nomes que já existem são pulados. */
    importCreatures(input) {
        return this.system.run(async () => {
            await this.load();
            const data = typeof input === 'string' ? parseJsonLoose(input) : input;
            const list = Array.isArray(data?.creatures) ? data.creatures : data?.name ? [data] : [];
            if (!list.length) throw new Error('Isto não parece um bestiário do Agent Studio (falta a lista "creatures").');
            const taken = new Set(Object.values(this.items).map(item => normalizeName(item.name)));
            let added = 0;
            let skipped = 0;
            for (const raw of list) {
                if (!raw?.name || taken.has(normalizeName(raw.name)) || Object.keys(this.items).length >= MAX_CREATURES) {
                    skipped++;
                    continue;
                }
                const sheet = this.system.normalizeSheet({ ...raw, id: generateId('b'), kind: 'npc', link: null, role: ROLES[raw.role] ? raw.role : 'npc' });
                this.items[sheet.id] = sheet;
                taken.add(normalizeName(sheet.name));
                added++;
            }
            if (added) {
                await this.save();
                this.system.emit({ type: 'bestiary' });
            }
            return { added, skipped };
        });
    }
}
