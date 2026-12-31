// Transformações (criadas pelo usuário, da ficha ou improvisadas pela IA) e o peso do poder nos dados.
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
const { RunJournal, RollbackManager } = await import('../src/journal.js');
const { checkPowerPlan, buildPowerMessages } = await import('../src/generate.js');
const { normalizePower, normalizeSheetPower, powerView } = await import('../src/power.js');
const { changeNumber, formatEffect, formatPower, parseEffect, parsePowerNumber, powerForAi } = await import('../src/power-number.js');
const { powerTabHtml, radarSvg, sheetPowerHtml } = await import('../src/power-panel.js');

/** Espera a ponte ligar ou desligar as ferramentas depois de uma mudança nas regras. */
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

async function setup() {
    const storage = createStorage();
    const settings = { undoOnRegenerate: true, backupsPerBook: 20 };
    const lore = new LorebookService(storage, () => settings);
    const system = new SystemService(storage, lore);
    const bestiary = new BestiaryService(system);
    const campaign = new CampaignService(system);
    const journal = new RunJournal(storage, { getChatId: () => st.context.getCurrentChatId() });
    system.journal = journal;
    campaign.journal = journal;
    const fs = new StudioFS(storage);
    const activity = new ActivityLog(storage);
    const rollback = new RollbackManager({ journal, fs, lore, system, campaign, bestiary, activity, getSettings: () => settings });
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs, lore, system, campaign, bestiary }), activity, getSettings: () => settings });
    await system.getDefinition();
    await bridge.registerAll();
    bridge.followRules(system);
    const call = async (name, args = {}, runId = 'run-1') => {
        await settle();
        return agent.call(name, args, { runId });
    };
    const prompt = () => new StatePrompt({ system, campaign, getSettings: () => ({}) }).build();
    const player = async () => (await system.snapshot()).sheets[0];
    return { system, bridge, rollback, call, prompt, player };
}

/** Sistema de um número só, com a base do jogador em 1000 e sem os exemplos prontos. */
async function simple(options = {}) {
    const all = await setup();
    await all.system.setPower({ enabled: true, name: 'Ki', unit: 'PDL', fields: [{ name: 'Ki' }], forms: true, ...options });
    await all.system.updateSheet('player', { power: [{ value: 1000 }] });
    return all;
}

describe('números e efeitos', () => {
    test('lê efeitos escritos de vários jeitos', () => {
        const cases = {
            '×50': [50, 0], x50: [50, 0], '50x': [50, 0], '50 vezes': [50, 0], 50: [50, 0], '7,5': [7.5, 0], '*3': [3, 0],
            '+1000': [1, 1000], '-500': [1, -500], '+9 mil': [1, 9000], '+30%': [1.3, 0], '-20%': [0.8, 0], '150%': [1.5, 0], '÷2': [0.5, 0], '/4': [0.25, 0],
            'x2 +500': [2, 500], 'x2+500': [2, 500], '2x + 1,5 milhão': [2, 1.5e6], '×250.000': [250000, 0], x2000000: [2e6, 0],
        };
        for (const [text, [mul, add]] of Object.entries(cases)) {
            const effect = parseEffect(text);
            assert.ok(effect && Math.abs(effect.mul - mul) < 1e-9 && effect.add === add, `${text} → ${JSON.stringify(effect)}`);
        }
        assert.equal(parseEffect(''), null);
        assert.equal(parseEffect('x1'), null, 'não muda nada');
        for (const bad of ['muito', 'x', '/0', 'x2 forte']) assert.equal(parseEffect(bad), undefined, bad);
        assert.equal(formatEffect(parseEffect('x2 +500')), '×2 +500');
        assert.deepEqual(parseEffect(formatEffect({ mul: 1.25, add: -1500 })), { mul: 1.25, add: -1500 }, 'ida e volta');
    });

    test('números enormes têm nome, e mudanças relativas usam o valor atual', () => {
        assert.equal(formatPower(2.5e15), '2,5 quatrilhões');
        assert.equal(formatPower(1e21), '1 sextilhão');
        assert.equal(parsePowerNumber('3 quintilhões'), 3e18);
        assert.match(powerForAi(4e18), /quintilhões/);
        assert.deepEqual(['+500', '-10%', 'x2', '2x', '9000', '4,5'].map(raw => changeNumber(1000, raw)), [1500, 900, 2000, 2000, 9000, 4.5]);
        assert.equal(changeNumber(1000, 'forte'), undefined);
    });
});

describe('transformações criadas pelo usuário', () => {
    beforeEach(installGlobals);

    test('qualquer multiplicador, soma e nome; a IA só precisa dizer qual', async () => {
        const { system, call, prompt, player } = await simple();
        await system.saveForm({ name: 'Forma Demoníaca', total: '×7,5 +250', description: 'Chifres negros.' });
        await system.saveForm({ name: 'Deus', total: '×2.000.000' });
        const result = await call('transform', { form: 'forma demoniaca' });
        assert.equal(result.power, '7750 PDL (Forma Demoníaca ×7.5 +250, base 1000)');
        assert.match(result.summary, /Aria: Forma Demoníaca \(1\.000 → 7\.750 PDL\)/);
        assert.match(await prompt(), /Transformações \(ative com transform\): para todos: Forma Demoníaca ×7,5 \+250, Deus ×2\.000\.000/);
        assert.match((await call('transform', { form: 'Deus' })).power, /^2000000000 \(2 bilhões\) PDL/, 'troca, sem somar');
        await call('transform', { form: 'base' });
        assert.equal((await player()).power.total, 1000);

        // Editar a transformação muda quem já está nela.
        await call('transform', { form: 'Deus' });
        const deus = (await system.getDefinition()).power.formList.find(form => form.name === 'Deus');
        await system.saveForm({ ...deus, total: 'x3' });
        assert.equal((await player()).power.total, 3000);
        await system.removeForm(deus.id);
        assert.equal((await player()).power.total, 1000, 'excluída, volta ao normal');
    });

    test('mudança por valor passa do máximo, aparece no gráfico, e "sem total" também muda', async () => {
        const { system, call, player } = await setup();
        await system.applyPowerPreset('grafico');
        await call('sheet_update', { power: 'Ninjutsu 5, Taijutsu 3, Força 2' });
        await system.saveForm({ name: 'Portão da Morte', values: { taijutsu: '×2', forca: '+4' } });
        const result = await call('transform', { form: 'Portão da Morte' });
        assert.match(result.power, /^17\/40 .*\(Portão da Morte Taijutsu ×2, Força \+4, base 10\) \{Ninjutsu 5, Taijutsu 6, Força 6\}/);
        const svg = radarSvg((await player()).power);
        assert.match(svg, /agst-radar-base/, 'o gráfico mostra o antes e o depois');
        assert.doesNotMatch(svg, /NaN/);

        await system.setPower({ enabled: true, total: 'none', fields: [{ name: 'A' }, { name: 'B' }], forms: true, formList: [{ name: 'Dobro', total: 'x2' }] });
        await system.updateSheet('player', { power: [{ name: 'A', value: 3 }] });
        await call('transform', { form: 'Dobro' });
        assert.deepEqual((await player()).power.fields.map(field => field.now), [6, null]);
    });

    test('custo, manutenção por rodada, duração, bônus nos testes e consequência', async () => {
        const { system, call, player } = await simple();
        await system.saveForm({ name: 'Berserker', total: 'x4', resource: 'mana', cost: 3, upkeep: 4, bonuses: 'Força +2, todos os testes +1', after: { name: 'Exausto', value: -2, rounds: 3 } });
        await system.saveForm({ name: 'Clarão', total: 'x2', rounds: 1 });
        const entered = await call('transform', { form: 'Berserker' });
        assert.match(entered.read_this, /paid: Mana 10 → 7/);
        const roll = await call('system_roll', { check: 'Força', dc: 10 });
        assert.match(roll.math, /\+ 2 \(transformação\) \+ 1 \(transformação \(todos os testes\)\)/);

        await call('sheet_create', { name: 'Goblin' });
        await call('combat', { action: 'start', participants: ['Aria: 20', 'Goblin: 1'] });
        await call('combat', { action: 'next' });
        const second = await call('combat', { action: 'next' });
        assert.deepEqual(second.transformation_upkeep, ['Aria: Mana 7 → 3 (Berserker)']);
        await call('combat', { action: 'next' });
        const third = await call('combat', { action: 'next' });
        assert.deepEqual(third.transformations_ended, ['Aria left Berserker (faltou Mana)']);
        const sheet = await player();
        assert.equal(sheet.power.total, 1000);
        assert.deepEqual(sheet.conditions.map(item => [item.name, item.value, item.rounds]), [['Exausto', -2, 3]]);
        await assert.rejects(call('transform', { form: 'Berserker' }).then(() => call('transform', { form: 'base' })).then(() => call('transform', { form: 'Berserker' })), /Not enough Mana: Aria has 0/);

        await call('transform', { form: 'Clarão' });
        await call('combat', { action: 'next' });
        assert.deepEqual((await call('combat', { action: 'next' })).transformations_ended, ['Aria left Clarão (acabou o tempo)']);
    });

    test('liberar antes, poder mínimo, somar várias, e a IA proibida de inventar', async () => {
        const { system, call, player } = await simple({ unlockForms: true, improvise: false, stackForms: true, formList: [{ name: 'Fase 1', total: 'x2' }, { name: 'Fase 2', total: 'x3', min: 5000 }] });
        await assert.rejects(call('transform', { form: 'Fase 1' }), /has not unlocked "Fase 1"/);
        await call('transform', { form: 'Fase 1', action: 'liberar' });
        assert.equal((await player()).power.total, 1000, 'liberar não transforma');
        await call('transform', { form: 'Fase 2', action: 'unlock' });
        await assert.rejects(call('transform', { form: 'Fase 2' }), /needs a base power of 5000; Aria has 1000/);
        await assert.rejects(call('transform', { form: 'Fase 9', effect: 'x99' }), /not in the user's list/);
        await assert.rejects(call('sheet_create', { name: 'X', power: 10, power_form: 'Fase 9', power_multiplier: 9 }), /Unknown transformation/);
        await call('sheet_update', { power: '+9 mil' });
        assert.equal((await call('transform', { form: 'Fase 1 + Fase 2' })).form, 'Fase 1 + Fase 2');
        assert.equal((await player()).power.total, 60000);
        await call('transform', { form: 'Fase 1', action: 'leave' });
        assert.equal((await player()).power.total, 30000);
    });

    test('efeito variável, forma só do personagem, nome parecido não se confunde', async () => {
        const { system, call, player } = await simple({ formList: [{ name: 'Kaioken', total: 'x2', variable: true }, { name: 'Super Saiyajin', total: 'x50' }] });
        assert.match((await call('transform', { form: 'Kaioken', effect: 'x10' })).power, /^10000 PDL \(Kaioken ×10/);
        assert.match((await call('transform', { form: 'Kaioken', effect: 20 })).power, /Kaioken ×20/);
        await call('transform', { form: 'base' });
        assert.match((await call('transform', { form: 'Kaioken' })).power, /Kaioken ×2,/, 'sem dizer, vale o padrão');

        await assert.rejects(call('transform', { form: 'Super Saiyajin 4' }), /not a known transformation[\s\S]*pass "effect"/);
        assert.match((await call('transform', { form: 'Super Saiyajin 4', effect: 'x4000' })).power, /Super Saiyajin 4 ×4000/);
        const ignored = await call('transform', { form: 'Super Saiyajin', effect: 'x9' });
        assert.match(ignored.power, /Super Saiyajin ×50/);
        assert.match(ignored.note, /defined by the user's rules/);
        const sheet = await player();
        assert.deepEqual(sheet.power.forms.filter(form => form.own).map(form => form.name), ['Super Saiyajin 4']);

        await call('sheet_create', { name: 'Gohan', power: 500 });
        await system.saveForm({ name: 'Fera', total: 'x100' }, { sheet: 'Gohan' });
        await call('transform', { sheet: 'Gohan', form: 'Fera' });
        await assert.rejects(call('transform', { form: 'Fera' }), /not a known transformation of Aria/);
    });

    test('erros do formulário explicam o que está errado; nomes repetidos não passam', async () => {
        const { system } = await simple({ formList: [{ name: 'Fase 1', total: 'x2' }] });
        await assert.rejects(system.saveForm({ name: 'A', total: 'muito' }), /Não entendi "muito" em poder total/);
        await assert.rejects(system.saveForm({ name: 'A', bonuses: 'Voar +2' }), /"Voar" não é perícia/);
        await assert.rejects(system.saveForm({ name: 'A', bonuses: 'forte' }), /Não entendi os bônus/);
        await assert.rejects(system.saveForm({ name: 'fase 1' }), /Já existe/);
        await assert.rejects(system.saveForm({ name: ' ' }), /precisa de um nome/);
    });
});

describe('poder escondido, desfazer e fichas antigas', () => {
    beforeEach(installGlobals);

    test('quem esconde o poder: a IA sabe o real e o aparente', async () => {
        const { call, prompt } = await simple();
        assert.match((await call('sheet_update', { power_shown: '5' })).power, /^1000 PDL \(esconde: aparenta ter 5\)/);
        assert.match(await prompt(), /Aria: 1000 PDL \(esconde: aparenta ter 5\)/);
        await call('sheet_update', { power: '+10%' });
        assert.equal((await call('sheet_update', { power_shown: 'none' })).power, '1100 PDL');
        await assert.rejects(call('sheet_update', { power_shown: 'fraco' }), /must be a number/);
    });

    test('regenerar desfaz a transformação, o custo e a forma criada', async () => {
        const { rollback, call, player } = await simple({ formList: [{ name: 'Fase 1', total: 'x2', cost: 5, resource: 'mana' }] });
        await call('transform', { form: 'Fase 1' }, 'run-9');
        await call('transform', { form: 'Nova', effect: 'x9' }, 'run-9');
        assert.equal((await player()).power.total, 9000);
        await rollback.undo(['run-9'], 'teste');
        const sheet = await player();
        assert.deepEqual([sheet.power.total, sheet.power.forms.length, sheet.resources[1].current], [1000, 1, 10]);
    });

    test('forma e multiplicador da 0.12 viram uma transformação da ficha', () => {
        const config = normalizePower({ enabled: true, fields: [{ id: 'ki', name: 'Ki' }], forms: true });
        const old = { values: { ki: 100 }, form: 'Super Saiyajin', multiplier: 50 };
        const view = powerView(config, old);
        assert.deepEqual([view.total, view.form, view.forms[0].own], [5000, 'Super Saiyajin', true]);
        const converted = normalizeSheetPower(old);
        assert.deepEqual(normalizeSheetPower(converted), converted, 'converter de novo não muda nada');
        assert.equal(powerView(config, { values: { ki: 100 }, multiplier: 3 }).total, 300, 'multiplicador sem nome também');
        assert.equal(powerView(config, { values: { ki: 100 }, form: '', multiplier: 1 }).active.length, 0);
    });

    test('trocar de modelo mantém as transformações que o usuário criou', async () => {
        const { system } = await setup();
        await system.applyPowerPreset('pdl');
        await system.saveForm({ name: 'Minha Forma', total: 'x13' });
        const power = await system.applyPowerPreset('soma');
        assert.deepEqual(power.formList.map(form => form.name), ['Minha Forma']);
    });
});

describe('peso do poder nos dados', () => {
    beforeEach(installGlobals);

    test('mais forte soma no teste e no dano; mais fraco sofre; desligado não muda nada', async () => {
        const { system, call } = await simple();
        await call('sheet_create', { name: 'Fraco', power: 100, resources: 'Vida 500' });
        await call('sheet_item', { name: 'Espada', damage: '10', attack: 'Força', slot: 'Mão principal' });
        assert.doesNotMatch((await call('system_roll', { check: 'Força', against: 'Fraco' })).math, /poder/);

        const { power } = await system.getDefinition();
        await system.setPower({ ...power, edge: { enabled: true, mode: 'ratio', steps: [{ from: 2, bonus: 3, damage: 1 }, { from: 10, bonus: 100, damage: 2.5 }] } });
        const strong = await call('system_roll', { check: 'Força', against: 'Fraco' });
        assert.match(strong.math, /\+ 100 \(poder 10× maior\)/);
        assert.match((await call('system_roll', { sheet: 'Fraco', check: 'Força', against: 'Aria' })).math, /- 100 \(poder 10× menor\)/);
        assert.match((await call('system_roll', { check: 'Força', against: 'Fraco', against_check: 'Força' })).math, /poder 10× maior/);
        assert.doesNotMatch((await call('system_roll', { check: 'Força', dc: 10 })).math, /poder/, 'sem alvo não pesa');

        const hit = await call('item_use', { item: 'Espada', target: 'Fraco' });
        if (hit.hit) {
            assert.equal(hit.applied.before - hit.applied.after, hit.damage.total);
            assert.match(hit.damage.detail, /poder 10× maior: ×2\.5/);
        }
        assert.match((await call('system_info', { section: 'power' })).power_system.power_in_rolls, /10x stronger = \+100 to the check, damage x2\.5/);
    });

    test('por diferença, para escalas pequenas', async () => {
        const { system, call } = await simple({ edge: { enabled: true, mode: 'difference', steps: [{ from: 5, bonus: 2 }] } });
        await system.updateSheet('player', { power: [{ value: 12 }] });
        await call('sheet_create', { name: 'Rival', power: 7 });
        assert.match((await call('system_roll', { check: 'Força', against: 'Rival' })).math, /\+ 2 \(poder 5 maior\)/);
    });
});

describe('ferramenta, telas e IA', () => {
    beforeEach(installGlobals);

    test('transform só fica ligada quando o sistema usa transformações', async () => {
        const { system, bridge, call } = await setup();
        const enabled = async () => {
            await settle();
            return agent.tools.get('extension/agent-studio:transform').enabled;
        };
        assert.equal(await enabled(), false);
        await system.applyPowerPreset('pdl');
        assert.equal(await enabled(), true);
        assert.match((await call('transform', { form: 'Super Saiyajin' })).read_this, /base power is not set yet/);
        await system.applyPowerPreset('recompensa');
        assert.equal(await enabled(), false);
        assert.equal(bridge.errors.length, 0);
    });

    test('as telas montam em todas as combinações, sem HTML solto', async () => {
        const { system, call } = await simple({ unlockForms: true, edge: { enabled: true } });
        await system.saveForm({ name: '<img src=x>', total: 'x2', description: '"><b>oi', cost: 1, resource: 'mana', after: { name: '<i>' } });
        await system.saveForm({ name: 'Própria', total: 'x3', variable: true }, { sheet: 'player' });
        await call('transform', { form: 'Própria' });
        const snapshot = await system.snapshot();
        const html = powerTabHtml(snapshot, system.formNames()) + sheetPowerHtml(snapshot.sheets[0]);
        assert.doesNotMatch(html, /<img|<b>oi|<i>|undefined|NaN|\[object/);
        assert.match(html, /custa 1 Mana/);
        assert.match(html, /form-unlock/);
        assert.match(html, /data-sheet-field="form-effect"/);
        assert.doesNotMatch(html, /multiplicam o poder \(Super Saiyajin ×50\)/, 'o exemplo que parecia um limite saiu');
    });

    test('IA cria transformações e sistemas de poder; o que não existe fica de fora', async () => {
        const { system, player } = await simple();
        const definition = await system.getDefinition();
        assert.match(buildPowerMessages({ definition, prompt: 'dragões', mode: 'forms' })[1].content, /Current power system[\s\S]*Ki/);
        const { forms, problems } = checkPowerPlan({ transformations: [
            { name: 'Escamas', total: 'x3', resource: 'Mana', cost: 2, bonuses: [{ target: 'Defesa', value: 2 }, { target: 'Voo', value: 1 }, { target: 'checks', value: 1 }], after: { name: '' } },
            { name: 'Dragão', total: 'enorme', values: { Garra: '+1' } },
        ] }, definition, 'forms');
        assert.deepEqual(forms.map(form => form.name), ['Escamas', 'Dragão']);
        assert.equal(problems.length, 3);
        assert.equal(await system.addForms(forms), 2);
        const escamas = (await player()).power.forms.find(form => form.name === 'Escamas');
        assert.equal(escamas.details, 'custa 2 Mana, Defesa +2, todos os testes +1');

        const plan = checkPowerPlan({ name: 'Selos', fields: [{ name: 'Selos', max: 9 }], tiers: [{ name: 'Marcado', min: 1 }], transformations: [{ name: 'Selo Aberto', total: 'x2' }] }, definition, 'power');
        await system.setPower({ ...plan.power, formList: plan.forms, forms: true });
        assert.equal((await system.getDefinition()).power.formList[0].name, 'Selo Aberto');
        assert.throws(() => checkPowerPlan({ transformations: [] }, definition, 'forms'), /sem transformações/);
    });
});
