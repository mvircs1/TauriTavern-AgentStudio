// Janela "Mexer na ficha com IA" e o texto pronto para a descrição (persona, lorebook ou card).

import { openAiDialog } from './ai-dialog.js';
import { buildSheetMessages, PLAN_MODES } from './sheet-plan.js';
import { escapeHtml, foldText } from './util.js';

const MAX_MESSAGE = 1500;

/** Onde já existe um texto sobre esta pessoa: { from, text }, ou null. */
export async function findAbout(sheet) {
    const context = SillyTavern.getContext();
    const fill = value => {
        const text = String(value ?? '').trim();
        return text && typeof context.substituteParams === 'function' ? String(context.substituteParams(text)).trim() : text;
    };
    if (sheet.location === 'player') {
        const text = fill(context.powerUserSettings?.persona_description);
        return text ? { from: 'da sua persona', text } : null;
    }
    if (sheet.link) {
        const data = await context.loadWorldInfo(sheet.link.book);
        const text = fill(data?.entries?.[sheet.link.uid]?.content);
        if (text) return { from: 'da entrada de lorebook', text };
    }
    const card = (context.characters ?? []).find(item => foldText(item?.name) === foldText(sheet.name));
    const text = fill(card?.description);
    return text ? { from: 'do card', text } : null;
}

function latestMessages(count) {
    if (!count) return '';
    const { chat = [] } = SillyTavern.getContext();
    return chat.filter(message => message?.mes && !message.is_system).slice(-count)
        .map(message => `${message.name}: ${String(message.mes).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE)}`).join('\n\n');
}

function rowHtml(row) {
    const text = value => escapeHtml(value || '(vazio)');
    const long = `${row.before}${row.after}`.length > 90;
    if (row.removed) return `<b>${escapeHtml(row.title)}</b> <span class="agst-badge agst-badge-danger">sai</span> <span class="agst-muted">${escapeHtml(row.before)}</span>`;
    if (row.added) return `<b>${escapeHtml(row.title)}</b> <span class="agst-badge agst-badge-accent">novo</span> ${escapeHtml(row.after)}`;
    return long
        ? `<b>${escapeHtml(row.title)}</b>${row.before ? `<br><span class="agst-muted agst-ai-before">${escapeHtml(row.before)}</span>` : ''}<br>${text(row.after)}`
        : `<b>${escapeHtml(row.title)}</b> <span class="agst-muted">${text(row.before)}</span> → ${text(row.after)}`;
}

/**
 * @param {{ system: any, lore: any, sheet: any, prompt?: string, onDone: (result: { before: any, count: number }) => any }} deps
 */
export function openSheetAssistant({ system, lore, sheet, prompt = '', onDone }) {
    const hasAbout = sheet.location === 'player' || Boolean(sheet.link);
    return openAiDialog({
        title: `Mexer em ${sheet.name} com IA`,
        intro: 'Diga o que você quer mudar na ficha. A IA segue as regras do seu sistema, e você escolhe o que aceitar antes de salvar.',
        placeholder: 'ex.: deixe com cara de ninja médico de Konoha: ótimo controle de chakra, fraco de perto, afinidade com água e duas técnicas de cura',
        // Completar a ficha não precisa de explicação.
        prompt,
        defaultPrompt: ({ mode }) => (mode === 'fill' ? 'Complete a ficha.' : ''),
        lore,
        extraFields: `
            <div class="agst-ability-grid">
                <label>O que fazer <select class="text_pole" data-ai="mode">${Object.entries(PLAN_MODES).map(([id, mode]) => `<option value="${id}">${escapeHtml(mode.label)}</option>`).join('')}</select></label>
                <label>Ler as últimas mensagens <input type="number" class="text_pole" data-ai="messages" min="0" max="50" value="0" title="Quantas mensagens do chat a IA lê antes de mudar a ficha"></label>
            </div>
            ${hasAbout ? `<label class="checkbox_label"><input type="checkbox" data-ai="about" checked> <span>Considerar ${sheet.location === 'player' ? 'a minha persona' : 'a entrada de lorebook'}</span></label>` : ''}`,
        buildMessages: async ({ prompt, mode, messages, about, lore: text }) => buildSheetMessages({
            ...await system.sheetForPlan(sheet.id),
            prompt, mode, lore: text,
            persona: about ? (await findAbout(sheet).catch(() => null))?.text.slice(0, 6000) ?? '' : '',
            chat: latestMessages(Math.min(50, Math.max(0, Math.trunc(Number(messages)) || 0))),
        }),
        check: plan => system.previewSheetPlan(sheet.id, plan),
        preview: ({ changes, problems }) => `
            <p class="agst-muted">${changes.length} ${changes.length === 1 ? 'mudança' : 'mudanças'}. Desmarque o que você não quer.</p>
            ${problems.length ? `<details class="agst-banner"><summary>${problems.length} coisa(s) ficaram de fora</summary>${problems.map(escapeHtml).join('<br>')}</details>` : ''}
            <div class="agst-ai-list">${changes.map((change, index) => `
                <label class="agst-ai-item">
                    <input type="checkbox" data-ai-pick="${index}" checked>
                    <span>${change.rows.map(rowHtml).join('<br>')}</span>
                </label>`).join('')}</div>`,
        apply: async ({ changes }, chosen) => {
            if (!chosen.length) throw new Error('Marque pelo menos uma mudança.');
            const { before, failed } = await system.applySheetPlan(sheet.id, chosen.map(index => changes[index]));
            if (failed.length) toastr.warning(failed.join('\n'), 'Não deu para aplicar');
            const count = chosen.length - failed.length;
            toastr.success(`${count} ${count === 1 ? 'mudança aplicada' : 'mudanças aplicadas'}. Dá para desfazer no alto da ficha.`);
            await onDone({ before, count });
        },
    });
}
