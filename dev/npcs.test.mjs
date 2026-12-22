// NPCs e monstros: ameaça, grupos, perfil, saque, bestiário, criaturas da IA, combate com caídos. E os
// erros achados na revisão da v0.11.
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
const { SystemService, parseCrit, rollExpression } = await import('../src/system.js');
const { BestiaryService, STARTERS } = await import('../src/bestiary.js');
const { CampaignService } = await import('../src/campaign.js');
const { MapService } = await import('../src/map.js');
const { RollbackManager, RunJournal } = await import('../src/journal.js');
const { StatePrompt } = await import('../src/state-prompt.js');
const { creaturesFromPlan } = await import('../src/generate.js');
const { diceForAverage, numberedNames } = await import('../src/creature.js');
const { splitSheet } = await import('../src/chat-rolls.js');

async function setup({ dice = [] } = {}) {
    const storage = createStorage();
    const settings = { studioTools: true, loreReadTools: true, loreWriteTools: true, systemTools: true, mapTools: true, campaignTools: true, undoOnRegenerate: true, backupsPerBook: 20 };
    const fs = new StudioFS(storage);
    const lore = new LorebookService(storage, () => settings);
    const activity = new ActivityLog(storage);
    const system = new SystemService(storage, lore);
    const queue = [...dice];
    system.die = () => queue.shift() ?? 10;
    const bestiary = new BestiaryService(system);
    const map = new MapService(storage, lore, system);
    const campaign = new CampaignService(system);
    const journal = new RunJournal(storage, { getChatId: () => st.context.getCurrentChatId() });
    for (const service of [fs, lore, system, bestiary, map, campaign]) service.journal = journal;
    const rollback = new RollbackManager({ journal, fs, lore, system, map, campaign, bestiary, activity, getSettings: () => settings });
    rollback.install();
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs, lore, system, map, campaign, bestiary }), activity, getSettings: () => settings });
    await bridge.registerAll();
    const call = (name, args = {}, runId = 'run-1') => agent.call(name, args, { runId });
    return { fs, system, bestiary, map, campaign, journal, rollback, call, queue };
}

const life = sheet => sheet.resources.find(item => item.name === 'Vida');
const lifeOf = async (call, sheet) => life(await call('sheet_read', { sheet })).current;

describe('NPCs e monstros', () => {
    beforeEach(installGlobals);

    test('ameaça preenche números do sistema em uso e um ataque; o que vier na chamada ganha', async () => {
        const { call, system } = await setup();
        const ogre = await call('sheet_create', {
            name: 'Ogro', papel: 'monstro', ameaca: 'forte', type: 'gigante', personality: 'Burro e faminto', secret: 'Tem medo de fogo',
            attributes: [{ name: 'Destreza', score: 8 }], money: 12,
        });
        assert.deepEqual([ogre.role, ogre.threat, ogre.type, ogre.secret_gm_only], ['monster', 'strong', 'gigante', 'Tem medo de fogo']);
        assert.equal(life(ogre).max, 20);
        assert.equal(ogre.attributes.find(a => a.name === 'Força').score, 14);
        assert.equal(ogre.attributes.find(a => a.name === 'Destreza').score, 8);
        assert.equal(ogre.stats.find(s => s.is_defense).total, 10 + 2 - 1);
        assert.equal(ogre.natural_attacks[0].name, 'Ataque');
        assert.match(ogre.natural_attacks[0].damage, /^\d+d\d+$/);

        await system.library.create({ template: 'ordem' });
        const beast = await call('sheet_create', { name: 'Criatura', role: 'monster', threat: 'elite' });
        assert.equal(beast.attributes[0].score, 3, 'no pool, o atributo é o número de dados');
        assert.equal(life(beast).max, 70);
        await assert.rejects(call('sheet_create', { name: 'X', threat: 'gigantesco' }), /Unknown threat|enum|must be/i);
    });

    test('grupo numerado numa chamada só; nomes continuam a contagem', async () => {
        const { call } = await setup();
        const group = await call('sheet_create', { name: 'Goblin', role: 'monster', threat: 'weak', count: 3 });
        assert.deepEqual(group.created, ['Goblin 1', 'Goblin 2', 'Goblin 3']);
        const { sheets } = await call('sheet_list', { role: 'monster' });
        assert.equal(sheets.length, 3);
        assert.deepEqual(numberedNames('Goblin', 1, ['Goblin']), ['Goblin 2']);
        assert.deepEqual(numberedNames('Goblin', 2, ['Goblin 1']), ['Goblin 2', 'Goblin 3']);
        assert.deepEqual(numberedNames('Mira', 1, []), ['Mira']);
        assert.equal(diceForAverage(7), '2d6');
        await assert.rejects(call('sheet_read', { sheet: 'Gobl' }), /matches several sheets: "Goblin 1"/);
    });

    test('saquear um caído leva itens e dinheiro, menos garras; dar parte de uma pilha', async () => {
        const { call } = await setup();
        await call('sheet_create', { name: 'Bandido', role: 'enemy', threat: 'common', money: 30, items: [{ name: 'Adaga', damage: '1d4', attack: 'Força', slot: 'Mão principal' }] });
        await call('sheet_item', { sheet: 'Bandido', name: 'Garras', kind: 'weapon', damage: '1d6', slot: 'natural' });
        await call('sheet_item', { sheet: 'Bandido', name: 'Flecha', quantity: 20 });
        const part = await call('sheet_item', { action: 'transfer', sheet: 'Bandido', to: 'Aria', item: 'Flecha', quantity: 5 });
        assert.match(part.read_this, /Bandido → Aria: 5 × Flecha\. Already applied/);
        const loot = await call('sheet_item', { action: 'transfer', sheet: 'Bandido', to: 'player', item: 'tudo' });
        assert.match(loot.read_this, /Adaga, 15 × Flecha, 30 Moedas/);
        const player = await call('sheet_read', {});
        assert.deepEqual(player.backpack.map(item => [item.name, item.quantity ?? 1]), [['Flecha', 20], ['Adaga', 1]]);
        assert.match(player.money, /^30 /);
        const thief = await call('sheet_read', { sheet: 'Bandido' });
        assert.deepEqual([thief.backpack.length, Object.keys(thief.equipment).length, thief.natural_attacks.length], [0, 0, 1]);
        await assert.rejects(call('sheet_item', { action: 'transfer', sheet: 'Bandido', to: 'Aria', item: 'tudo' }), /nothing to hand over/);
        await assert.rejects(call('sheet_item', { action: 'transfer', sheet: 'Aria', to: 'Aria', item: 'Adaga' }), /another sheet/);
    });

    test('bestiário: guardar, listar, trazer cópias descansadas, editar o modelo e excluir', async () => {
        const { call, bestiary, system } = await setup();
        await call('sheet_create', { name: 'Lobo 1', role: 'monster', threat: 'weak', type: 'fera' });
        await call('sheet_resource', { sheet: 'Lobo 1', resource: 'Vida', delta: -3 });
        const saved = await call('bestiary', { action: 'save', sheet: 'Lobo 1' });
        assert.deepEqual([saved.saved, saved.replaced], ['Lobo', false]);
        const list = await call('bestiary', { action: 'list', query: 'fera' });
        assert.deepEqual(list.creatures, [{ name: 'Lobo', role: 'monster', threat: 'weak', type: 'fera', life: 'Vida 5' }]);
        const spawned = await call('bestiary', { action: 'spawn', creature: 'lobo', count: 2 });
        assert.deepEqual(spawned.created, ['Lobo 2', 'Lobo 3']);
        assert.equal(await lifeOf(call, 'Lobo 2'), 5, 'a cópia vem com a Vida cheia');

        await system.updateSheet(saved.id, { name: 'Lobo Cinzento', resources: [{ name: 'Vida', max: 9, current: 9 }] });
        assert.equal((await bestiary.read('Lobo Cinzento')).resources[0].max, 9);
        assert.equal(await lifeOf(call, 'Lobo 2'), 5, 'cópias antigas não mudam');
        await assert.rejects(call('bestiary', { action: 'read', creature: 'Dragão' }), /not found in the bestiary.*Lobo Cinzento/);
        await call('bestiary', { action: 'remove', creature: 'Lobo Cinzento' });
        assert.equal((await call('bestiary', {})).total, 0);
    });

    test('bestiário: criaturas prontas sem repetir, exportar e importar, números de cada sistema', async () => {
        const { bestiary, system } = await setup();
        assert.equal(await bestiary.addStarters(), STARTERS.length);
        assert.equal(await bestiary.addStarters(), 0);
        const file = JSON.stringify(await bestiary.exportCreatures());
        installGlobals(); // outro aparelho
        const other = await setup();
        assert.deepEqual(await other.bestiary.importCreatures(file), { added: STARTERS.length, skipped: 0 });
        assert.deepEqual(await other.bestiary.importCreatures(file), { added: 0, skipped: STARTERS.length });
        await assert.rejects(other.bestiary.importCreatures('{"a":1}'), /não parece um bestiário/);

        const goblin = list => list.find(item => item.name === 'Goblin');
        assert.equal(goblin(await bestiary.snapshot()).attributes[0].score, 9);
        await system.library.create({ template: 'ordem' });
        const now = goblin(await bestiary.snapshot());
        assert.deepEqual([now.attributes[0].score, now.resources[0].max], [1, 10], 'o mesmo Goblin no outro sistema');
    });

    test('regenerar desfaz o que a IA fez no bestiário e com os grupos', async () => {
        const { call, bestiary, rollback } = await setup();
        await bestiary.create({ name: 'Rato', threat: 'weak' });
        await call('bestiary', { action: 'spawn', creature: 'Rato', count: 2 }, 'run-9');
        await call('bestiary', { action: 'save', sheet: 'Rato 1', creature: 'Rato Treinado' }, 'run-9');
        await call('bestiary', { action: 'remove', creature: 'Rato' }, 'run-9');
        assert.deepEqual((await bestiary.snapshot()).map(item => item.name), ['Rato Treinado']);
        const undone = await rollback.undo(['run-9'], 'teste');
        assert.deepEqual([undone.bestiary, undone.sheets], [2, 2]);
        assert.deepEqual((await bestiary.snapshot()).map(item => item.name), ['Rato']);
        assert.equal((await call('sheet_list', { role: 'npc' })).sheets.length, 0);
        await rollback.swapIn('run-9');
        assert.deepEqual((await bestiary.snapshot()).map(item => item.name), ['Rato Treinado'], 'voltar à swipe refaz');
        assert.equal((await call('sheet_list', { role: 'npc' })).sheets.length, 2);
    });

    test('criaturas da IA: o que não existe nas regras é descartado com aviso, o resto entra', async () => {
        const { system } = await setup();
        const { creatures, problems } = creaturesFromPlan({
            creatures: [{
                name: 'Bruxa', role: 'chefe', threat: 'elite', goal: 'Vingança',
                attributes: { Inteligência: 18, Magia: 20 }, skills: [{ name: 'Percepção', training: 'Veterano' }, { name: 'Voar' }],
                abilities: [{ name: 'Maldição', cost: 3, cost_resource: 'Mana', check: 'Feitiçaria', effect: '2d6', effect_mode: 'damage' }],
                items: [{ name: 'Cajado', kind: 'weapon', attack: 'Força', damage: '1d6 + 2', slot: 'Mão principal' }, { name: 'Poção', kind: 'consumable', effect: '2d4' }],
            }, { sem: 'nome' }],
        }, await system.getDefinition());
        assert.equal(creatures.length, 1);
        assert.equal(problems.length, 3, problems.join('\n'));
        const sheet = await system.createSheet({ ...creatures[0], rename: true });
        assert.deepEqual([sheet.role, sheet.threat, sheet.goal], ['boss', 'elite', 'Vingança']);
        assert.equal(sheet.attributes.find(a => a.name === 'Inteligência').score, 18);
        assert.match(sheet.skills.find(s => s.name === 'Percepção').training, /Veterano/);
        assert.deepEqual([sheet.abilities[0].effect_mode, Object.values(sheet.equipment)[0][0].name], ['damage', 'Cajado']);
        assert.throws(() => creaturesFromPlan({ creatures: [] }, { skills: [], attributes: [], stats: [] }), /sem criaturas/);
    });

    test('combate: caídos não têm turno, avisa quando os inimigos acabam, repetidos ganham número', async () => {
        const { call, campaign } = await setup({ dice: [20, 15, 5] });
        await call('sheet_create', { name: 'Goblin', role: 'monster', threat: 'weak', count: 2 });
        const start = await call('combat', { action: 'start', participants: 'Aria, Goblin 1, Goblin 2, Aria' });
        assert.equal(start.order.length, 3);
        await call('sheet_resource', { sheet: 'Goblin 1', resource: 'Vida', set: 0 });
        const next = await call('combat', { action: 'next' });
        assert.deepEqual([next.turn_of, next.skipped_down], ['Goblin 2', ['Goblin 1']]);
        await campaign.previousTurn();
        assert.equal((await call('combat', {})).turn_of, 'Goblin 1');
        await call('combat', { action: 'next' });
        await call('sheet_resource', { sheet: 'Goblin 2', resource: 'Vida', set: 0 });
        const last = await call('combat', { action: 'next' });
        assert.equal(last.turn_of, 'Aria');
        assert.match(last.note, /Every enemy is down/);

        await call('combat', { action: 'end' });
        const wolves = await call('combat', { action: 'start', participants: [{ name: 'Lobo', initiative: 9 }, { name: 'Lobo', initiative: 7 }] });
        assert.match(wolves.order.join(), /Lobo \(9\).*Lobo 2 \(7\)/);
        assert.deepEqual((await call('combat', { action: 'remove', participants: ['Lobo 2'] })).removed, ['Lobo 2']);
    });

    test('estado no prompt: aliado aparece fora do combate, caído é marcado', async () => {
        const { call, system, campaign } = await setup();
        await call('sheet_create', { name: 'Mira', role: 'ally' });
        await call('sheet_create', { name: 'Vendedor', role: 'npc' });
        await call('sheet_resource', { sheet: 'Mira', resource: 'Vida', set: 0 });
        const text = await new StatePrompt({ system, campaign, getSettings: () => ({}) }).build();
        assert.match(text, /Aliado Mira: CAÍDO · Vida 0\/10/);
        assert.doesNotMatch(text, /Vendedor/);
    });
});

describe('revisão da v0.11', () => {
    beforeEach(installGlobals);

    test('habilidade com alvo que não existe não gasta Mana; com CD fixa, só avisa', async () => {
        const { call } = await setup({ dice: [18, 4, 4] });
        await call('sheet_ability', { name: 'Raio', cost: 3, cost_resource: 'Mana', check: 'Inteligência', effect: '2d6', effect_mode: 'damage' });
        const mana = async () => (await call('sheet_read', {})).resources.find(r => r.name === 'Mana').current;
        await assert.rejects(call('ability_use', { ability: 'Raio', target: 'Fantasma' }));
        assert.equal(await mana(), 10);
        const used = await call('ability_use', { ability: 'Raio', target: 'Porta', dc: 10 });
        assert.match(used.note, /"Porta" has no sheet/);
        assert.equal(await mana(), 7);
    });

    test('o modo da habilidade vale sozinho: dano no alvo, cura em si', async () => {
        const { call } = await setup({ dice: [18, 3, 4] });
        await call('sheet_create', { name: 'Goblin', threat: 'common' });
        await call('sheet_ability', { name: 'Raio', check: 'Inteligência', effect: '1d6', effect_mode: 'damage' });
        await call('sheet_ability', { name: 'Cura', effect: '1d6', effect_mode: 'heal' });
        assert.equal((await call('ability_use', { ability: 'Raio', target: 'Goblin' })).applied.after, 7);
        await call('sheet_resource', { resource: 'Vida', set: 2 });
        assert.equal((await call('ability_use', { ability: 'Cura' })).applied.after, 6);
    });

    test('crítico configurável: "19/x3" multiplica por 3 a partir de 19; efeito fixo também cura', async () => {
        assert.deepEqual(parseCrit('19/x3'), { from: 19, multiplier: 3 });
        assert.deepEqual(parseCrit('x3'), { from: 20, multiplier: 3 });
        assert.deepEqual(parseCrit(''), { from: 20, multiplier: 2 });
        const { call } = await setup({ dice: [19, 2, 2, 2] });
        await call('sheet_create', { name: 'Goblin', threat: 'strong' });
        await call('sheet_item', { name: 'Machado', kind: 'weapon', attack: 'Força', damage: '1d6', critical: '19/x3', slot: 'Mão principal' });
        const hit = await call('item_use', { item: 'Machado', target: 'Goblin' });
        assert.deepEqual([hit.damage.total, hit.damage.critical], [6, true]);
        await call('sheet_resource', { resource: 'Vida', set: 1 });
        await call('sheet_item', { name: 'Maçã', kind: 'consumable', effect: '5' });
        assert.equal((await call('item_use', { item: 'Maçã' })).applied.after, 6);
    });

    test('expressões aceitam nomes com espaço e o sinal de menos do teclado do celular', () => {
        const view = { attributes: [], stats: [], skills: [{ id: 'a', name: 'Armas de Fogo', total: 4 }] };
        assert.equal(rollExpression('1d6 + Armas de Fogo − 1', view, () => 3).total, 6);
    });

    test('/teste com o nome da ficha antes', () => {
        assert.deepEqual(splitSheet('Lyra Percepção', ['Aria', 'Lyra']), { sheet: 'Lyra', check: 'Percepção' });
        assert.deepEqual(splitSheet('Percepção', ['Aria', 'Lyra']), { sheet: '', check: 'Percepção' });
        assert.deepEqual(splitSheet('Capitão Bruno Luta', ['Capitão', 'Capitão Bruno']), { sheet: 'Capitão Bruno', check: 'Luta' });
    });

    test('mais do mesmo item completa os dados; dados diferentes ficam separados', async () => {
        const { call } = await setup();
        await call('sheet_item', { name: 'Poção' });
        await call('sheet_item', { name: 'Poção', effect: '2d4', quantity: 2 });
        let { backpack } = await call('sheet_read', {});
        assert.deepEqual([backpack.length, backpack[0].quantity], [1, 3]);
        assert.match(JSON.stringify(backpack[0]), /2d4/);
        await call('sheet_item', { name: 'Poção', effect: '4d4' });
        ({ backpack } = await call('sheet_read', {}));
        assert.equal(backpack.length, 2);
    });

    test('missões: tirar vários objetivos por número tira os certos', async () => {
        const { call } = await setup();
        await call('quest', { action: 'add', title: 'Ritual', objectives: ['A', 'B', 'C', 'D'] });
        await call('quest', { action: 'update', quest: 'Ritual', remove_objectives: ['1', '2'] });
        const { active } = await call('quest', { action: 'list' });
        assert.deepEqual(JSON.stringify(active[0].objectives).match(/\b[ABCD]\b/g), ['C', 'D']);
    });

    test('perguntar a hora não liga o relógio', async () => {
        const { call, campaign } = await setup();
        assert.equal((await call('game_time', {})).now, 'no clock yet');
        assert.equal((await campaign.snapshot()).clock, null);
        await call('game_time', { advance_hours: 1 });
        assert.ok((await campaign.snapshot()).clock);
    });

    test('mapa: conexão com lugar que não existe não cria nada; editar a conexão mantém trancada', async () => {
        const { call, map, system } = await setup();
        await call('map_create', { name: 'Vila', level: 'region' });
        await assert.rejects(call('map_create', { name: 'Porão', level: 'local', parent: 'Vila', connect_to: ['Lua'] }));
        assert.deepEqual(Object.values((await map.snapshot()).world.places).map(p => p.name), ['Vila']);
        await call('map_create', { name: 'Sala', level: 'local', parent: 'Vila' });
        await call('map_create', { name: 'Cofre', level: 'local', parent: 'Vila', connect_to: [{ place: 'Sala', locked: true }] });
        await call('map_connect', { from: 'Sala', to: 'Cofre', description: 'porta de aço' });
        const { world } = await map.snapshot();
        assert.deepEqual([world.connections[0].locked, world.connections[0].description], [true, 'porta de aço']);

        const npc = await system.createSheet({ name: 'Guarda' });
        const vault = Object.values(world.places).find(p => p.name === 'Cofre');
        await map.setPosition({ placeId: vault.id, sheetId: npc.id });
        await map.removePlaceUi(vault.id);
        assert.deepEqual((await map.snapshot()).state.npcs, {});
    });

    test('ler um arquivo com uma linha gigante avança em vez de repetir', async () => {
        const { fs } = await setup();
        const text = 'x'.repeat(2500) + 'FIM';
        await fs.write({ path: 'grande.txt', content: text });
        let start = {};
        let all = '';
        for (let i = 0; i < 10; i++) {
            const part = await fs.read({ path: 'grande.txt', maxChars: 1000, ...start });
            all += part.content;
            if (!part.next_start_line) break;
            start = { startLine: part.next_start_line, startChar: part.next_start_char };
        }
        assert.equal(all, text);
    });

    test('descanso do grupo vale para o jogador e os aliados, não para os inimigos', async () => {
        const { call } = await setup();
        await call('sheet_create', { name: 'Mira', role: 'ally' });
        await call('sheet_create', { name: 'Ladrão', role: 'enemy' });
        for (const sheet of ['Aria', 'Mira', 'Ladrão']) await call('sheet_resource', { sheet, resource: 'Vida', set: 1 });
        await call('sheet_rest', { sheet: 'grupo' });
        assert.deepEqual([await lifeOf(call, 'Aria'), await lifeOf(call, 'Mira'), await lifeOf(call, 'Ladrão')], [10, 10, 1]);
    });
});
