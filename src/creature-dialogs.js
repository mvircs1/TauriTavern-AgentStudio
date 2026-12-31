// Janelas de NPCs e criaturas usadas nas abas NPCs e Sistema: criar à mão, criar com IA e passar itens.

import { openAiDialog } from './ai-dialog.js';
import { ROLES, THREATS } from './creature.js';
import { buildCreatureMessages, creaturesFromPlan, creatureSummary } from './generate.js';
import { powerText } from './power.js';
import { bodyText, normalizeBody } from './looks.js';
import { lookFields, lookNames } from './sheet-marks.js';
import { openModal } from './ui.js';
import { escapeHtml } from './util.js';

const option = (value, label, selected) => `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;

export const roleOptions = current => Object.entries(ROLES).map(([id, role]) => option(id, role.label, id === current)).join('');
export const threatOptions = (current, empty = '(sem ameaça definida)') => option('', empty, !current)
    + Object.entries(THREATS).map(([id, threat]) => option(id, threat.label, id === current)).join('');

const destinationField = (attribute, destination, hasChat) => `
    <label>Onde criar
        <select class="text_pole" ${attribute}="destination">
            ${hasChat ? option('chat', 'Neste chat', destination === 'chat') : ''}
            ${option('bestiary', 'No bestiário (modelo reutilizável)', destination === 'bestiary' || !hasChat)}
        </select>
    </label>`;

/**
 * Formulário rápido de NPC/criatura.
 * @param {{ system: any, bestiary: any, destination?: 'chat'|'bestiary', hasChat: boolean, onDone: (ids: string[], destination: string) => any }} deps
 */
export function openCreatureForm({ system, bestiary, destination = 'chat', hasChat, onDone }) {
    openModal({
        title: 'Novo NPC ou criatura',
        icon: 'fa-user-plus',
        html: `
            <label class="agst-field">Nome <input type="text" class="text_pole" data-creature="name" maxlength="60" placeholder="ex.: Goblin, Mira, Guarda da Torre"></label>
            <div class="agst-ability-grid">
                <label>Papel <select class="text_pole" data-creature="role">${roleOptions('npc')}</select></label>
                <label>Ameaça <select class="text_pole" data-creature="threat">${threatOptions('', '(nenhuma: valores padrão)')}</select></label>
                <label>Tipo <input type="text" class="text_pole" data-creature="type" maxlength="80" placeholder="ferreiro, fera, morto-vivo…"></label>
                ${destinationField('data-creature', destination, hasChat)}
                <label data-role="count-field">Quantos <input type="number" class="text_pole" data-creature="count" min="1" max="20" value="1"></label>
            </div>
            <p class="agst-muted">A ameaça preenche atributos, Vida, defesa e um ataque, equilibrados para o seu sistema. Tudo é editável depois.</p>
            <label class="agst-field">Tags <input type="text" class="text_pole" data-creature="tags" maxlength="400" placeholder="Konoha, Genin… (opcional)"></label>
            <div class="agst-sys-section-head"><h5>Aparência</h5><span class="agst-spacer"></span>
                <button type="button" class="agst-icon-button" data-modal="look-new" title="Nova parte da aparência"><i class="fa-solid fa-plus"></i></button></div>
            ${lookNames()}
            <div class="agst-look-rows" data-role="looks"><p class="agst-muted">Toque em + para descrever cabelo, olhos, roupa…</p></div>
            <label class="agst-field">Personalidade <textarea class="text_pole" data-creature="personality" rows="2"></textarea></label>
            <label class="agst-field">O que quer <input type="text" class="text_pole" data-creature="goal" maxlength="600"></label>
            <label class="agst-field">Segredo <span class="agst-muted">(só o narrador sabe)</span> <textarea class="text_pole" data-creature="secret" rows="2"></textarea></label>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="create"><i class="fa-solid fa-check"></i><span>Criar</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onMount: modal => {
            const select = modal.body.querySelector('[data-creature="destination"]');
            const sync = () => { modal.body.querySelector('[data-role="count-field"]').hidden = select.value !== 'chat'; };
            select.addEventListener('change', sync);
            modal.body.addEventListener('keydown', event => {
                if (event.key !== 'Enter' || event.isComposing || !event.target.matches('[data-look="name"]')) return;
                event.preventDefault();
                event.target.closest('.agst-look-form').querySelector('[data-look="description"]').focus();
            });
            sync();
        },
        onAction: async (action, button, modal) => {
            if (action === 'look-new') {
                const row = document.createElement('div');
                row.className = 'agst-sys-form agst-look-form';
                row.innerHTML = `${lookFields()}<div class="agst-sys-form-actions"><span class="agst-spacer"></span><button type="button" class="agst-icon-button" data-modal="look-remove" title="Tirar esta parte"><i class="fa-solid fa-trash-can"></i></button></div>`;
                modal.body.querySelector('[data-role="looks"]').append(row);
                row.querySelector('[data-look="name"]').focus();
                return;
            }
            if (action === 'look-remove') {
                button.closest('.agst-look-form').remove();
                return;
            }
            const input = Object.fromEntries([...modal.body.querySelectorAll('[data-creature]')].map(field => [field.dataset.creature, field.value]));
            const looks = [...modal.body.querySelectorAll('.agst-look-form')].map(row => Object.fromEntries([...row.querySelectorAll('[data-look]')].map(field => [field.dataset.look, field.value])));
            if (looks.some(part => !part.name.trim() && part.description.trim())) {
                toastr.info('Uma parte da aparência está sem nome.');
                return;
            }
            input.body = looks.filter(part => part.name.trim());
            if (!input.name.trim()) {
                toastr.info('Escreva o nome.');
                return;
            }
            const { destination: where, count, ...values } = input;
            let ids;
            if (where === 'chat') {
                const created = await system.createSheet({ ...values, count: Number(count) || 1, rename: true });
                ids = [created.id];
            } else {
                ids = [(await bestiary.create(values)).id];
            }
            modal.close();
            await onDone(ids, where);
        },
    });
}

/** Gera NPCs/criaturas com um modelo de linguagem, com prévia e escolha antes de criar. */
export function openCreatureGenerator({ system, bestiary, lore, destination = 'chat', hasChat, onDone }) {
    // Escolhido no formulário; a prévia e o "Aplicar" usam o mesmo.
    let target = destination;
    return openAiDialog({
        title: 'Criar NPCs e criaturas com IA',
        intro: 'Descreva quem você quer. A IA usa os atributos, perícias e recursos do seu sistema; você vê tudo antes de criar.',
        placeholder: 'ex.: 3 moradores suspeitos de uma vila de pescadores, ou: um chefe morto-vivo e dois capangas',
        lore,
        extraFields: `
            <div class="agst-ability-grid">
                <label>Quantos <input type="number" class="text_pole" data-ai="count" min="1" max="12" value="3"></label>
                ${destinationField('data-ai', destination, hasChat)}
            </div>`,
        buildMessages: async ({ prompt, count, lore: text, destination: where }) => {
            const { definition, sheets } = await system.snapshot();
            const existing = where === 'bestiary' ? await bestiary.snapshot() : sheets;
            target = where ?? 'bestiary';
            return buildCreatureMessages({
                definition, prompt, lore: text,
                count: Math.min(12, Math.max(1, Number(count) || 3)),
                existing: existing.map(item => item.name),
                powers: sheets.filter(item => item.power?.set).slice(0, 20).map(item => `${item.name} ${powerText(item.power)}`),
            });
        },
        check: async plan => creaturesFromPlan(plan, await system.getDefinition()),
        preview: ({ creatures, problems }) => `
            <p class="agst-muted">Desmarque o que você não quer.</p>
            ${problems.length ? `<details class="agst-banner"><summary>${problems.length} ajuste(s) na resposta</summary>${problems.map(escapeHtml).join('<br>')}</details>` : ''}
            <div class="agst-ai-list">${creatures.map((creature, index) => `
                <label class="agst-ai-item">
                    <input type="checkbox" data-ai-pick="${index}" checked>
                    <span><b>${escapeHtml(creature.name)}</b> <span class="agst-muted">${escapeHtml(creatureSummary(creature))}</span>${(creature.tags ?? []).map(tag => `<span class="agst-badge">${escapeHtml(tag)}</span>`).join('')}
                        ${creature.appearance ? `<br>${escapeHtml(creature.appearance)}` : ''}
                        ${creature.body?.length ? `<br>${escapeHtml(bodyText(normalizeBody(creature.body)))}` : ''}
                        ${creature.personality ? `<br><span class="agst-muted">${escapeHtml(creature.personality)}</span>` : ''}</span>
                </label>`).join('')}</div>`,
        apply: async ({ creatures }, chosen) => {
            if (!chosen.length) throw new Error('Marque pelo menos um.');
            const ids = [];
            const failed = [];
            for (const index of chosen) {
                const creature = creatures[index];
                try {
                    const created = target === 'chat'
                        ? await system.createSheet({ ...creature, rename: true })
                        : await bestiary.create(creature);
                    ids.push(created.id);
                } catch (error) {
                    failed.push(`${creature.name}: ${error.message}`);
                }
            }
            if (failed.length) toastr.warning(failed.join('\n'), 'Não deu para criar');
            if (!ids.length) throw new Error('Nenhuma criatura foi criada.');
            toastr.success(`${ids.length} criada(s) ${target === 'chat' ? 'neste chat' : 'no bestiário'}.`);
            await onDone(ids, target);
        },
    });
}

/** Passar um item da ficha para outra. */
export function openGiveItem({ system, from, item, sheets, onDone }) {
    const others = sheets.filter(sheet => sheet.id !== from.id && sheet.location !== 'bestiary');
    if (!others.length) {
        toastr.info('Não há outra ficha neste chat para receber.');
        return;
    }
    openModal({
        title: `Dar ${item.name}`,
        icon: 'fa-hand-holding',
        html: `
            <div class="agst-ability-grid">
                <label>Para <select class="text_pole" data-give="to">${others.map(sheet => option(sheet.id, sheet.name)).join('')}</select></label>
                ${item.quantity > 1 ? `<label>Quantidade (de ${item.quantity}) <input type="number" class="text_pole" data-give="quantity" min="1" max="${item.quantity}" value="1"></label>` : ''}
            </div>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="give"><i class="fa-solid fa-hand-holding"></i><span>Dar</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onAction: async (action, button, modal) => {
            const field = name => modal.body.querySelector(`[data-give="${name}"]`)?.value;
            const result = await system.transferItems(from.id, field('to'), { item: item.id, quantity: field('quantity') ?? 1 });
            modal.close();
            toastr.success(result.summary);
            await onDone(result);
        },
    });
}
