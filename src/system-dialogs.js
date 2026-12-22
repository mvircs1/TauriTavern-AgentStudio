// Janelas da biblioteca de sistemas (aba Sistema › Regras): novo sistema, criar com IA, importar, exportar.

import { openAiDialog } from './ai-dialog.js';
import { buildSystemMessages, checkSystemPlan, planOfDefinition } from './generate.js';
import { SYSTEM_TEMPLATES } from './system-templates.js';
import { askText, openModal, shareText } from './ui.js';
import { escapeHtml } from './util.js';

/** Novo sistema: escolhe um modelo pronto e o nome. */
export function openNewSystem({ library, onDone }) {
    openModal({
        title: 'Novo sistema',
        icon: 'fa-book-medical',
        html: `
            <label class="agst-field">Nome <input type="text" class="text_pole" data-role="system-name" maxlength="60" placeholder="(usa o nome do modelo)"></label>
            <div class="agst-template-list">${Object.entries(SYSTEM_TEMPLATES).map(([id, template], index) => `
                <label class="agst-template">
                    <input type="radio" name="agst-template" value="${id}"${index === 0 ? ' checked' : ''}>
                    <span><b>${escapeHtml(template.label)}</b><br><span class="agst-muted">${escapeHtml(template.description)}</span></span>
                </label>`).join('')}</div>
            <p class="agst-muted">É só o ponto de partida: tudo é editável. O sistema que você usa agora continua salvo.</p>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="create"><i class="fa-solid fa-check"></i><span>Criar e usar</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onAction: async (action, button, modal) => {
            const created = await library.create({
                name: modal.body.querySelector('[data-role="system-name"]').value.trim(),
                template: modal.body.querySelector('[name="agst-template"]:checked').value,
            });
            modal.close();
            toastr.success(`Sistema "${created.name}" criado e em uso.`);
            await onDone();
        },
    });
}

const names = list => list.map(item => escapeHtml(item.name)).join(', ') || '—';

/** Cria um sistema novo a partir de uma descrição ("D&D 5e", "igual ao meu, mas com Honra"...). */
export function openSystemGenerator({ system, onDone }) {
    return openAiDialog({
        title: 'Criar sistema com IA',
        intro: 'Descreva as regras ou diga um jogo conhecido. Vira um sistema novo na sua lista; o atual não muda.',
        placeholder: 'ex.: regras de Ordem Paranormal, ou: sobrevivência zumbi com Vida, Fome e Infecção',
        extraFields: '<label class="checkbox_label"><input type="checkbox" data-ai="useCurrent"> <span>Partir do meu sistema atual (adaptar em vez de criar do zero)</span></label>',
        buildMessages: async ({ prompt, useCurrent }) => buildSystemMessages({
            prompt,
            current: useCurrent ? planOfDefinition(await system.getDefinition()) : null,
        }),
        check: checkSystemPlan,
        preview: ({ name, definition }) => `
            <label class="agst-field">Nome <input type="text" class="text_pole" data-role="ai-system-name" maxlength="60" value="${escapeHtml(name)}"></label>
            <div class="agst-ai-summary">
                <div><b>Atributos</b> ${names(definition.attributes)}</div>
                <div><b>Perícias (${definition.skills.length})</b> ${names(definition.skills)}</div>
                <div><b>Treinamento</b> ${definition.trainingLevels.map(level => `${escapeHtml(level.name)} +${level.bonus}`).join(', ') || '—'}</div>
                <div><b>Recursos</b> ${definition.resources.map(item => `${escapeHtml(item.name)} ${item.defaultMax}`).join(', ')}</div>
                <div><b>Estatísticas</b> ${names(definition.stats)}</div>
                <div><b>Dados</b> ${definition.dice.countMode === 'attribute' ? 'valor do atributo × ' : definition.dice.fixedCount}d${definition.dice.sides}</div>
                ${definition.power.enabled ? `<div><b>${escapeHtml(definition.power.name)}</b> ${names(definition.power.fields)}</div>` : ''}
            </div>`,
        apply: async ({ name, plan }) => {
            const field = document.querySelector('[data-role="ai-system-name"]');
            const created = await system.library.create({ name: field?.value.trim() || name, plan });
            toastr.success(`Sistema "${created.name}" criado e em uso.`);
            await onDone();
        },
    });
}

export async function exportSystem({ library, id }) {
    const data = await library.exportSystem(id);
    shareText({
        title: `Exportar "${data.name}"`,
        hint: 'Guarde ou mande este texto para alguém: em "Importar", ele vira um sistema salvo.',
        text: JSON.stringify(data, null, 1),
        fileName: `sistema-${data.name.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'agent-studio'}.json`,
    });
}

export function importSystem({ library, onDone }) {
    askText({
        title: 'Importar sistema',
        hint: 'Escolha o arquivo exportado ou cole o texto. Ele entra na lista como um sistema novo; nada é sobrescrito.',
        onText: async text => {
            const created = await library.importSystem(text);
            toastr.success(`Sistema "${created.name}" importado e em uso.`);
            await onDone();
        },
    });
}

/** Descanso curto ou longo, de uma ficha ou do grupo. */
export function openRest({ system, activity, sheet, hasAllies, onDone }) {
    openModal({
        title: `Descanso de ${sheet.name}`,
        icon: 'fa-bed',
        html: `
            <p><b>Curto:</b> recupera metade do máximo de cada recurso.<br><b>Longo:</b> tudo volta ao máximo e as condições com duração acabam.</p>
            ${hasAllies ? '<label class="checkbox_label"><input type="checkbox" data-role="rest-party"> <span>O grupo todo descansa (jogador e aliados)</span></label>' : ''}
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button" data-modal="short">Curto</button>
                <button type="button" class="menu_button menu_button_icon" data-modal="long"><i class="fa-solid fa-bed"></i><span>Longo</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onAction: async (action, button, modal) => {
            const party = modal.body.querySelector('[data-role="rest-party"]')?.checked;
            const result = await system.rest(party ? 'party' : sheet.id, { kind: action });
            activity.add({ tool: 'ui_rest', ok: true, summary: result.summary });
            modal.close();
            toastr.success(result.summary);
            await onDone();
        },
    });
}
