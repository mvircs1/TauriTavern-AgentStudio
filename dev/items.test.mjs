// Armas (ataque + dano, crítico dobra os dados) e consumíveis (efeito ao usar, gasta 1).
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAgentMock, createExtensionStoreMock, createSillyTavernMock } from './mocks.mjs';

let st;
let agent;

function installGlobals() {
    st = createSillyTavernMock();
    agent = createAgentMock();
    globalThis.SillyTavern = st.SillyTavern;
    globalThis.__TAURITAVERN__ = { api: { agent: agent.api, extension: { store: createExtensionStoreMock() } } };
    globalThis.fetch = async () => ({ ok: false });
    globalThis.toastr = { info() {}, error() {}, success() {}, warning() {} };
}

installGlobals();
const { createStorage } = await import('../src/storage.js');
const { StudioFS } = await import('../src/studio-fs.js');
const { LorebookService } = await import('../src/lorebook.js');
const { ActivityLog } = await import('../src/activity.js');
const { AgentToolBridge, buildToolDefinitions } = await import('../src/tools.js');
const { SystemService, itemLabel } = await import('../src/system.js');
const { RollbackManager, RunJournal } = await import('../src/journal.js');

async function setup({ dice = [] } = {}) {
    const storage = createStorage();
    const settings = { studioTools: true, loreReadTools: true, loreWriteTools: true, systemTools: true, undoOnRegenerate: true, backupsPerBook: 20 };
    const fs = new StudioFS(storage);
    const lore = new LorebookService(storage, () => settings);
    const activity = new ActivityLog(storage);
    const system = new SystemService(storage, lore);
    const queue = [...dice];
    system.die = () => queue.shift() ?? 1;
    const journal = new RunJournal(storage, { getChatId: () => st.context.getCurrentChatId() });
    for (const service of [fs, lore, system]) service.journal = journal;
    new RollbackManager({ journal, fs, lore, system, activity, getSettings: () => settings }).install();
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs, lore, system }), activity, getSettings: () => settings });
    await bridge.registerAll();
    const call = (name, args, runId = 'run-1') => agent.call(name, args, { runId });
    return { system, call };
}

describe('armas e consumíveis', () => {
    beforeEach(installGlobals);

    test('criar arma: tipo, ataque, dano, alcance e valor aparecem na ficha', async () => {
        const { call } = await setup();
        const added = await call('sheet_item', { name: 'Espada Longa', type: 'arma', attack: 'Atletismo', damage: '1d8+FOR', damage_type: 'corte', range: 'corpo a corpo', slot: 'Mão principal', price: 15 });
        assert.deepEqual(added.item, {
            name: 'Espada Longa', type: 'weapon', attack_with: 'Atletismo', damage: '1d8+FOR corte', range: 'corpo a corpo', value: 15, location: 'Mão principal',
        });
        const auto = await call('sheet_item', { name: 'Machado', damage: '3d6' });
        assert.equal(auto.item.type, 'weapon', 'item com dano vira arma');
        const potion = await call('sheet_item', { name: 'Poção de Cura', effect: '2d4+2', quantity: 2 });
        assert.deepEqual([potion.item.type, potion.item.on_use], ['consumable', 'restores 2d4+2 Vida']);
        await assert.rejects(call('sheet_item', { name: 'Arco', kind: 'weapon', attack: 'Voar' }), /Unknown attack check "Voar"/);
        assert.equal(itemLabel({ kind: 'weapon', attackName: 'Luta', damage: '3d6', damageType: 'fogo', range: '' }), 'Luta · 3d6 fogo');
    });

    test('atacar com a arma: acerta contra a Defesa, rola o dano e tira da Vida do alvo', async () => {
        // ataque 15, dano 1d8 = 6 (+0 de Força)
        const { call } = await setup({ dice: [15, 6] });
        await call('sheet_create', { name: 'Goblin' });
        await call('sheet_item', { name: 'Espada Longa', kind: 'weapon', attack: 'Atletismo', damage: '1d8+FOR', damage_type: 'corte', slot: 'Mão principal' });
        const hit = await call('item_use', { weapon: 'espada', target: 'Goblin' });
        assert.equal(hit.hit, true);
        assert.deepEqual([hit.damage.total, hit.applied.before, hit.applied.after], [6, 10, 4]);
        assert.match(hit.read_this, /^Aria attacks Goblin with Espada Longa; HIT: SUCCESS \(total 15 vs Defesa 10\); damage 1d8\+FOR = 6 corte; applied: Vida of Goblin 10 → 4\/10\. Sheets are already updated/);
    });

    test('crítico dobra os dados do dano; errar não aplica nada; fora da mão avisa', async () => {
        // crítico: 20, dano 2d8 = 3 + 5; erro: 2
        const { call } = await setup({ dice: [20, 3, 5, 2] });
        await call('sheet_create', { name: 'Goblin' });
        await call('sheet_item', { name: 'Espada', kind: 'weapon', attack: 'Atletismo', damage: '1d8' });
        const crit = await call('item_use', { item: 'Espada', target: 'Goblin' });
        assert.deepEqual([crit.damage.total, crit.damage.critical, crit.applied.after], [8, true, 2]);
        assert.match(crit.read_this, /CRITICAL SUCCESS.*damage 1d8 \(critical: dice doubled\) = 8/);
        assert.match(crit.note, /not equipped/);
        const miss = await call('item_use', { item: 'Espada', target: 'Goblin' });
        assert.equal(miss.hit, false);
        assert.equal(miss.applied, undefined);
        assert.match(miss.read_this, /MISS: FAILURE.*no damage/);
    });

    test('poção: cura quem usa e gasta uma; a última some', async () => {
        const { call } = await setup({ dice: [3, 2, 4, 4] });
        await call('sheet_resource', { resource: 'Vida', delta: -9 });
        await call('sheet_item', { name: 'Poção de Cura', kind: 'consumable', effect: '2d4+2', quantity: 2 });
        const first = await call('item_use', { item: 'pocao de cura' });
        assert.deepEqual([first.effect.total, first.applied.after, first.remaining], [7, 8, 1]);
        const second = await call('item_use', { item: 'Poção de Cura' });
        assert.deepEqual([second.applied.after, second.remaining], [10, 0]);
        assert.match(second.read_this, /that was the last Poção de Cura/);
        assert.equal((await call('sheet_read', {})).backpack.length, 0);
    });

    test('bomba: efeito de dano no alvo; desfazer ao regenerar volta a bomba e a Vida', async () => {
        const { call } = await setup({ dice: [4, 4] });
        await call('sheet_create', { name: 'Lobo' }, 'run-0');
        await call('sheet_item', { name: 'Bomba', effect: '2d6', effect_mode: 'damage' }, 'run-0');
        const boom = await call('item_use', { item: 'Bomba', target: 'Lobo' }, 'run-A');
        assert.deepEqual([boom.applied.sheet, boom.applied.after, boom.remaining], ['Lobo', 2, 0]);
        st.context.chat.push({ is_user: false, mes: 'x', extra: { tauritavern: { agent: { runId: 'run-A' } } } });
        await st.context.eventSource.emit('generation_started', 'regenerate', {}, false);
        assert.equal((await call('sheet_read', {}, 'run-B')).backpack[0].name, 'Bomba');
        assert.match((await call('sheet_list', {}, 'run-B')).sheets.find(s => s.name === 'Lobo').resources, /Vida 10\/10/);
    });
});
