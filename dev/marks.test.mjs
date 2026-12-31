// Descrição, tags e características na ficha; mexer na ficha com IA; e o texto curto que a IA recebe.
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
const { SystemService, rollExpression } = await import('../src/system.js');
const { BestiaryService } = await import('../src/bestiary.js');
const { CampaignService } = await import('../src/campaign.js');
const { MapService } = await import('../src/map.js');
const { MARKS_PROMPT_KEY, StatePrompt } = await import('../src/state-prompt.js');
const { RunJournal, RollbackManager } = await import('../src/journal.js');
const { resultForModel, toText } = await import('../src/ai-text.js');
const { buildCreatureMessages, buildSystemMessages, checkSystemPlan, creaturesFromPlan, planOfDefinition } = await import('../src/generate.js');
const { buildSheetMessages } = await import('../src/sheet-plan.js');
const { readAiJson } = await import('../src/ai-json.js');
const { changeTags, changeTraits, splitList, traitsText, traitsView } = await import('../src/traits.js');
const { looksHtml, tagBadges, tagsHtml, traitsHtml } = await import('../src/sheet-marks.js');
const { bodyText, changeBody, normalizeBody, readBody } = await import('../src/looks.js');

async function setup({ text = false, settings: extra = {} } = {}) {
    const storage = createStorage();
    const settings = { undoOnRegenerate: true, backupsPerBook: 20, ...extra };
    const lore = new LorebookService(storage, () => settings);
    const system = new SystemService(storage, lore, { random: () => 0.5 });
    const bestiary = new BestiaryService(system);
    const campaign = new CampaignService(system);
    const map = new MapService(storage, lore, system);
    const journal = new RunJournal(storage, { getChatId: () => st.context.getCurrentChatId() });
    system.journal = journal;
    const fs = new StudioFS(storage);
    const activity = new ActivityLog(storage);
    const rollback = new RollbackManager({ journal, fs, lore, system, campaign, bestiary, map, activity, getSettings: () => settings });
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs, lore, system, map, campaign, bestiary }), activity, getSettings: () => settings, ...(text ? { render: resultForModel } : {}) });
    await system.getDefinition();
    await bridge.registerAll();
    bridge.followRules(system);
    const call = (name, args = {}, runId = 'run-1') => agent.call(name, args, { runId });
    const state = new StatePrompt({ system, campaign, getSettings: () => settings });
    const player = async () => (await system.snapshot()).sheets[0];
    return { system, bridge, rollback, call, state, player, settings, activity, lore };
}

describe('tags e características', () => {
    beforeEach(installGlobals);

    test('listas em texto: vírgula decimal, repetidos, acrescentar e tirar', () => {
        assert.deepEqual(splitList('Elétrico, Vento;  elétrico \n1,80 m'), ['Elétrico', 'Vento', '1,80 m']);
        assert.deepEqual(changeTags(['Konoha', 'Genin'], '+Jonin, -genin'), ['Konoha', 'Jonin']);
        assert.deepEqual(changeTags(['Konoha'], '#Suna #x, Genin'), ['Suna #x', 'Genin']);
        assert.deepEqual(changeTags(['Konoha'], 'none'), []);
        const fields = [{ id: 'afinidades', name: 'Afinidades', description: '', options: ['Fogo'] }];
        let traits = changeTraits([], 'afinidades: Elétrico, Vento; Clã: Uchiha', fields);
        assert.equal(traitsText(traitsView(fields, traits)), 'Afinidades: Elétrico, Vento; Clã: Uchiha');
        traits = changeTraits(traits, 'Afinidades: +Fogo, -Vento; Clã: nenhum; Idade: 16', fields);
        assert.equal(traitsText(traitsView(fields, traits)), 'Afinidades: Elétrico, Fogo; Idade: 16');
        for (const input of [{ Afinidades: ['Água'] }, [{ name: 'Afinidades', values: ['Água'] }], [{ name: 'Afinidades', value: 'Água' }], '{"Afinidades": "Água"}', 'Afinidades: Água, Medo: altura']) {
            assert.match(traitsText(traitsView(fields, changeTraits(traits, input, fields))), /^Afinidades: Água; /, JSON.stringify(input));
        }
        assert.equal(changeTraits([], 'Afinidades: Água, Medo: altura', fields).length, 2);
        assert.throws(() => changeTraits([], 'Uchiha', fields), /Write it like/);
    });

    test('a IA preenche, filtra e vê no estado do jogo; o jogador também tem descrição', async () => {
        const { system, call, state, player } = await setup();
        await system.saveItem('traits', { name: 'Afinidades', description: 'Elementos do chakra', options: 'Fogo, Vento, Elétrico' });
        await call('sheet_update', { description: 'Um ninja teimoso.', personality: 'Falante.', secret: 'não pode', tags: 'Konoha, Genin', traits: 'Afinidades: Elétrico, Vento; Clã: Uchiha' });
        const sheet = await player();
        assert.deepEqual([sheet.profile.description, sheet.profile.secret, sheet.tags], ['Um ninja teimoso.', '', ['Konoha', 'Genin']]);
        assert.deepEqual(sheet.traits.map(trait => [trait.name, trait.values, trait.own]), [['Afinidades', ['Elétrico', 'Vento'], false], ['Clã', ['Uchiha'], true]]);

        await call('sheet_create', { name: 'Gaara', role: 'ally', tags: ['Suna'], traits: { Afinidades: ['Vento'] } });
        await call('sheet_create', { name: 'Zabuza', role: 'enemy', tags: 'Kiri' });
        assert.deepEqual((await call('sheet_list', { tag: '#konoha' })).sheets.map(item => item.name), ['Aria']);
        assert.deepEqual((await call('sheet_list', { tag: 'vento' })).sheets.map(item => item.name), ['Aria', 'Gaara']);
        assert.match(await state.build(), /Características: Aria: Konoha, Genin; Afinidades: Elétrico, Vento; Clã: Uchiha \| Gaara: Suna; Afinidades: Vento$/m);
        assert.doesNotMatch(await state.build(), /Kiri/, 'quem não está em cena não ocupa o prompt');
        await call('combat', { action: 'start', participants: ['Aria', 'Zabuza'] });
        assert.match(await state.build(), /Zabuza: Kiri/);
        const info = await call('system_info', { section: 'traits' });
        assert.deepEqual(info.characteristics, [{ name: 'Afinidades', description: 'Elementos do chakra', suggestions: 'Fogo, Vento, Elétrico' }]);
    });

    test('renomear a característica do sistema não perde os valores; trocar de sistema também não', async () => {
        const { system, player } = await setup();
        const field = await system.saveItem('traits', { name: 'Afinidade', options: '' });
        await system.updateSheet('player', { traits: 'Afinidade: Fogo' });
        await system.saveItem('traits', { id: field.id, name: 'Elementos', options: 'Fogo, Água' });
        assert.deepEqual((await player()).traits.map(trait => [trait.name, trait.values, trait.own]), [['Elementos', ['Fogo'], false]]);
        await system.library.create({ template: 'd20' });
        assert.deepEqual((await player()).traits.map(trait => [trait.values, trait.own]), [[['Fogo'], true]], 'vira só da ficha');
    });

    test('tags ativam lorebooks só quando ligado, sem entrar no prompt', async () => {
        const prompts = new Map();
        st.context.setExtensionPrompt = (key, value, position, depth, scan) => prompts.set(key, { value, position, scan });
        const { system, state, settings } = await setup();
        await system.updateSheet('player', { tags: 'Konoha', traits: 'Clã: Uchiha' });
        await state.refresh();
        assert.deepEqual(prompts.get(MARKS_PROMPT_KEY), { value: '', position: -1, scan: false });
        settings.marksLore = true;
        await state.refresh();
        assert.deepEqual(prompts.get(MARKS_PROMPT_KEY), { value: 'Konoha, Uchiha', position: -1, scan: true });
        settings.stateMarks = false;
        assert.doesNotMatch(await state.build(), /Uchiha/);
    });

    test('regenerar desfaz as marcas; o HTML escapa tudo', async () => {
        const { system, call, rollback, player } = await setup();
        await system.saveItem('traits', { name: '<b>x</b>', options: '"><img src=x>, ok' });
        await call('sheet_update', { tags: '<img src=x onerror=1>', traits: '"><i>: <u>oi</u>' }, 'run-7');
        const sheet = await player();
        const html = tagsHtml(sheet, ['<s>']) + traitsHtml(sheet, { adding: true }) + tagBadges(sheet);
        assert.doesNotMatch(html, /<img|<u>|<b>x|<s>|undefined|\[object/);
        await rollback.undo(['run-7'], 'teste');
        assert.deepEqual((await player()).tags, []);
    });

    test('gerar sistemas e NPCs com IA cuida das características', async () => {
        const { system } = await setup();
        const definition = checkSystemPlan({ name: 'Ninja', attributes: [{ name: 'Força' }], skills: [], traits: [{ name: 'Afinidades', description: 'chakra', options: ['Fogo', 'Vento'] }] });
        assert.deepEqual((definition.definition ?? definition).traits, [{ id: 'afinidades', name: 'Afinidades', description: 'chakra', options: ['Fogo', 'Vento'] }]);
        assert.deepEqual(planOfDefinition(definition.definition ?? definition).traits[0].options, ['Fogo', 'Vento']);
        assert.match(buildSystemMessages({ prompt: 'x' })[0].content, /"traits"/);
        await system.saveItem('traits', { name: 'Vila', options: 'Konoha, Suna' });
        const rules = await system.getDefinition();
        assert.match(buildCreatureMessages({ definition: rules, prompt: 'x' })[1].content, /Characteristics \("traits"\): Vila \(e\.g\. Konoha, Suna\)/);
        const { creatures } = creaturesFromPlan({ creatures: [{ name: 'Kiba', tags: ['Konoha'], traits: [{ name: 'Vila', values: ['Konoha'] }] }] }, rules);
        await system.createSheet(creatures[0]);
        const kiba = (await system.snapshot()).sheets.find(sheet => sheet.name === 'Kiba');
        assert.deepEqual([kiba.tags, traitsText(kiba.traits)], [['Konoha'], 'Vila: Konoha']);
    });
});

describe('aparência em partes', () => {
    beforeEach(installGlobals);

    test('a descrição fica como a pessoa escreveu; fichas da versão anterior continuam', () => {
        const text = 'Azul-escuro, 50cm; quase sempre preso, preso com fita.\n\nCheira a chuva.';
        assert.deepEqual(normalizeBody([{ name: '  Cabelo ', description: `  ${text}  ` }, { name: 'cabelo', description: 'x' }, { name: '' }, { name: 'Sardas' }]), [{ name: 'Cabelo', description: text }, { name: 'Sardas', description: '' }]);
        assert.deepEqual(normalizeBody([{ name: 'Olhos', details: ['verdes', 'puxados'] }, { name: 'Pele', details: [] }]), [{ name: 'Olhos', description: 'verdes, puxados' }, { name: 'Pele', description: '' }]);
        assert.equal(bodyText(normalizeBody([{ name: 'Cabelo', description: text }, { name: 'Sardas' }])), 'Cabelo: Azul-escuro, 50cm; quase sempre preso, preso com fita. Cheira a chuva; Sardas', 'para a IA, uma linha só');
        const long = [{ name: 'Cabelo', description: 'a'.repeat(900) }, { name: 'Olhos', description: 'verdes' }, { name: 'Roupa', description: 'b '.repeat(300) }];
        const short = bodyText(normalizeBody(long), { max: 400 });
        assert.ok(short.length <= 401, `${short.length}`);
        assert.match(short, /^Cabelo: a+…; Olhos: verdes; Roupa: [b ]+…$/, 'encurta as grandes e não perde nenhuma parte');
    });

    test('lê o que a IA manda, em qualquer formato', () => {
        const read = input => bodyText(changeBody([], input));
        for (const [input, expected] of [
            ['Cabelo: azul, 50 cm; Olhos: verdes', 'Cabelo: azul, 50 cm; Olhos: verdes'], ['Altura: 1,80 m, Peso: 70 kg', 'Altura: 1,80 m; Peso: 70 kg'],
            ['Cabelo: azul; com mechas brancas; Olhos: verdes', 'Cabelo: azul; com mechas brancas; Olhos: verdes'], ['Cabelo: azul; Olhos verdes; Sardas', 'Cabelo: azul; Olhos: verdes; Sardas'],
            ['Cabelo, azul, 50cm', 'Cabelo: azul, 50cm'], ['Cabelo azul, 50cm', 'Cabelo: azul, 50cm'], ['Mão direita, queimada', 'Mão direita: queimada'], ['Altura,1,80 m', 'Altura: 1,80 m'], ['  ', ''], [',,', ''],
            [{ Cabelo: 'azul' }, 'Cabelo: azul'], [[{ name: 'Cabelo', description: 'azul' }], 'Cabelo: azul'], [[{ part: 'Cabelo', details: ['azul', 'longo'] }], 'Cabelo: azul, longo'], [['Cabelo: azul'], 'Cabelo: azul'], ['{"Cabelo": ["azul"]}', 'Cabelo: azul'],
        ]) assert.equal(read(input), expected, JSON.stringify(input));
        assert.equal(bodyText(changeBody([{ name: 'Olhos', description: 'verdes.' }], 'Olhos: +roxos à noite')), 'Olhos: verdes, roxos à noite');
        assert.equal(bodyText(changeBody([{ name: 'Olhos', description: 'verdes, roxos à noite' }], 'olhos: +Roxos à noite')), 'Olhos: verdes, roxos à noite', 'não repete');
        assert.deepEqual(readBody(null), []);
    });

    test('a IA muda só o que cita, vê quem está em cena e o desfazer funciona', async () => {
        const { system, call, state, player, settings, rollback } = await setup();
        await system.updateSheet('player', { bodyList: [{ name: 'Cabelo', description: 'azul, 50cm' }, { name: 'Barba', description: 'rala' }, { name: 'Olhos', description: 'verdes' }] });
        await call('sheet_update', { body: 'Cabelo: curto, chamuscado; Barba: none; Olhos: +roxos à noite; Sardas' }, 'run-5');
        assert.equal(bodyText((await player()).body), 'Cabelo: curto, chamuscado; Olhos: verdes, roxos à noite; Sardas');
        assert.equal((await call('sheet_read')).body, 'Cabelo: curto, chamuscado; Olhos: verdes, roxos à noite; Sardas');
        await rollback.undo(['run-5'], 'teste');
        assert.equal(bodyText((await player()).body), 'Cabelo: azul, 50cm; Barba: rala; Olhos: verdes');

        await call('sheet_create', { name: 'Gaara', role: 'ally', corpo: 'Cabelo: ruivo; Marcas: 愛 na testa' });
        await call('sheet_create', { name: 'Zabuza', role: 'enemy', body: { Rosto: 'enfaixado' } });
        assert.match(await state.build(), /^Aparência: Aria \(Cabelo: azul, 50cm; Barba: rala; Olhos: verdes\); Gaara \(Cabelo: ruivo; Marcas: 愛 na testa\)$/m);
        assert.doesNotMatch(await state.build(), /enfaixado/, 'quem não está em cena não ocupa o prompt');
        await call('combat', { action: 'start', participants: ['Aria', 'Zabuza'] });
        assert.match(await state.build(), /Zabuza \(Rosto: enfaixado\)/);
        settings.stateLooks = false;
        assert.doesNotMatch(await state.build(), /Aparência/);
        await assert.rejects(call('sheet_update', { body: Array.from({ length: 41 }, (_, index) => `P${index}: x`).join('; ') }), /At most 40/);
    });

    test('ficha antiga abre sem partes; o texto vai para a IA; o HTML escapa tudo', async () => {
        const { call, system, player } = await setup({ text: true });
        const old = await player();
        assert.deepEqual(old.body, []);
        assert.match(looksHtml(old), /agst-look-empty/);
        assert.doesNotMatch(looksHtml(old), /look-split|<input|<textarea/, 'fechado não há campo de escrever');
        await call('sheet_update', { appearance: 'Alta e séria.' });
        assert.match(looksHtml(await player()), /look-split/);
        assert.match(looksHtml(await player()), /No geral[\s\S]*Alta e séria\./, 'o texto antigo vira um cartão');
        assert.equal(await call('sheet_update', { body: 'Cabelo: azul' }), 'Updated Aria: body.\nBody: Cabelo: azul');
        assert.match(await call('sheet_read'), /Appearance: Alta e séria\.\nBody: Cabelo: azul\n/);
        await system.updateSheet('player', { bodyList: [{ name: '<img src=x>', description: '"><u>oi</u>' }, { name: 'Olhos', description: 'verdes' }] });
        const sheet = await player();
        const forms = ['new', 'general', 0].map(index => looksHtml(sheet, { open: true, form: { index, name: '"><s>', description: '</textarea><i>' }, known: ['<i>', 'Cauda'] }));
        for (const html of [looksHtml(sheet), ...forms]) assert.doesNotMatch(html, /<img|<u>|<s>|<i>|undefined/);
        assert.match(forms[0], /<option value="Cauda">[\s\S]*Parte<\/span>[\s\S]*Descrição<\/span>/);
        assert.doesNotMatch(forms[0], /<option value="Olhos">/, 'não sugere o que a ficha já tem');
        assert.equal(forms[2].match(/data-sys-action="look-edit"/g).length, 2, 'o cartão em edição vira o formulário');
    });

    test('mexer com IA e criar NPCs com IA cuidam das partes', async () => {
        const { system } = await setup();
        await system.updateSheet('player', { body: 'Cabelo: azul; Barba: rala' });
        const { changes } = await system.previewSheetPlan('player', { body: [{ name: 'Cabelo', description: 'rosa, 30 cm' }, { name: 'Olhos', description: 'verdes' }, { name: 'Barba', action: 'remove' }] });
        assert.deepEqual(changes.map(change => change.rows.map(row => [row.title, row.before, row.after, row.removed || row.added])).flat(), [['Cabelo', 'azul', 'rosa, 30 cm', false], ['Olhos', '', 'verdes', true], ['Barba', 'rala', '', true]]);
        assert.equal((await system.previewSheetPlan('player', { body: { Cabelo: 'preto', Olhos: 'cinza' } })).changes.length, 2);
        const { creatures } = creaturesFromPlan({ creatures: [{ name: 'Ino', body: [{ name: 'Cabelo', description: 'loiro, longo' }] }] }, await system.getDefinition());
        await system.createSheet(creatures[0]);
        assert.equal(bodyText((await system.snapshot()).sheets.find(sheet => sheet.name === 'Ino').body), 'Cabelo: loiro, longo');
    });
});

describe('mexer na ficha com IA', () => {
    beforeEach(installGlobals);

    const plan = {
        type: 'ninja médica', description: 'Aprendiz de Tsunade.', secret: 'nada disso',
        tags: ['Konoha', 'Chunin'], traits: [{ name: 'Afinidades', values: ['Água'] }],
        attributes: [{ name: 'Inteligência', score: 16 }, { name: 'Sorte', score: 12 }, { name: 'Força', score: 10 }],
        skills: [{ name: 'Investigação', training: 'Veterano' }, { name: 'Percepção', training: 'Lendário' }],
        resources: [{ name: 'Mana', max: 25 }, { name: 'Vida', current: 4 }],
        abilities: [{ name: 'Palma Mística', description: 'Fecha feridas.', cost: 3, cost_resource: 'Mana', check: 'Medicina', effect: '2d6+2', effect_mode: 'heal' }, { action: 'update', name: 'Chute', cost: 2 }, { action: 'remove', name: 'Inexistente' }],
        items: [{ name: 'Kit médico', kind: 'tool' }, { action: 'remove', name: 'Pedra' }],
        conditions: [{ name: 'Focada', target: 'Investigação', value: 1, rounds: 3 }],
        money: 50,
    };

    test('a prévia mostra antes e depois sem gravar; o que não existe fica de fora com aviso', async () => {
        const { system, player } = await setup();
        await system.editAbility('player', { action: 'add', name: 'Chute', cost: 1, effect: '1d4', effectMode: 'damage', description: 'Rápido.' });
        await system.editItem('player', { name: 'Pedra' });
        const before = await player();
        const { changes, problems } = await system.previewSheetPlan('player', plan);
        assert.deepEqual({ ...await player(), updatedAt: null }, { ...before, updatedAt: null }, 'a prévia não grava');
        const rows = changes.flatMap(change => change.rows);
        const row = title => rows.find(item => item.title === title);
        assert.deepEqual([row('Inteligência').before, row('Inteligência').after], ['10', '16']);
        assert.deepEqual([row('Investigação').before, row('Investigação').after], ['sem treino', 'Veterano']);
        assert.deepEqual([row('Mana').before, row('Mana').after], ['10/10', '25/25'], 'cheio continua cheio');
        assert.equal(row('Vida').after, '4/10');
        assert.equal(row('Força'), undefined, 'igual ao que já era: não é mudança');
        assert.equal(row('Segredo'), undefined);
        assert.match(row('Palma Mística').after, /^3 Mana · cura 2d6\+2 · Fecha feridas\.$/);
        assert.match(row('Chute').after, /^2 Mana · dano 1d4 · Rápido\.$/, 'editar só muda o que veio');
        assert.equal(row('Pedra').removed, true);
        assert.match(problems.join('|'), /atributo "Sorte"/);
        assert.match(problems.join('|'), /teste "Medicina"/);
        assert.match(problems.join('|'), /nível de treinamento "Lendário"/);
        assert.match(problems.join('|'), /Inexistente: não está na ficha/);
    });

    test('aplica só o que foi escolhido, de uma vez, e desfaz', async () => {
        const { system, player } = await setup();
        await system.updateSheet('player', { notes: 'antes' });
        const original = await player();
        const { changes } = await system.previewSheetPlan('player', plan);
        const chosen = changes.filter(change => change.title !== 'Moedas');
        const { before, failed } = await system.applySheetPlan('player', chosen);
        assert.deepEqual(failed, []);
        const sheet = await player();
        assert.deepEqual([sheet.money, sheet.tags, sheet.profile.type, sheet.abilities[0].name, sheet.conditions[0].rounds], [0, ['Konoha', 'Chunin'], 'ninja médica', 'Palma Mística', 3]);
        await system.restoreSheet(before);
        assert.deepEqual({ ...await player(), updatedAt: null }, { ...original, updatedAt: null });
    });

    test('poder, transformações e nome repetido', async () => {
        const { system } = await setup();
        await system.applyPowerPreset('pdl');
        await system.createSheet({ name: 'Bulma' });
        const { changes } = await system.previewSheetPlan('Bulma', { name: 'Aria', power: [{ value: '1.500' }], transformations: [{ name: 'Traje', total: 'x3', description: 'Armadura.' }] });
        assert.deepEqual(changes.map(change => change.rows[0].after), ['Aria', '1.500', '×3 · Armadura.']);
        const { failed } = await system.applySheetPlan('Bulma', changes);
        assert.match(failed.join(), /já existe "Aria"/);
        const bulma = (await system.snapshot()).sheets.find(sheet => sheet.name === 'Bulma');
        assert.equal(bulma.power.total, 1500);
        assert.deepEqual(bulma.power.forms.filter(form => form.own).map(form => form.name), ['Traje']);
    });

    test('o pedido leva as regras, a ficha, o que está vazio e um exemplo que vale', async () => {
        const { system } = await setup();
        const data = await system.sheetForPlan('player');
        const [rules, request] = buildSheetMessages({ ...data, prompt: 'crie uma habilidade', persona: 'P', chat: 'C' });
        assert.match(rules.content, /Asked to create[\s\S]*"action": "add"/);
        assert.match(request.content, /# Current sheet\nAria \(player\)\nVida 10\/10/);
        assert.match(request.content, /Empty on the sheet: "type", "description", "personality", "goal", "body"[^\n]*"tags", "attributes" \(all still at 10\), "skills" \(none trained\), "abilities", "items"\n/);
        assert.match(request.content, /There is no power system/);
        assert.match(request.content, /# What the user wants\ncrie uma habilidade\n\nNow reply/, 'o pedido vem por último');
        assert.doesNotMatch(rules.content, /"secret"/);
        // O exemplo que a IA recebe tem que passar na nossa conferência.
        const example = JSON.parse(rules.content.split('\n').at(-1));
        const { changes, problems, reply } = await system.previewSheetPlan('player', example);
        assert.equal(changes[0].rows[0].title, 'Punho em Brasa');
        assert.deepEqual(problems, ['Faca velha: não está na ficha']);
        assert.match(reply, /^Criei/);
        await system.createSheet({ name: 'Bulma', tags: 'Capsule' });
        const npc = buildSheetMessages({ ...await system.sheetForPlan('Bulma'), prompt: 'x' });
        assert.match(npc[0].content, /"secret"/);
        assert.doesNotMatch(npc[1].content.split('Empty on the sheet')[1], /"tags"/);
    });

    test('resposta sem nada que sirva explica por quê', async () => {
        const { system } = await setup();
        await assert.rejects(system.previewSheetPlan('player', {}), /não propôs nenhuma mudança/);
        await assert.rejects(system.previewSheetPlan('player', { reply: 'Qual elemento?' }), /Ela disse: "Qual elemento\?"/);
        await assert.rejects(system.previewSheetPlan('player', { attributes: { Sorte: 3 } }), /Ficou de fora: atributo "Sorte" não existe nas suas regras/);
        await assert.rejects(system.previewSheetPlan('player', { transformations: [{ name: 'X', total: 'x2' }] }), /desligadas/);
        await assert.rejects(system.previewSheetPlan('player', []), /sem mudanças/);
    });

    test('a habilidade pedida é criada mesmo quando a IA erra o formato', async () => {
        const { system, player } = await setup();
        await system.editAbility('player', { action: 'add', name: 'Chute', description: 'Rápido.' });
        const wanted = { name: 'Rasengan', description: 'Esfera de chakra.', cost: { amount: 5, resource: 'Mana' }, effect: '2d6', mode: 'damage' };
        const ability = { name: 'Rasengan', description: 'Esfera de chakra.', cost: 5, cost_resource: 'Mana', effect: '2d6', effect_mode: 'damage' };
        const { name, ...rest } = ability;
        const shapes = {
            'como pedido': { abilities: [{ action: 'add', ...ability }] },
            'em skills': { skills: [ability] },
            'em skills, solta': { skills: ability },
            'sem lista': { abilities: ability },
            'pelo nome': { abilities: { Rasengan: rest } },
            'por ação': { abilities: { add: [ability] } },
            'solta na raiz': { reply: 'Pronto.', action: 'add', ...ability },
            'lista na raiz': [ability],
            'embrulhada': { reply: 'Pronto.', sheet: { abilities: [ability] } },
            'em changes': { changes: [{ section: 'abilities', action: 'create', ...ability }] },
            'em português': { habilidades: [{ nome: 'Rasengan', descrição: 'Esfera de chakra.', custo: '5 de Mana', efeito: '2d6', modo: 'dano' }] },
            'camelCase': { abilities: [{ name: 'Rasengan', description: 'Esfera de chakra.', cost: 5, costResource: 'Mana', effect: '2d6', effectMode: 'damage' }] },
            'custo em objeto': { abilities: [{ name: 'Rasengan', description: 'Esfera de chakra.', cost: { Mana: 5 }, damage: '2d6' }] },
            'atualizar o que não existe': { abilities: [{ action: 'update', ...ability }] },
            'em característica': { traits: [ability] },
        };
        for (const [title, plan] of Object.entries(shapes)) {
            const { changes, problems } = await system.previewSheetPlan('player', plan);
            assert.deepEqual([changes.length, changes[0].kind, changes[0].group, problems], [1, 'ability', 'Habilidades', []], title);
            const { before, failed } = await system.applySheetPlan('player', changes);
            assert.deepEqual(failed, [], title);
            const sheet = await player();
            assert.equal(sheet.name, 'Aria', `${title}: não renomeia o personagem`);
            assert.deepEqual(sheet.abilities.map(item => item.name), ['Chute', 'Rasengan'], title);
            const made = sheet.abilities[1];
            assert.deepEqual({ name: made.name, description: made.description, cost: { amount: made.cost.amount, resource: made.cost.resource }, effect: made.effect, mode: made.effectMode }, wanted, title);
            await system.restoreSheet(before);
        }
        const text = await system.previewSheetPlan('player', { abilities: ['Rasengan: Esfera de chakra.', 'Salto'] });
        assert.deepEqual(text.changes.map(change => [change.rows[0].title, change.rows[0].detail]), [['Rasengan', { facts: [], text: 'Esfera de chakra.' }], ['Salto', { facts: [], text: '' }]]);
        assert.deepEqual((await system.previewSheetPlan('player', { abilities: [ability] })).changes[0].rows[0].detail, { facts: ['5 Mana', 'dano 2d6'], text: 'Esfera de chakra.' });
    });

    test('perícia de verdade continua perícia; item solto, renomear e característica com descrição', async () => {
        const { system, player } = await setup();
        await system.editAbility('player', { action: 'add', name: 'Chute', cost: 2, description: 'Rápido.' });
        const plan = {
            skills: [{ name: 'Investigação', training: 'Treinado', description: 'Anos de prática.' }, { name: 'Ninjutsu', training: 'Treinado' }],
            abilities: [{ action: 'update', name: 'Chute', new_name: 'Chute Giratório' }], traits: [{ name: 'Visão noturna', description: 'Enxerga no escuro' }],
            items: { name: 'Katana', type: 'arma', damage: '1d10', alcance: 'corpo a corpo' }, appearance: { Cabelo: 'azul' },
        };
        const { changes, problems } = await system.previewSheetPlan('player', plan);
        assert.deepEqual(changes.map(change => change.group), ['Aparência', 'Características', 'Perícias', 'Habilidades', 'Itens']);
        assert.match(problems.join(), /^perícia "Ninjutsu" não existe nas suas regras \(dá para criar na aba Regras\)$/);
        const renamed = changes[3].rows[0];
        assert.deepEqual([renamed.oldTitle, renamed.title, renamed.before === renamed.after], ['Chute', 'Chute Giratório', true]);
        assert.deepEqual((await system.applySheetPlan('player', changes)).failed, []);
        const sheet = await player();
        assert.deepEqual([sheet.abilities.length, sheet.abilities[0].name, sheet.abilities[0].cost.amount], [1, 'Chute Giratório', 2]);
        assert.deepEqual([sheet.items[0].name, sheet.items[0].kind, sheet.items[0].damage, sheet.items[0].range], ['Katana', 'weapon', '1d10', 'corpo a corpo']);
        assert.deepEqual(sheet.traits.map(trait => [trait.name, trait.values]), [['Visão noturna', ['Enxerga no escuro']]]);
        assert.equal((await system.previewSheetPlan('player', { items: [{ quantidade: 2, nome: 'Corda' }] })).changes[0].rows[0].after.startsWith('×2'), true);
        assert.equal((await system.previewSheetPlan('player', { name: 'Tomoe', type: 'samurai' })).changes[0].rows[0].after, 'Tomoe', 'renomear o personagem ainda funciona');
    });
});

describe('JSON escrito por modelos', () => {
    const read = text => readAiJson(text);

    test('aceita texto em volta e erros comuns', () => {
        assert.deepEqual(read('Claro! {aqui} vai:\n```json\n{"a": [{"n": "X", "b": +2,},]}\n```\npronto').value, { a: [{ n: 'X', b: 2 }] });
        assert.deepEqual(read('<think>{"longe": 1, "daqui": 22222222}</think>\n{"b": 2}').value, { b: 2 });
        assert.deepEqual(read('[{"name": "X"}, {"name": "Y"}]').value, [{ name: 'X' }, { name: 'Y' }]);
        assert.deepEqual(read('{"a": "grita "Kai!" e some", "b": "1\n2"\n "c": "3"}').value, { a: 'grita "Kai!" e some', b: '1\n2', c: '3' });
        assert.deepEqual(read("{nome: 'X', custo: 5, // caro\n efeito: null}").value, { nome: 'X', custo: 5, efeito: null });
        assert.deepEqual(read({ a: 1 }), { value: { a: 1 }, truncated: false });
    });

    test('resposta cortada fica com o que chegou inteiro', () => {
        assert.deepEqual(read('{"abilities": [{"name": "A", "description": "ok"}, {"name": "B", "descri'), { value: { abilities: [{ name: 'A', description: 'ok' }] }, truncated: true });
        assert.deepEqual(read('{"abilities": [{"name": "A", "description": "co'), { value: { abilities: [] }, truncated: true });
        assert.throws(() => read(' '), /não respondeu nada/);
        assert.throws(() => read('não sei'), /não tem um JSON/);
    });

    test('JSON válido sai igual', () => {
        for (const value of [{ a: '1, 2} [x]', b: [], c: { d: [1, [2, { e: null }]], f: true } }, { t: 'é "x"\n\\ “q” // oi', n: -3.5 }, [{ x: '' }]]) {
            for (const space of [0, 2]) assert.deepEqual(read(JSON.stringify(value, null, space)).value, value);
        }
    });
});

describe('o que a IA lê', () => {
    beforeEach(installGlobals);

    test('as respostas vão em texto curto, sem perder o que importa', async () => {
        const { call } = await setup({ text: true });
        await call('sheet_update', { attributes: 'Força 16', tags: 'Konoha' });
        await call('sheet_item', { name: 'Espada', damage: '1d8+FOR', attack: 'Força', slot: 'Mão principal' });
        const created = await call('sheet_create', { name: 'Goblin', role: 'enemy', threat: 'weak', count: 2 });
        assert.match(created, /^Created Goblin 1, Goblin 2 \(all equal\)\. \(enemy, weak\)\nVida 5\/5/);
        const sheet = await call('sheet_read');
        assert.match(sheet, /^Aria \(player\)\nTags: Konoha\nVida 10\/10, Mana 10\/10\nDefesa 10 \(DC to hit\)/);
        assert.match(sheet, /Equipped: Mão principal: Espada \(weapon; attack Força; damage 1d8\+FOR\)/);
        assert.match(await call('system_roll', { check: 'Força', dc: 10 }), /^Aria — Força: SUCCESS.*\nMath: 1d20: 11 \+ 3 \(modificador de Força\) = 14$/s);
        assert.match(await call('item_use', { item: 'Espada', target: 'Goblin 1' }), /applied: Vida of Goblin 1 5 → 0\/5.*\nCheck: .*\nDice: 1d8 \(5\) \+ FOR \(\+3\) = 8$/s);
        assert.match(await call('sheet_list'), /^- Goblin 1 \(enemy, weak, DOWN\): Vida 0\/5/m);
        assert.match(await call('system_info'), /^Rules: [\s\S]*\nSkills \(attribute\):\n- Atletismo \(Força\): Escalar/);
        assert.match(await call('combat', { action: 'start', participants: ['Aria', 'Goblin 2'] }), /^Combat started, round 1\.[\s\S]*\nOrder: ▶ /);
        assert.match(await call('combat', { action: 'end' }), /^Combat ended after 1 round/);
        assert.match(await call('sheet_resource', { resource: 'Vida', delta: -3 }), /^Vida of Aria: 10 → 7\/10/);
    });

    test('todas as respostas de um jogo saem em texto, sem [object Object]', async () => {
        const { system, call, activity } = await setup({ text: true });
        await system.applyPowerPreset('pdl');
        await new Promise(resolve => setTimeout(resolve, 5)); // as ferramentas do poder ligam
        st.books.set('Livro', { entries: { 0: { uid: 0, comment: 'Lyra', key: ['Lyra'], keysecondary: [], content: 'Linha 1\nLinha 2', constant: false, disable: false, position: 4, depth: 2, order: 100, probability: 100, sticky: 3 } } });
        const steps = [
            ['studio_write', { path: 'a/b.md', content: 'um\ndois' }], ['studio_read', { path: 'a/b.md' }], ['studio_list', {}], ['studio_search', { query: 'dois' }], ['studio_edit', { path: 'a/b.md', old_string: 'um', new_string: 'uno' }],
            ['studio_make_folder', { path: 'c' }], ['studio_move', { from: 'a/b.md', to: 'c' }], ['studio_delete', { path: 'a' }],
            ['lorebook_list', {}], ['lorebook_read', { book: 'Livro' }], ['lorebook_read', { book: 'Livro', uids: [0] }], ['lorebook_search', { query: 'linha' }], ['lorebook_create_entry', { book: 'Livro', content: 'x', key: ['y'] }],
            ['lorebook_update_entry', { book: 'Livro', uid: 0, comment: 'L' }], ['lorebook_delete_entry', { book: 'Livro', uid: 1 }], ['lorebook_create_book', { name: 'Novo' }],
            ['sheet_create', { name: 'Kuririn', role: 'ally', power: '1.700' }], ['sheet_ability', { sheet: 'Kuririn', name: 'Kienzan', cost: 2, effect: '2d6', effect_mode: 'damage', fields: 'Alcance: 9 m' }],
            ['ability_use', { sheet: 'Kuririn', ability: 'Kienzan', target: 'Aria' }], ['sheet_condition', { sheet: 'player', name: 'Tonto', target: 'checks', value: -1 }], ['sheet_money', { delta: 9 }], ['sheet_rest', { sheet: 'party' }],
            ['transform', { sheet: 'Kuririn', form: 'Kaioken', effect: 'x3' }], ['bestiary', { action: 'save', sheet: 'Kuririn' }], ['bestiary', { action: 'list' }], ['bestiary', { action: 'read', creature: 'Kuririn' }], ['bestiary', { action: 'spawn', creature: 'Kuririn' }], ['bestiary', { action: 'remove', creature: 'Kuririn' }],
            ['map_create', { name: 'Reino', level: 'world' }], ['map_create', { name: 'Vila', parent: 'Reino', summary: 'S.', residents: 'Mira: taverneira', move_player_here: true }], ['map_look', {}], ['map_update', { place: 'Vila', type: 'cidade' }],
            ['map_create', { name: 'Praça', parent: 'Vila' }], ['map_connect', { to: 'Praça', description: 'rua' }], ['map_move', { to: 'Praça' }], ['map_search', { query: 'vila' }], ['map_delete', { place: 'Praça' }],
            ['quest', { action: 'create', title: 'Q', objectives: ['a', 'b'] }], ['quest', { action: 'update', quest: 'Q', complete_objectives: ['1'] }], ['quest', {}], ['game_time', { advance_hours: 2 }], ['roll_dice', { expression: '1d6' }],
            ['combat', {}], ['combat', { action: 'start', participants: ['Aria'] }], ['combat', { action: 'next' }], ['sheet_delete', { sheet: 'Kuririn' }],
        ];
        for (const [name, args] of steps) {
            const result = await call(name, args);
            assert.equal(typeof result, 'string', `${name} ${JSON.stringify(args)}`);
            assert.ok(result && !/\[object|undefined|NaN/.test(result), `${name}: ${result}`);
        }
        const { items = activity.items ?? [] } = activity;
        assert.ok(items.every(item => item.ok !== false));
        assert.match(await call('studio_read', { path: 'c/b.md' }), /^c\/b\.md \(2 lines\)\n---\nuno\ndois$/, 'o texto do arquivo vem igual');
        const entry = await call('lorebook_read', { book: 'Livro', uids: [0] });
        assert.match(entry, /#0 L\nkey: Lyra\nposition: 4 \(.*\)\ndepth: 2\nsticky: 3\ncontent:\nLinha 1\nLinha 2$/, 'só os campos fora do padrão');
    });

    test('se o resumo falhar, vai o objeto; texto genérico não some com listas vazias', () => {
        const broken = { entries: null };
        const warn = console.warn;
        console.warn = () => {};
        assert.equal(resultForModel('lorebook_read', {}, broken), broken);
        console.warn = warn;
        assert.equal(toText({ query: 'x', results: [], note: '' }), 'query: x\nresults: none');
    });

    test('nomes e dados colados ainda funcionam', async () => {
        const { system, call } = await setup();
        const view = { attributes: [{ name: 'Força', modifier: 2 }], skills: [], stats: [] };
        const roll = text => rollExpression(text, view, () => 4)?.total;
        for (const text of ['dado6+2', 'Rolagem dado6+2', 'Rolagem1d6+2', '1 d 6 + 2', 'Rolar: 1d6 +2', '1 dado de 6 + 2']) assert.equal(roll(text), 6, text);
        assert.equal(roll('2 dados de 6'), 8);
        assert.equal(roll('1d6+FORÇA'), 6);
        assert.equal(roll('d%'), 4);
        assert.equal(roll('atordoa o alvo'), undefined);
        await system.createSheet({ name: 'Capitão Voss' });
        assert.equal((await call('sheet_read', { sheet: 'CapitãoVoss' })).name, 'Capitão Voss');
        assert.equal((await call('system_roll', { check: 'TestedeFurtividade', dc: 5 })).check, 'Furtividade');
        const item = await call('sheet_item', { name: 'Lança', slot: 'MãoPrincipal' });
        assert.equal(item.item.location, 'Mão principal');
        await assert.rejects(call('system_roll', { check: 'Contraforça' }), /Unknown check/, 'parecido não basta');
    });
});
