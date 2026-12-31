// Básicos da v0.9: dinheiro, descanso, rolagem livre, teste resistido, rolagem secreta, disposição de NPC
// e as rolagens do jogador que vão para a caixa de mensagem.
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
const { CampaignService } = await import('../src/campaign.js');
const { RollbackManager, RunJournal } = await import('../src/journal.js');
const { parseCheckArgs, rollLine } = await import('../src/chat-rolls.js');

function scripted(...values) {
    const queue = [...values];
    return () => ((queue.shift() ?? 10) - 0.5) / 20;
}

async function setup({ dice = [] } = {}) {
    const storage = createStorage();
    const settings = { studioTools: true, loreReadTools: true, loreWriteTools: true, systemTools: true, mapTools: true, campaignTools: true, undoOnRegenerate: true, backupsPerBook: 20 };
    const fs = new StudioFS(storage);
    const lore = new LorebookService(storage, () => settings);
    const activity = new ActivityLog(storage);
    const system = new SystemService(storage, lore, { random: scripted(...dice) });
    const campaign = new CampaignService(system);
    const journal = new RunJournal(storage, { getChatId: () => st.context.getCurrentChatId() });
    for (const service of [fs, lore, system, campaign]) service.journal = journal;
    new RollbackManager({ journal, fs, lore, system, campaign, activity, getSettings: () => settings }).install();
    const bridge = new AgentToolBridge({ definitions: buildToolDefinitions({ fs, lore, system, campaign }), activity, getSettings: () => settings });
    await bridge.registerAll();
    const call = (name, args, runId = 'run-1') => agent.call(name, args, { runId });
    return { system, call };
}

describe('básicos', () => {
    beforeEach(installGlobals);

    test('dinheiro: ganhar, gastar, pagar a outra ficha, recusar sem saldo, nome da moeda', async () => {
        const { call, system } = await setup();
        await call('sheet_create', { name: 'Ferreiro' });
        let result = await call('sheet_money', { gain: 50, reason: 'recompensa' });
        assert.equal(result.read_this, 'Aria: 0 → 50 Moedas (+50). Already applied.');
        result = await call('sheet_money', { sheet: 'Aria', amount: 30, to: 'Ferreiro', reason: 'espada' });
        assert.match(result.read_this, /Aria paid 30 Moedas to Ferreiro: Aria 50 → 20, Ferreiro 0 → 30/);
        await assert.rejects(call('sheet_money', { spend: 25 }), /Not enough money: Aria has 20 Moedas/);
        await system.setCurrency('Peças de Ouro');
        assert.equal((await call('sheet_read', {})).money, '20 Peças de Ouro');
        assert.equal((await call('sheet_list', {})).sheets.find(s => s.name === 'Ferreiro').money, '30 Peças de Ouro');
    });

    test('descanso curto recupera metade; longo enche tudo e acaba as condições com duração', async () => {
        const { call } = await setup();
        await call('sheet_resource', { resource: 'Vida', delta: -8 });
        await call('sheet_resource', { resource: 'Mana', delta: -10 });
        await call('sheet_condition', { name: 'Exausto', target: 'checks', value: -1, rounds: 5 });
        await call('sheet_condition', { name: 'Amaldiçoado' });
        const short = await call('sheet_rest', { kind: 'curto' });
        assert.deepEqual(short.sheets[0].recovered, ['Vida 2 → 7/10', 'Mana 0 → 5/10']);
        const long = await call('sheet_rest', { sheet: 'all' });
        assert.deepEqual(long.sheets[0], { sheet: 'Aria', recovered: ['Vida 7 → 10/10', 'Mana 5 → 10/10'], conditions_ended: ['Exausto'] });
        assert.deepEqual((await call('sheet_read', {})).conditions.map(c => c.name), ['Amaldiçoado']);
    });

    test('rolagem livre com ou sem ficha; expressão inválida explica o formato', async () => {
        const { call } = await setup({ dice: [7, 3, 18] });
        const damage = await call('roll_dice', { dice: '2d20+3', reason: 'queda' });
        assert.equal(damage.total, 13);
        assert.match(damage.read_this, /^queda: 2d20\+3 = 13 \(2d20 \(7\+3\) \+ 3 = 13\)\. This number is final/);
        await call('sheet_update', { attributes: [{ name: 'Força', score: 14 }] });
        const withSheet = await call('roll_dice', { expression: '1d20+FOR', sheet: 'Aria' });
        assert.equal(withSheet.total, 20);
        // Sem dizer de quem, os nomes de atributo são os da ficha do jogador.
        assert.match((await call('roll_dice', { expression: '1d8+FOR' })).read_this, /1d8\+FOR/);
        await assert.rejects(call('roll_dice', { expression: 'muito' }), /Invalid expression/);
    });

    test('teste resistido: o alvo rola a perícia dele e o empate fica com o alvo', async () => {
        const { call } = await setup({ dice: [12, 12, 15, 9] });
        await call('sheet_create', { name: 'Guarda' });
        const tie = await call('system_roll', { check: 'Furtividade', against: 'Guarda', against_check: 'Percepção' });
        assert.equal(tie.outcome, 'FAILURE', '12 contra 12: empate é do alvo');
        assert.match(tie.read_this, /vs Guarda's Percepção 12, opposed roll; a tie goes to Guarda/);
        assert.equal(tie.opposed_by.sheet, 'Guarda');
        const win = await call('system_roll', { check: 'Furtividade', target: 'Guarda', opposed_by: 'Percepção' });
        assert.deepEqual([win.outcome, win.margin], ['SUCCESS', 6]);
        assert.match(win.summary, /vs Percepção de Guarda \(1d20: 9 = 9\) → SUCESSO/);
    });

    test('rolagem secreta: a IA recebe o resultado com o aviso de não revelar', async () => {
        const { call } = await setup({ dice: [4] });
        const secret = await call('system_roll', { check: 'Percepção', dc: 15, hidden: true });
        assert.equal(secret.secret, true);
        assert.match(secret.read_this, /^SECRET ROLL \(only you, the narrator, know it.*FAILURE/);
        assert.match(secret.summary, /^\(secreto\)/);
    });

    test('disposição do NPC aparece na ficha e na lista', async () => {
        const { call } = await setup();
        await call('sheet_create', { name: 'Bento' });
        await call('sheet_update', { sheet: 'Bento', disposition: 'desconfiado' });
        assert.equal((await call('sheet_read', { sheet: 'Bento' })).attitude_to_player, 'desconfiado');
        assert.equal((await call('sheet_list', {})).sheets.find(s => s.name === 'Bento').attitude, 'desconfiado');
    });

    test('dinheiro também é desfeito ao regenerar', async () => {
        const { call } = await setup();
        await call('sheet_money', { delta: 40 }, 'run-0');
        await call('sheet_money', { delta: -15 }, 'run-A');
        st.context.chat.push({ is_user: false, mes: 'x', extra: { tauritavern: { agent: { runId: 'run-A' } } } });
        await st.context.eventSource.emit('generation_started', 'regenerate', {}, false);
        assert.equal((await call('sheet_read', {}, 'run-B')).money, '40 Moedas');
    });

    test('comandos /teste: perícia, CD e vantagem; linha que vai para o chat', () => {
        assert.deepEqual(parseCheckArgs('Furtividade 15'), { check: 'Furtividade', dc: 15, mode: 'normal' });
        assert.deepEqual(parseCheckArgs('Lidar com Animais vantagem'), { check: 'Lidar com Animais', dc: undefined, mode: 'advantage' });
        assert.deepEqual(parseCheckArgs('Atletismo desvantagem 12'), { check: 'Atletismo', dc: 12, mode: 'disadvantage' });
        assert.equal(rollLine({ summary: 'Furtividade de Aria: 1d20: 14 = 14' }), '[🎲 Furtividade de Aria: 1d20: 14 = 14]');
    });
});
