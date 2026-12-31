// Janela "Mexer na ficha com IA" e o texto pronto para a descrição (persona, lorebook ou card).

import { openAiDialog } from './ai-dialog.js';
import { buildSheetMessages } from './sheet-plan.js';
import { escapeHtml, foldText } from './util.js';

const MAX_MESSAGE = 1500;
/** O bastante para "crie a técnica que ela acabou de usar" fazer sentido. */
const DEFAULT_MESSAGES = 6;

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
    const title = row.oldTitle ? `<span class="agst-muted agst-ai-before">${escapeHtml(row.oldTitle)}</span> <b>${escapeHtml(row.title)}</b>` : `<b>${escapeHtml(row.title)}</b>`;
    if (row.removed) return `${title} <span class="agst-badge agst-badge-danger">sai</span> <span class="agst-muted">${escapeHtml(row.before)}</span>`;
    if (row.added && row.detail) {
        const { facts, text: about } = row.detail;
        return `${title} <span class="agst-badge agst-badge-accent">novo</span>${facts.length ? `<span class="agst-ai-facts">${facts.map(fact => `<span class="agst-badge">${escapeHtml(fact)}</span>`).join('')}</span>` : '<br>'}${escapeHtml(about)}`;
    }
    if (row.added) return `${title} <span class="agst-badge agst-badge-accent">novo</span> ${escapeHtml(row.after)}`;
    if (row.before === row.after) return title;
    if (!row.before) return `${title} ${text(row.after)}`;
    return `${row.before}${row.after}`.length > 90
        ? `${title}<br><span class="agst-muted agst-ai-before">${escapeHtml(row.before)}</span><br>${text(row.after)}`
        : `${title} <span class="agst-muted">${escapeHtml(row.before)}</span> → ${text(row.after)}`;
}

/** A proposta, separada por parte da ficha. */
function planHtml({ changes, problems, reply }) {
    const groups = new Map();
    changes.forEach((change, index) => groups.set(change.group, [...(groups.get(change.group) ?? []), { ...change, index }]));
    return `
        ${reply ? `<p class="agst-ai-reply"><i class="fa-solid fa-wand-magic-sparkles"></i> <span>${escapeHtml(reply)}</span></p>` : ''}
        <p class="agst-muted">${changes.length} ${changes.length === 1 ? 'mudança' : 'mudanças'}. Desmarque o que você não quer.</p>
        ${problems.length ? `<details class="agst-banner"><summary>${problems.length} coisa(s) ficaram de fora</summary>${problems.map(escapeHtml).join('<br>')}</details>` : ''}
        ${[...groups].map(([name, list]) => `
            <h5 class="agst-ai-group">${escapeHtml(name)}</h5>
            <div class="agst-ai-list">${list.map(change => `
                <label class="agst-ai-item">
                    <input type="checkbox" data-ai-pick="${change.index}" checked>
                    <span>${change.rows.map(rowHtml).join('<br>')}</span>
                </label>`).join('')}</div>`).join('')}`;
}

/** Atalhos: escrevem o começo do pedido. Dá para completar, juntar vários ou ignorar. */
const suggestionsFor = canTransform => [
    { label: 'Nova habilidade', icon: 'fa-bolt', text: 'Crie uma habilidade: ' },
    { label: 'Novo item', icon: 'fa-suitcase', text: 'Crie um item: ' },
    ...(canTransform ? [{ label: 'Nova transformação', icon: 'fa-fire', text: 'Crie uma transformação: ' }] : []),
    { label: 'Aparência', icon: 'fa-user-pen', text: 'Descreva a aparência, parte por parte: ' },
    { label: 'Completar o que falta', icon: 'fa-list-check', text: 'Complete tudo que está vazio na ficha, combinando com o que já existe.' },
    { label: 'Refazer a ficha', icon: 'fa-rotate', text: 'Refaça a ficha toda: ' },
];

/**
 * @param {{ system: any, lore: any, sheet: any, canTransform?: boolean, prompt?: string, onDone: (result: { before: any, count: number }) => any }} deps
 */
export function openSheetAssistant({ system, lore, sheet, canTransform = false, prompt = '', onDone }) {
    const hasAbout = sheet.location === 'player' || Boolean(sheet.link);
    return openAiDialog({
        title: `Mexer em ${sheet.name} com IA`,
        intro: 'Peça do seu jeito: criar, mudar, tirar, completar ou refazer, tudo junto se quiser. Você vê a proposta antes de salvar.',
        placeholder: 'ex.: crie um golpe de fogo que gaste 5 de Mana, aumente a Destreza e tire a faca velha',
        prompt,
        lore,
        suggestions: suggestionsFor(canTransform),
        contextFields: `
            <label class="agst-field">Últimas mensagens da história que a IA lê
                <input type="number" class="text_pole" data-ai="messages" min="0" max="50" value="${DEFAULT_MESSAGES}"></label>
            ${hasAbout ? `<label class="checkbox_label"><input type="checkbox" data-ai="about" checked> <span>Considerar ${sheet.location === 'player' ? 'a minha persona' : 'a entrada de lorebook'}</span></label>` : ''}`,
        buildMessages: async ({ prompt: request, messages, about, lore: text }) => buildSheetMessages({
            ...await system.sheetForPlan(sheet.id),
            prompt: request, lore: text,
            persona: about ? (await findAbout(sheet).catch(() => null))?.text.slice(0, 6000) ?? '' : '',
            chat: latestMessages(Math.min(50, Math.max(0, Math.trunc(Number(messages)) || 0))),
        }),
        check: plan => system.previewSheetPlan(sheet.id, plan),
        preview: planHtml,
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
