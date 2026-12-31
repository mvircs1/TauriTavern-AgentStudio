// Formatos curtos dos argumentos (texto no lugar de listas de objetos) e o limite dos schemas.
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
    st.books.set('Reino, Norte', {
        entries: {
            0: { uid: 0, comment: 'Taverna', key: [], content: 'O dono esconde um mapa.', disable: false },
            3: { uid: 3, comment: 'Voss', key: ['Voss'], content: 'Capitão mercenário.', disable: false },
        },
    });
}

installGlobals();
const { createStorage } = await import('../src/storage.js');
const { StudioFS } = await import('../src/studio-fs.js');
const { LorebookService } = await import('../src/lorebook.js');
const { ActivityLog } = await import('../src/activity.js');
const { AgentToolBridge, buildToolDefinitions } = await import('../src/tools.js');
const { SystemService } = await import('../src/system.js');
const { BestiaryService } = await import('../src/bestiary.js');
const { CampaignService } = await import('../src/campaign.js');
const { MapService } = await import('../src/map.js');
const { POWER_PRESETS } = await import('../src/power.js');
const { readConnections, readLoreRefs, readNumbers, readPairs, readParticipant, readPower, readResources, readSkills } = await import('../src/arg-text.js');

async function setup() {
    const storage = createStorage();
    const settings = { backupsPerBook: 20 };
    const lore = new LorebookService(storage, () => settings);
    const system = new SystemService(storage, lore);
    const definitions = buildToolDefinitions({
        fs: new StudioFS(storage), lore, system, map: new MapService(storage, lore, system),
        campaign: new CampaignService(system), bestiary: new BestiaryService(system),
    });
    const bridge = new AgentToolBridge({ definitions, activity: new ActivityLog(storage), getSettings: () => settings });
    await bridge.registerAll();
    return { system, definitions, call: (name, args = {}) => agent.call(name, args, { runId: 'run-1' }) };
}

describe('leitura dos textos curtos', () => {
    test('números, recursos e perícias', () => {
        assert.deepEqual(readNumbers('Força 14, Destreza: 12 (+1); Carisma=8', 'score', 'x'), [{ name: 'Força', score: 14 }, { name: 'Destreza', score: 12 }, { name: 'Carisma', score: 8 }]);
        assert.deepEqual(readNumbers('Defesa +2', 'bonus', 'x'), [{ name: 'Defesa', bonus: 2 }]);
        assert.deepEqual(readNumbers('- Defesa: -1\n- Iniciativa: 3', 'bonus', 'x'), [{ name: 'Defesa', bonus: -1 }, { name: 'Iniciativa', bonus: 3 }]);
        assert.deepEqual(readResources('Vida 30, Mana 5/20', 'x'), [{ name: 'Vida', max: 30 }, { name: 'Mana', max: 20, current: 5 }]);
        assert.deepEqual(readSkills('Luta: Veterano, Furtividade: Treinado +2, Percepção: +1', 'x'), [
            { name: 'Luta', training: 'Veterano' }, { name: 'Furtividade', training: 'Treinado', bonus: 2 }, { name: 'Percepção', bonus: 1 },
        ]);
        assert.deepEqual(readSkills('Furtividade +2', 'x'), [{ name: 'Furtividade', loose: true, bonus: 2 }]);
    });

    test('poder: um número solto, vários com nome, decimal com vírgula', () => {
        assert.deepEqual(readPower('9.000'), [{ value: 9000 }]);
        assert.deepEqual(readPower('Ninjutsu 4,5, Taijutsu: 3'), [{ name: 'Ninjutsu', value: 4.5 }, { name: 'Taijutsu', value: 3 }]);
        assert.deepEqual(readPower('Poder de Luta 1,5 milhão'), [{ name: 'Poder de Luta', value: 1.5e6 }]);
    });

    test('pares, conexões, entradas de lorebook e iniciativa', () => {
        assert.deepEqual(readPairs('Mira: alta, séria; Bento (guarda); Lia — cozinheira', 'description', 'x'), [
            { name: 'Mira', description: 'alta, séria' }, { name: 'Bento', description: 'guarda' }, { name: 'Lia', description: 'cozinheira' },
        ]);
        assert.deepEqual(readPairs('Mira: taverneira, Bento: guarda', 'description', 'x').map(p => p.name), ['Mira', 'Bento']);
        assert.deepEqual(readPairs('Mira, Bento', 'description', 'x').map(p => p.name), ['Mira', 'Bento']);
        assert.deepEqual(readConnections('Rua do Mercado: porta da frente; Porão: alçapão (trancado); Túnel (hidden) (one way)', 'x'), [
            { place: 'Rua do Mercado', description: 'porta da frente' },
            { place: 'Porão', description: 'alçapão', locked: true },
            { place: 'Túnel', hidden: true, two_way: false },
        ]);
        assert.deepEqual(readLoreRefs('Aetheria #3, #7; Reino, Norte #0'), [{ book: 'Aetheria', uid: 3 }, { book: 'Aetheria', uid: 7 }, { book: 'Reino, Norte', uid: 0 }]);
        assert.deepEqual(readParticipant('Lobo: 12'), { name: 'Lobo', initiative: 12 });
        assert.deepEqual(readParticipant('Lobo 2 (iniciativa 9)'), { name: 'Lobo 2', initiative: 9 });
        assert.equal(readParticipant('Goblin 1'), 'Goblin 1');
    });

    test('vazio não é erro, listas de objetos passam direto e texto ilegível explica o formato', () => {
        for (const empty of ['', ' ', 'none', '[]', undefined]) assert.equal(readNumbers(empty, 'score', 'x'), undefined);
        const list = [{ name: 'Força', score: 14 }];
        assert.equal(readNumbers(list, 'score', 'x'), list);
        assert.deepEqual(readNumbers('[{"name":"Força","score":14}]', 'score', 'x'), list);
        assert.deepEqual(readNumbers(['Força 14', 'Destreza 12'], 'score', 'x').length, 2);
        assert.throws(() => readNumbers('muito forte', 'score', '"Força 14"'), /Could not read "muito forte".*"Força 14"/);
        assert.throws(() => readNumbers('[{"name":"Força"', 'score', '"Força 14"'), /plain text/);
        assert.throws(() => readLoreRefs('Aetheria'), /Lorebook name #3/);
    });
});

describe('ferramentas com os formatos curtos', () => {
    beforeEach(installGlobals);

    test('ficha completa numa chamada só com texto', async () => {
        const { system, call } = await setup();
        await system.setPower({ ...POWER_PRESETS.pdl.power, enabled: true });
        await call('sheet_create', {
            name: 'Voss', role: 'enemy', attributes: 'Força 14, Destreza 12', skills: 'Furtividade: Treinado +2, Atletismo Veterano',
            resources: 'Vida 30', stats: 'Defesa +2', link_lorebook: 'Reino, Norte #3', power: '9 mil',
            abilities: [{ name: 'Corte', cost: '2', effect: '1d8', fields: 'Alcance: 9 m' }],
            items: [{ name: 'Espada', damage: '1d8+FOR', quantity: '1' }],
        });
        // O lorebook não está ativo neste chat: traz a ficha de volta para ele antes de ler.
        const linked = Object.values(system.index).find(entry => entry.name === 'Voss');
        assert.deepEqual([linked.scope.book, linked.scope.uid], ['Reino, Norte', 3]);
        st.context.characters[st.context.characterId].data.extensions.world = 'Reino, Norte';
        const text = JSON.stringify(await call('sheet_read', { sheet: 'Voss' }));
        assert.match(text, /Treinado/);
        assert.match(text, /Veterano/, '"Atletismo Veterano", sem dois-pontos, também define o treino');
        assert.match(text, /"Vida","current":30,"max":30/);
        assert.match(text, /9000/);
        assert.match(text, /Alcance[^}]*9 m/);
        assert.match(text, /Reino, Norte/);
        await call('sheet_update', { sheet: 'Voss', resources: 'Vida 12/30', skills: 'Furtividade: none' });
        const after = JSON.stringify(await call('sheet_read', { sheet: 'Voss' }));
        assert.match(after, /"Vida","current":12,"max":30/);
        assert.doesNotMatch(after, /Treinado/);
        await assert.rejects(call('sheet_update', { sheet: 'Voss', skills: 'Atletismo Supremo' }), /Unknown training level/);
        await assert.rejects(call('sheet_update', { sheet: 'Voss', attributes: 'forte' }), /Could not read "forte".*arguments received: sheet, attributes/s);
    });

    test('mapa e combate', async () => {
        const { call } = await setup();
        await call('map_create', { name: 'Aetheria', level: 'world' });
        await call('map_create', { name: 'Solenne', level: 'region', parent: 'Aetheria' });
        await call('map_create', { name: 'Rua', parent: 'Solenne' });
        await call('map_create', { name: 'Taverna', parent: 'Solenne', residents: 'Mira: taverneira; Bento: guarda', connect_to: 'Rua: porta da frente (locked)', lorebook_entries: 'Reino, Norte #0', move_player_here: true });
        const look = JSON.stringify(await call('map_look', {}));
        for (const wanted of [/Mira — taverneira/, /Bento — guarda/, /porta da frente/, /locked/i, /Reino, Norte #0/]) assert.match(look, wanted);
        await call('map_update', { place: 'Taverna', add_residents: 'Lia: cozinheira', unlink_lorebook: 'Reino, Norte #0' });
        const after = JSON.stringify(await call('map_look', {}));
        assert.match(after, /Lia/);
        assert.doesNotMatch(after, /Reino, Norte #0/);

        const fight = await call('combat', { action: 'start', participants: ['Lobo: 30', 'Goblin 1: 1'] });
        assert.equal(fight.turn_of, 'Lobo');
    });

    test('lorebook com os campos no nível de cima, e os raros em other_fields', async () => {
        const { call } = await setup();
        const created = await call('lorebook_create_entry', { book: 'Reino, Norte', comment: 'Solenne', content: 'Capital: a cidade flutuante.', key: ['Solenne', 'capital'], constant: 'false', other_fields: 'sticky: 3; group: cidades' });
        const entry = () => st.books.get('Reino, Norte').entries[created.uid];
        assert.equal(entry().content, 'Capital: a cidade flutuante.');
        assert.deepEqual([entry().key, entry().constant, entry().sticky, entry().group], [['Solenne', 'capital'], false, 3, 'cidades']);
        await call('lorebook_update_entry', { book: 'Reino, Norte', uid: created.uid, old_string: 'flutuante', new_string: 'sagrada', order: 50 });
        assert.equal(entry().content, 'Capital: a cidade sagrada.');
        assert.equal(entry().order, 50);
    });
});

describe('schemas leves', () => {
    beforeEach(installGlobals);

    test('nada de objeto dentro de objeto, e um teto de tamanho', async () => {
        // JSON grande e aninhado é o que faz a IA errar a chamada e o provedor derrubar a run.
        const { definitions } = await setup();
        const depth = schema => Math.max(0, ...Object.values(schema.properties ?? {}).map(child => 1 + depth(child)), ...(schema.items ? [depth(schema.items)] : []));
        let total = 0;
        for (const { name, description, inputSchema } of definitions) {
            const size = description.length + JSON.stringify(inputSchema).length;
            total += size;
            assert.ok(depth(inputSchema) <= 2, `${name}: aninhado demais`);
            assert.ok(size < 4400, `${name}: ${size} caracteres`);
        }
        assert.ok(total < 36000, `total: ${total} caracteres`);
    });
});
