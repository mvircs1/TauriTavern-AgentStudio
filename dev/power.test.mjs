// Sistema de poder: números, gráfico, transformações, níveis, o que a IA vê e o que ela pode mudar.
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
const { SystemService } = await import('../src/system.js');
const { BestiaryService } = await import('../src/bestiary.js');
const { CampaignService } = await import('../src/campaign.js');
const { StatePrompt } = await import('../src/state-prompt.js');
const { creaturesFromPlan, buildCreatureMessages, planOfDefinition } = await import('../src/generate.js');
const { definitionFromPlan } = await import('../src/system-definition.js');
const { formatPower, normalizePower, parsePowerNumber, POWER_PRESETS, powerForAi, powerLabel } = await import('../src/power.js');
const { radarSvg, sheetPowerHtml, powerTabHtml } = await import('../src/power-panel.js');

async function setup() {
    const storage = createStorage();
    const settings = { studioTools: true, loreReadTools: true, loreWriteTools: true, systemTools: true, mapTools: true, campaignTools: true, backupsPerBook: 20 };
    const lore = new LorebookService(storage, () => settings);
    const system = new SystemService(storage, lore);
    const bestiary = new BestiaryService(system);
    const campaign = new CampaignService(system);
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs: new StudioFS(storage), lore, system, campaign, bestiary }), activity: new ActivityLog(storage), getSettings: () => settings });
    await bridge.registerAll();
    const call = (name, args = {}) => agent.call(name, args, { runId: 'run-1' });
    const prompt = () => new StatePrompt({ system, campaign, getSettings: () => ({}) }).build();
    return { system, bestiary, campaign, call, prompt };
}

describe('sistema de poder', () => {
    beforeEach(installGlobals);

    test('lê e mostra números do jeito que as pessoas escrevem', () => {
        const cases = { '9.000': 9000, '9,000': 9000, '4,5': 4.5, '4.5': 4.5, '1.234.567': 1234567, '1.234,5': 1234.5, '9k': 9000, '1,5 milhão': 1.5e6, '150 000': 150000, '2 bi': 2e9, '': null, abc: null, '3 maçãs': null };
        for (const [text, expected] of Object.entries(cases)) assert.equal(parsePowerNumber(text), expected, text);
        assert.equal(formatPower(9000), '9.000');
        assert.equal(formatPower(4.5), '4,5');
        assert.equal(powerForAi(9000), '9000', 'a IA não vê "9.000", que poderia virar 9');
        assert.match(powerForAi(150e6), /^150000000 \(150 milhões\)$/);
    });

    test('vem desligado: nada aparece, e poder enviado pela IA é ignorado sem erro', async () => {
        const { system, call, prompt } = await setup();
        assert.equal((await system.getDefinition()).power.enabled, false);
        const sheet = await call('sheet_create', { name: 'Goku', power: [{ value: 9000 }] });
        assert.equal(sheet.power, undefined);
        assert.equal((await call('system_info')).power_system, undefined);
        assert.doesNotMatch(await prompt(), /poder/i);
        assert.equal(sheetPowerHtml((await system.snapshot()).sheets[0]), '');
    });

    test('PDL: a IA vê todos em ordem no estado do jogo, com nível e transformação', async () => {
        const { system, call, prompt } = await setup();
        await system.applyPowerPreset('pdl');
        await system.updateSheet('player', { power: [{ value: '8.000' }] });
        await call('sheet_create', { name: 'Vegeta', role: 'enemy', power: 18000 });
        await call('sheet_create', { name: 'Fazendeiro', power_level: '5' });
        let text = await prompt();
        assert.match(text, /Poder de Luta \(poder real, do mais forte ao mais fraco\): Vegeta: 18000 PDL \[Elite\]; Aria: 8000 PDL \[Guerreiro\]; Fazendeiro: 5 PDL \[Pessoa comum\]/);

        const kaioken = await call('sheet_update', { power_form: 'Kaioken', power_multiplier: 'x3' });
        assert.equal(kaioken.power, '24000 PDL [Elite] (Kaioken ×3, base 8000)');
        text = await prompt();
        assert.match(text, /: Aria: 24000 PDL \[Elite\] \(Kaioken ×3, base 8000\); Vegeta/);
        assert.equal((await call('sheet_update', { form: 'base' })).power, '8000 PDL [Guerreiro]');

        const list = await call('sheet_list');
        assert.equal(list.sheets.find(sheet => sheet.name === 'Vegeta').power, '18000 PDL [Elite]');
        const info = (await call('system_info', { section: 'power' })).power_system;
        assert.deepEqual([info.unit, info.tiers[3]], ['PDL', 'Elite: from 10000']);
    });

    test('texto da IA com separador de milhar não vira 9', async () => {
        const { system, call } = await setup();
        await system.applyPowerPreset('pdl');
        assert.match((await call('sheet_update', { power: [{ name: 'Poder de Luta', value: '9.000' }] })).power, /^9000 PDL/);
        assert.match((await call('sheet_update', { pdl: '150 mil' })).power, /^150000 PDL/);
        // "power" como nível de ameaça, do jeito antigo, continua valendo.
        const creature = await call('sheet_create', { name: 'Ogro', power: 'strong' });
        assert.equal(creature.threat, 'strong');
        assert.match(creature.power, /not set yet/);
    });

    test('gráfico 0 a 5: soma, total máximo, nível, escala respeitada e quem falta', async () => {
        const { system, call, prompt } = await setup();
        await system.applyPowerPreset('grafico');
        const sheet = await call('sheet_create', { name: 'Kakashi', role: 'ally', power: { Ninjutsu: 5, Taijutsu: 4.5, Genjutsu: 4, Inteligência: 5, Força: 3.5, Velocidade: 4.5, Estamina: 3, Selos: 5 } });
        assert.equal(sheet.power, '34.5/40 [Kage] {Ninjutsu 5, Taijutsu 4.5, Genjutsu 4, Inteligência 5, Força 3.5, Velocidade 4.5, Estamina 3, Selos 5}');
        await assert.rejects(call('sheet_update', { sheet: 'Kakashi', power: [{ name: 'Ninjutsu', value: 9 }] }), /"Ninjutsu" must be a number from 0 to 5/);
        await assert.rejects(call('sheet_update', { sheet: 'Kakashi', power: [{ name: 'Rasengan', value: 2 }] }), /Unknown power value "Rasengan"\. Use: Ninjutsu/);
        const text = await prompt();
        assert.match(text, /Dados ninja \(poder real, do mais forte ao mais fraco, valores de 0 a 5\): Kakashi: 34\.5\/40 \[Kage\] \{Ninjutsu 5/);
        assert.match(text, /Dados ninja ainda não definido: Aria/);

        const view = (await system.snapshot()).sheets.find(item => item.name === 'Kakashi');
        assert.equal(powerLabel(view.power), '34,5/40 · Kage');
        const svg = radarSvg(view.power);
        assert.equal((svg.match(/<text/g) ?? []).length, 8);
        assert.doesNotMatch(svg, /NaN|undefined/);
        assert.match(sheetPowerHtml(view), /<svg/);
    });

    test('totais: média, o maior, sem total; valor parcial não conta como zero', async () => {
        const { system } = await setup();
        const total = async mode => {
            await system.setPower({ enabled: true, name: 'X', total: mode, fields: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] });
            await system.updateSheet('player', { power: [{ name: 'A', value: 2 }, { name: 'B', value: 5 }, { name: 'C', value: '' }] });
            return (await system.snapshot()).sheets[0].power;
        };
        assert.equal((await total('sum')).total, 7);
        assert.equal((await total('average')).total, 3.5);
        assert.equal((await total('highest')).total, 5);
        const none = await total('none');
        assert.deepEqual([none.total, none.tier, powerLabel(none)], [null, null, 'A 2, B 5']);
    });

    test('renomear um valor mantém o número; trocar de sistema guarda e devolve', async () => {
        const { system } = await setup();
        const first = (await system.library.list()).activeId;
        const power = await system.applyPowerPreset('pdl');
        await system.updateSheet('player', { power: [{ value: 500 }] });
        await system.setPower({ ...power, fields: [{ ...power.fields[0], name: 'Ki' }] });
        assert.equal((await system.snapshot()).sheets[0].power.total, 500);

        await system.library.create({ template: 'ordem' });
        assert.equal((await system.snapshot()).sheets[0].power, null);
        await system.library.select(first);
        assert.equal((await system.snapshot()).sheets[0].power.total, 500);

        const exported = await system.library.exportSystem();
        await system.library.importSystem(JSON.stringify(exported));
        assert.equal((await system.getDefinition()).power.fields[0].name, 'Ki');
        await system.setPower({ ...power, enabled: false });
        assert.equal((await system.getDefinition()).power.fields.length, 1, 'desligar não apaga a configuração');
    });

    test('os modelos prontos são válidos e a tela monta com cada um; nomes estranhos são escapados', async () => {
        const { system } = await setup();
        for (const id of Object.keys(POWER_PRESETS)) {
            const power = await system.applyPowerPreset(id);
            assert.equal(power.enabled, true, id);
            assert.deepEqual(normalizePower(power), power, id);
            await system.updateSheet('player', { power: power.fields.map(field => ({ id: field.id, value: 1 })) });
            const html = powerTabHtml(await system.snapshot());
            assert.doesNotMatch(html, /undefined|NaN|\[object/, id);
        }
        await system.setPower({ enabled: true, name: '<img src=x>', fields: [{ name: '"><i x>' }, { name: 'B' }, { name: 'C' }], view: 'chart' });
        await system.updateSheet('player', { power: [{ name: 'B', value: 1 }] });
        const snapshot = await system.snapshot();
        assert.doesNotMatch(powerTabHtml(snapshot) + sheetPowerHtml(snapshot.sheets[0]), /<img|<i x>/);
    });

    test('IA que cria sistema e criaturas também cuida do poder', async () => {
        const { system } = await setup();
        const definition = definitionFromPlan({ name: 'Z', attributes: ['Força'], resources: ['Vida'], power: { name: 'Ki', unit: 'PDL', fields: ['Ki'], tiers: [{ name: 'Forte', min: '1.000' }] } });
        assert.deepEqual([definition.power.enabled, definition.power.tiers[0].min], [true, 1000]);
        assert.equal(definitionFromPlan(planOfDefinition(definition)).power.name, 'Ki');
        assert.equal(definitionFromPlan({ attributes: ['Força'] }).power.enabled, false);

        await system.applyPowerPreset('grafico');
        const rules = await system.getDefinition();
        assert.match(buildCreatureMessages({ definition: rules, prompt: 'ninjas', powers: ['Kakashi 34.5/40'] })[1].content, /Power system[\s\S]*Existing characters: Kakashi 34\.5\/40/);
        const { creatures, problems } = creaturesFromPlan({ creatures: [{ name: 'Zabuza', power: [{ name: 'Ninjutsu', value: 4.5 }, { name: 'Força', value: 99 }, { name: 'Espada', value: 1 }] }] }, rules);
        assert.deepEqual(creatures[0].power, [{ name: 'Ninjutsu', value: 4.5 }]);
        assert.equal(problems.length, 2);
        assert.match((await system.createSheet({ ...creatures[0], rename: true })).power, /^4\.5\/40/);
    });
});
