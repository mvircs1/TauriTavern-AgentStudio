// Biblioteca de sistemas salvos: migração do sistema único, troca por personagem, valores das fichas em
// cada sistema, modelos prontos, exportar/importar e o plano que a IA devolve.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAgentMock, createExtensionStoreMock, createSillyTavernMock } from './mocks.mjs';

let st;

function installGlobals() {
    st = createSillyTavernMock();
    globalThis.SillyTavern = st.SillyTavern;
    globalThis.__TAURITAVERN__ = { api: { agent: createAgentMock().api, extension: { store: createExtensionStoreMock() } } };
    globalThis.fetch = async () => ({ ok: false });
    globalThis.toastr = { info() {}, error() {}, success() {}, warning() {} };
}

installGlobals();
const { createStorage } = await import('../src/storage.js');
const { LorebookService } = await import('../src/lorebook.js');
const { SystemService, KINDS } = await import('../src/system.js');
const { SYSTEM_TEMPLATES } = await import('../src/system-templates.js');
const { definitionFromPlan, normalizeDefinition } = await import('../src/system-definition.js');
const { checkSystemPlan, planOfDefinition } = await import('../src/generate.js');

function makeSystem(storage = createStorage()) {
    const lore = new LorebookService(storage, () => ({ backupsPerBook: 20 }));
    return { storage, system: new SystemService(storage, lore) };
}

const sheetOf = async (system, name = 'player') => {
    const { sheets } = await system.snapshot();
    return sheets.find(sheet => (name === 'player' ? sheet.kind === 'player' : sheet.name === name));
};
const score = (sheet, name) => sheet.attributes.find(item => item.name === name)?.score;

describe('biblioteca de sistemas', () => {
    beforeEach(installGlobals);

    test('o sistema único da versão antiga vira "Meu sistema", com as fichas intactas', async () => {
        const storage = createStorage();
        const old = normalizeDefinition({
            attributes: [{ id: 'poder', name: 'Poder' }],
            skills: [], resources: [{ id: 'vida', name: 'Vida', defaultMax: 30 }], stats: [], abilityFields: [], trainingLevels: [], slots: [],
        });
        await storage.set('meta', 'system', old);
        await storage.set('meta', 'sheets', { items: { p1: { name: 'Aria', kind: 'player', scope: { type: 'player', key: 'char:antigo.png' } } } });
        const { system } = makeSystem(storage);
        const { items } = await system.library.list();
        assert.deepEqual(items.map(item => [item.name, item.active, item.attributes]), [['Meu sistema', true, 1]]);
        assert.deepEqual((await system.getDefinition()).attributes.map(a => a.name), ['Poder']);
        assert.ok(await storage.get('meta', 'system'), 'a cópia antiga continua guardada');

        // Escolher outro sistema com a Lyra não muda o do personagem que já existia.
        const legacy = (await system.library.list()).activeId;
        await system.library.create({ template: 'ordem' });
        const { context } = st;
        context.characters.push({ name: 'Antigo', avatar: 'antigo.png', data: {} });
        context.characterId = context.characters.length - 1;
        assert.equal((await system.library.list()).activeId, legacy);
    });

    test('editar as regras grava no sistema em uso, sem tocar nos outros, e sobrevive a reabrir', async () => {
        const { system, storage } = makeSystem();
        const first = (await system.library.list()).activeId;
        await system.library.create({ template: 'ordem', name: 'Minha Ordem' });
        await system.saveItem(KINDS.attributes, { name: 'Sorte' });
        const reopened = makeSystem(storage).system;
        assert.ok((await reopened.getDefinition()).attributes.some(a => a.name === 'Sorte'));
        await reopened.library.select(first);
        assert.ok(!(await reopened.getDefinition()).attributes.some(a => a.name === 'Sorte'));
    });

    test('trocar de sistema guarda os números da ficha e devolve ao voltar', async () => {
        const { system } = makeSystem();
        const first = (await system.library.list()).activeId;
        await system.createSheet({ name: 'Goblin', threat: 'weak' });
        await system.updateSheet('player', { attributes: [{ name: 'Força', score: 16 }], resources: [{ name: 'Vida', max: 24, current: 7 }] });

        await system.library.create({ template: 'ordem' });
        let player = await sheetOf(system);
        assert.equal(score(player, 'Força'), 1, 'começa com o valor inicial do novo sistema');
        assert.deepEqual([player.resources[0].name, player.resources[0].max], ['Vida', 20]);
        await system.updateSheet('player', { attributes: [{ name: 'Força', score: 3 }] });

        await system.library.select(first);
        player = await sheetOf(system);
        assert.equal(score(player, 'Força'), 16);
        assert.deepEqual([player.resources[0].current, player.resources[0].max], [7, 24]);
        const goblin = await sheetOf(system, 'Goblin');
        assert.equal(goblin.threat, 'weak');
        assert.equal(goblin.resources[0].max, 5);
    });

    test('duplicar leva os valores das fichas; excluir volta para o sistema de origem', async () => {
        const { system } = makeSystem();
        await system.updateSheet('player', { attributes: [{ name: 'Força', score: 15 }] });
        const copy = await system.library.duplicate();
        assert.match(copy.name, /\(cópia\)$/);
        assert.equal(score(await sheetOf(system), 'Força'), 15);
        await system.library.remove(copy.id);
        assert.equal(score(await sheetOf(system), 'Força'), 15);
        const { items } = await system.library.list();
        assert.equal(items.length, 1);
        await assert.rejects(system.library.remove(items[0].id), /único sistema/);
    });

    test('itens e habilidades continuam funcionando num sistema sem a perícia ou o recurso deles', async () => {
        const { system } = makeSystem();
        system.die = () => 15;
        await system.editAbility('player', { name: 'Raio', cost: 3, costResource: 'Mana', check: 'Resistência', effect: '1d6' });
        await system.editItem('player', { name: 'Porrete', kind: 'weapon', attack: 'Resistência', damage: '1d6', slot: 'Mão principal' });
        await system.library.create({ template: 'ordem' });
        const player = await sheetOf(system);
        assert.deepEqual([player.abilities[0].cost.resource, player.abilities[0].checkName, player.items[0].attackName], ['Esforço', 'Luta', 'Luta']);
        const used = await system.useAbility('player', { ability: 'Raio', dc: 10 });
        assert.deepEqual([used.cost.before, used.cost.after], [5, 2]);
        assert.equal((await system.useItem('player', { item: 'Porrete', dc: 10 })).hit, true);
        await system.library.create({ template: 'vazio' });
        assert.equal((await sheetOf(system)).abilities[0].cost, null, 'sem outro recurso, não tem custo');
    });

    test('cada personagem lembra o próprio sistema', async () => {
        const { system } = makeSystem();
        await system.snapshot(); // cria a ficha da Lyra no sistema padrão
        const lyraSystem = (await system.library.list()).activeId;
        const { context } = st;
        const before = context.characterId;
        context.characters.push({ name: 'Outro', avatar: 'outro.png', data: {} });
        context.characterId = context.characters.length - 1;
        const ordem = await system.library.create({ template: 'ordem' });
        await system.snapshot();
        assert.equal((await system.library.list()).activeId, ordem.id);
        context.characterId = before;
        assert.equal((await system.library.list()).activeId, lyraSystem);
    });

    test('exportar e importar cria uma cópia com outro nome; texto errado é recusado', async () => {
        const { system } = makeSystem();
        await system.library.create({ template: 'd20', name: 'Mesa de sexta' });
        const text = JSON.stringify(await system.library.exportSystem());
        const imported = await system.library.importSystem(`Aqui está:\n\`\`\`json\n${text}\n\`\`\``);
        assert.equal(imported.name, 'Mesa de sexta (2)');
        assert.equal(imported.skills, 20);
        await assert.rejects(system.library.importSystem('{"oi": 1}'), /não parece um sistema/);
        await assert.rejects(system.library.importSystem('nada'), /JSON/);
    });

    test('todos os modelos prontos são válidos: Vida primeiro, uma defesa, perícias com atributo que existe', () => {
        for (const [id, template] of Object.entries(SYSTEM_TEMPLATES)) {
            const definition = normalizeDefinition(id === 'simples' ? template.plan : definitionFromPlan(template.plan));
            assert.equal(definition.resources[0].name, 'Vida', id);
            assert.equal(definition.stats.filter(stat => stat.defense).length, 1, id);
            const known = new Set(definition.attributes.map(a => a.id));
            for (const item of [...definition.skills, ...definition.stats]) assert.ok(!item.attribute || known.has(item.attribute), `${id}: ${item.name}`);
            if (id !== 'vazio') assert.ok(definition.skills.every(skill => skill.attribute), id);
            const ids = [...definition.attributes, ...definition.skills, ...definition.stats].map(item => item.id);
            assert.equal(new Set(ids).size, ids.length, `${id}: ids repetidos`);
        }
    });

    test('o plano da IA vira regras; ids não colidem entre atributos, perícias e estatísticas', async () => {
        const { system } = makeSystem();
        const { definition } = checkSystemPlan({
            name: 'Zumbis', currency: 'Tampinhas', default_score: 2,
            dice: { countMode: 'attribute', sides: 6, keep: 'sum', attributeBonus: 'none' },
            attributes: ['Vigor', { name: 'Iniciativa' }],
            skills: [{ name: 'Correr', attribute: 'vigor' }, { name: 'Voar', attribute: 'Asas' }],
            resources: [{ name: 'Vida', default_max: '12' }, { name: 'Fome' }],
            stats: [{ name: 'Defesa', base: 5 }, { name: 'Iniciativa' }],
        });
        assert.deepEqual(definition.skills.map(skill => skill.attribute), ['vigor', null]);
        assert.equal(definition.resources[0].defaultMax, 12);
        assert.equal(definition.stats[0].defense, true);
        assert.notEqual(definition.stats[1].id, definition.attributes[1].id);
        assert.throws(() => checkSystemPlan({ name: 'x' }), /sem atributos/);

        // Ida e volta: as regras atuais no formato da IA produzem as mesmas regras.
        const current = await system.getDefinition();
        const again = definitionFromPlan(planOfDefinition(current));
        for (const kind of ['attributes', 'skills', 'resources', 'stats', 'trainingLevels', 'slots']) {
            assert.deepEqual(again[kind].map(item => item.name), current[kind].map(item => item.name), kind);
        }
        assert.equal(again.dice.preset, current.dice.preset);
    });

    test('regra inválida não muda nada; 20 natural sempre acerta quando a opção está ligada', async () => {
        const { system } = makeSystem();
        const before = JSON.stringify(await system.getDefinition());
        await assert.rejects(system.saveItem(KINDS.skills, { id: 'atletismo', name: 'Novo nome', attribute: 'inexistente' }));
        await assert.rejects(system.setDice({ sides: 12, defaultScore: 'abc' }));
        assert.equal(JSON.stringify(await system.getDefinition()), before);

        system.die = () => 20;
        assert.equal((await system.roll('player', { check: 'Atletismo', dc: 40 })).success, false);
        await system.setDice({ naturalRule: 'auto' });
        assert.equal((await system.roll('player', { check: 'Atletismo', dc: 40 })).success, true);
        system.die = () => 1;
        assert.equal((await system.roll('player', { check: 'Atletismo', dc: 0 })).success, false);
        await system.applyDicePreset('dnd');
        assert.equal((await system.getDefinition()).dice.naturalRule, 'auto', 'o modelo pronto não apaga a opção');
    });
});
