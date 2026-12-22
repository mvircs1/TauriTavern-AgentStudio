// Biblioteca de sistemas salvos. Cada sistema tem nome e as próprias regras, e tudo que você muda nas
// regras é gravado no sistema em uso. Cada personagem (card) ou grupo lembra qual sistema usa; os novos
// começam com o último escolhido.
//
// Fica em meta/systems: { items: { id: { name, definition, ... } }, defaultId, legacyId, links: { chave: id } }.
// Até a v0.10 havia um sistema só (meta/system): ele vira o primeiro da lista, sem perder nada.

import { DEFAULT_SYSTEM, definitionFromPlan, normalizeDefinition, normalizeName } from './system-definition.js';
import { SYSTEM_TEMPLATES } from './system-templates.js';
import { generateId, parseJsonLoose } from './util.js';

const META_TABLE = 'meta';
const LIBRARY_KEY = 'systems';
const LEGACY_KEY = 'system';
const MAX_NAME = 60;
const MAX_SYSTEMS = 60;
export const SYSTEM_FILE_FORMAT = 'agent-studio-system';

export class SystemLibrary {
    /** @param {import('./system.js').SystemService} system */
    constructor(system) {
        this.system = system;
        this.data = null;
        this.activeId = null;
    }

    // ---------- uso interno (já dentro da fila do SystemService) ----------

    async load() {
        if (this.data) return;
        const { storage } = this.system;
        const stored = await storage.get(META_TABLE, LIBRARY_KEY);
        const items = {};
        for (const [id, entry] of Object.entries(stored?.items ?? {})) {
            if (!entry || typeof entry !== 'object') continue;
            items[id] = {
                id,
                name: String(entry.name ?? 'Sistema').slice(0, MAX_NAME),
                basedOn: entry.basedOn ? String(entry.basedOn) : null,
                createdAt: entry.createdAt ?? null,
                updatedAt: entry.updatedAt ?? null,
                definition: normalizeDefinition(entry.definition),
            };
        }
        const data = {
            items,
            defaultId: stored?.defaultId ?? null,
            legacyId: stored?.legacyId ?? null,
            links: stored?.links && typeof stored.links === 'object' ? { ...stored.links } : {},
        };
        if (!Object.keys(items).length) {
            const legacy = await storage.get(META_TABLE, LEGACY_KEY);
            const id = generateId('s');
            const now = new Date().toISOString();
            items[id] = { id, name: legacy ? 'Meu sistema' : 'Sistema padrão', basedOn: null, createdAt: now, updatedAt: now, definition: normalizeDefinition(legacy) };
            data.defaultId = id;
            data.legacyId = id;
            // Quem já tinha ficha continua neste sistema, mesmo que você escolha outro para os próximos.
            for (const entry of Object.values(this.system.index)) {
                if (entry.scope?.type === 'player') data.links[entry.scope.key] = id;
            }
            this.data = data;
            await this.save();
        }
        if (!items[data.defaultId]) data.defaultId = Object.keys(items)[0];
        this.data = data;
    }

    async save() {
        await this.system.storage.set(META_TABLE, LIBRARY_KEY, this.data);
    }

    get active() {
        return this.data.items[this.activeId];
    }

    /** Põe em uso o sistema do personagem aberto. Chamado antes de cada operação do SystemService. */
    activate() {
        let key = null;
        try { key = this.system.scope().playerKey; } catch { key = null; }
        const linked = key ? this.data.links[key] : null;
        this.activeId = linked && this.data.items[linked] ? linked : this.data.defaultId;
        return this.active.definition;
    }

    /** Sistemas de que este foi copiado: a ficha aproveita os valores deles. */
    lineage(id) {
        const chain = [];
        let current = this.data.items[id]?.basedOn;
        while (current && !chain.includes(current) && current !== id) {
            chain.push(current);
            current = this.data.items[current]?.basedOn;
        }
        return chain;
    }

    freeName(name, exceptId = null) {
        const base = String(name ?? '').normalize('NFC').trim().slice(0, MAX_NAME - 5) || 'Sistema';
        const taken = new Set(Object.values(this.data.items).filter(item => item.id !== exceptId).map(item => normalizeName(item.name)));
        let result = base;
        for (let n = 2; taken.has(normalizeName(result)); n++) result = `${base} (${n})`;
        return result;
    }

    require(id) {
        const item = this.data.items[id];
        if (!item) throw new Error('Sistema não encontrado.');
        return item;
    }

    async use(id) {
        this.require(id);
        const key = this.system.scope().playerKey;
        if (key) this.data.links[key] = id;
        this.data.defaultId = id;
        await this.save();
        this.system.definition = this.activate();
        this.system.emit({ type: 'definition' });
    }

    async add({ name, definition, basedOn = null }) {
        if (Object.keys(this.data.items).length >= MAX_SYSTEMS) throw new Error(`Dá para guardar até ${MAX_SYSTEMS} sistemas. Exclua algum.`);
        const id = generateId('s');
        const now = new Date().toISOString();
        this.data.items[id] = { id, name: this.freeName(name), basedOn, createdAt: now, updatedAt: now, definition: normalizeDefinition(definition) };
        await this.use(id);
        return this.summary(this.data.items[id]);
    }

    summary(item) {
        const { definition } = item;
        return {
            id: item.id,
            name: item.name,
            active: item.id === this.activeId,
            attributes: definition.attributes.length,
            skills: definition.skills.length,
            resources: definition.resources.map(resource => resource.name),
            updatedAt: item.updatedAt,
        };
    }

    // ---------- painel ----------

    list() {
        return this.system.run(() => ({
            activeId: this.activeId,
            items: Object.values(this.data.items).map(item => this.summary(item)).sort((a, b) => a.name.localeCompare(b.name)),
        }));
    }

    /** Usa um sistema salvo no personagem aberto (e nos próximos personagens novos). */
    select(id) {
        return this.system.run(() => this.use(id));
    }

    /** Cria um sistema a partir de um modelo pronto ou de um plano (o que a IA devolve) e passa a usá-lo. */
    create({ name, template, plan } = {}) {
        return this.system.run(() => {
            const source = plan ?? SYSTEM_TEMPLATES[template]?.plan;
            if (!source) throw new Error('Escolha um modelo.');
            const definition = source.attributes === DEFAULT_SYSTEM.attributes ? structuredClone(DEFAULT_SYSTEM) : definitionFromPlan(source);
            return this.add({ name: name || plan?.name || SYSTEM_TEMPLATES[template]?.label, definition });
        });
    }

    /** Copia o sistema em uso (ou outro). As fichas levam os valores junto. */
    duplicate(id, name) {
        return this.system.run(() => {
            const source = this.require(id ?? this.activeId);
            return this.add({ name: name || `${source.name} (cópia)`, definition: structuredClone(source.definition), basedOn: source.id });
        });
    }

    rename(id, name) {
        return this.system.run(async () => {
            const item = this.require(id);
            if (!String(name ?? '').trim()) throw new Error('O nome é obrigatório.');
            item.name = this.freeName(name, id);
            item.updatedAt = new Date().toISOString();
            await this.save();
            this.system.emit({ type: 'definition' });
            return item.name;
        });
    }

    remove(id) {
        return this.system.run(async () => {
            const item = this.require(id);
            const others = Object.keys(this.data.items).filter(other => other !== id);
            if (!others.length) throw new Error('Este é o único sistema. Crie outro antes de excluir.');
            delete this.data.items[id];
            // Quem usava este passa para o sistema de que ele foi copiado, ou para o padrão.
            const parent = item.basedOn && this.data.items[item.basedOn] ? item.basedOn : null;
            if (this.data.defaultId === id) this.data.defaultId = parent ?? others[0];
            for (const [key, value] of Object.entries(this.data.links)) if (value === id) this.data.links[key] = parent ?? this.data.defaultId;
            await this.save();
            this.system.definition = this.activate();
            this.system.emit({ type: 'definition' });
            return item.name;
        });
    }

    exportSystem(id) {
        return this.system.run(() => {
            const item = this.require(id ?? this.activeId);
            return { format: SYSTEM_FILE_FORMAT, version: 1, id: item.id, name: item.name, definition: structuredClone(item.definition) };
        });
    }

    /** Aceita o arquivo exportado (texto ou objeto), só as regras, ou um plano no formato da IA. */
    importSystem(input) {
        return this.system.run(() => {
            const data = typeof input === 'string' ? parseJsonLoose(input) : input;
            const rules = data?.definition ?? data;
            if (!Array.isArray(rules?.attributes) && !Array.isArray(rules?.skills) && !Array.isArray(rules?.resources)) {
                throw new Error('Isto não parece um sistema do Agent Studio (faltam atributos, perícias e recursos).');
            }
            // Regras completas têm ids; um plano escrito à mão tem só nomes.
            const complete = [...(rules.attributes ?? []), ...(rules.skills ?? []), ...(rules.resources ?? [])].every(item => typeof item?.id === 'string');
            const definition = complete ? normalizeDefinition(rules) : definitionFromPlan(rules);
            return this.add({ name: data.name || rules.name || 'Sistema importado', definition, basedOn: typeof data.id === 'string' ? data.id : null });
        });
    }
}
