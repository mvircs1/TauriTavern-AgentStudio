// Janela "Criar com IA": escolhe lorebooks, modelo e pedido; mostra uma prévia; aplica se a pessoa quiser.

import { readAiJson } from './ai-json.js';
import { buildLoreContext, listConnectionProfiles, requestFill } from './map-fill.js';
import { getSettings, saveSettings } from './settings-store.js';
import { openModal } from './ui.js';
import { errorMessage, escapeHtml, LOG_PREFIX } from './util.js';

const MAX_ANSWER = 6000;

/** Junta ao pedido o que já aconteceu: a proposta que a pessoa quer ajustar, ou a resposta que não serviu. */
function followUp([system, user], { plan = null, adjust = '', refused = [], failure = '', answer = '' }) {
    const parts = [];
    if (adjust) {
        parts.push(
            `# Your proposal so far (not applied yet)\n${JSON.stringify(plan)}`,
            refused.length ? `The user does not want these, leave them out: ${refused.join(', ')}.` : null,
            `# What to change in the proposal\n${adjust}\n\nReply with the WHOLE proposal again in the same format: make this change and keep the rest as it was.`,
        );
    }
    if (failure) {
        parts.push(`# Your last reply did not work\n${answer.slice(0, MAX_ANSWER)}\n\nProblem: ${failure}\n\nReply again. Follow the format exactly and do what the user asked.`);
    }
    return parts.length ? [system, { ...user, content: [user.content, ...parts.filter(Boolean)].join('\n\n') }] : [system, user];
}

/**
 * @param {{
 *   title: string, intro: string, placeholder: string,
 *   lore?: import('./lorebook.js').LorebookService|null, se vier, mostra a escolha de lorebooks
 *   suggestions?: { label: string, icon: string, text: string }[], atalhos que escrevem o começo do pedido
 *   extraFields?: string, HTML extra do formulário; os campos com data-ai="nome" chegam em buildMessages
 *   contextFields?: string, o mesmo, mas junto do modelo e dos lorebooks
 *   prompt?: string, pedido já escrito no campo
 *   buildMessages: (input: Record<string, any>) => Promise<object[]>|object[],
 *   check: (plan: any) => any, valida a resposta e devolve o que a prévia e o apply usam
 *   preview: (result: any) => string, HTML
 *   apply: (result: any, chosen: number[]) => Promise<void>,
 * }} options
 */
export async function openAiDialog({ title, intro, placeholder, lore = null, suggestions = [], extraFields = '', contextFields = '', prompt = '', buildMessages, check, preview, apply }) {
    const settings = getSettings();
    const books = lore ? await lore.bookNames().catch(() => []) : [];
    const active = lore ? await lore.activeBookNames().catch(() => new Set()) : new Set();
    const state = {
        view: 'form', error: null, controller: null, note: '',
        // A última proposta: o que a IA mandou, o que serviu dela e o que a pessoa desmarcou.
        plan: null, result: null, truncated: false, refused: new Set(), adjust: '',
        prompt, extra: {},
        books: books.map(name => ({ name, checked: active.has(name) })),
        profileId: settings.aiProfileId ?? '',
        maxTokens: settings.aiMaxTokens ?? 4096,
    };
    const profiles = listConnectionProfiles();
    const errorHtml = () => (state.error ? `<div class="agst-banner">${escapeHtml(state.error)}</div>` : '');
    const modelName = () => profiles.find(p => p.id === state.profileId)?.name ?? 'conexão atual';

    const formHtml = () => `
        <p class="agst-muted">${escapeHtml(intro)}</p>
        ${errorHtml()}
        <label class="agst-field">O que você quer
            <textarea class="text_pole agst-ai-prompt" data-ai="prompt" rows="4" placeholder="${escapeHtml(placeholder)}">${escapeHtml(state.prompt)}</textarea>
        </label>
        ${suggestions.length ? `<div class="agst-form-chips">${suggestions.map((item, index) => `<button type="button" class="agst-form-chip" data-modal="suggest" data-index="${index}"><i class="fa-solid ${item.icon}"></i> ${escapeHtml(item.label)}</button>`).join('')}</div>` : ''}
        ${extraFields}
        <details class="agst-ai-books">
            <summary>${state.books.length || contextFields ? 'Modelo e contexto' : 'Modelo'} <span class="agst-muted" data-role="ai-model">${escapeHtml(modelName())}</span></summary>
            <div class="agst-ability-grid">
                <label>Modelo / conexão
                    <select class="text_pole" data-ai="profileId">
                        <option value="">Conexão atual (a do narrador)</option>
                        ${profiles.map(p => `<option value="${escapeHtml(p.id)}"${p.id === state.profileId ? ' selected' : ''}>${escapeHtml(p.name)}${p.model ? ` · ${escapeHtml(p.model)}` : ''}</option>`).join('')}
                    </select>
                </label>
                <label>Máximo de tokens
                    <input type="number" class="text_pole" data-ai="maxTokens" min="512" max="64000" value="${state.maxTokens}">
                </label>
            </div>
            ${contextFields}
            ${state.books.length ? `
                <div class="agst-muted">Lorebooks que a IA lê</div>
                <div class="agst-fill-books">${state.books.map((book, index) => `<label class="checkbox_label"><input type="checkbox" data-ai-book="${index}"${book.checked ? ' checked' : ''}> <span>${escapeHtml(book.name)}</span></label>`).join('')}</div>` : ''}
        </details>
        <div class="agst-sys-form-actions">
            <button type="button" class="menu_button menu_button_icon" data-modal="generate"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Gerar</span></button>
            <button type="button" class="menu_button" data-modal="close">Cancelar</button>
        </div>`;

    const loadingHtml = () => `
        <div class="agst-empty"><i class="fa-solid fa-spinner fa-spin"></i>
            <p>${escapeHtml(state.note || 'Gerando…')}</p><p class="agst-muted">Modelos maiores podem levar um tempo.</p>
            <button type="button" class="menu_button" data-modal="stop">Parar</button>
        </div>`;

    const previewHtml = () => `
        ${errorHtml()}
        ${state.truncated ? '<div class="agst-banner">A resposta foi cortada no limite de tokens. Isto é o que chegou inteiro; para receber tudo, aumente o máximo de tokens.</div>' : ''}
        ${preview(state.result)}
        <label class="agst-field agst-ai-adjust">Quer mudar algo nesta proposta?
            <textarea class="text_pole" data-role="ai-adjust" rows="2" placeholder="ex.: mais forte, custando o dobro">${escapeHtml(state.adjust)}</textarea>
        </label>
        <div class="agst-sys-form-actions">
            <button type="button" class="menu_button menu_button_icon" data-modal="apply"><i class="fa-solid fa-check"></i><span>Aplicar</span></button>
            <button type="button" class="menu_button menu_button_icon" data-modal="adjust"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Pedir ajuste</span></button>
            <button type="button" class="menu_button" data-modal="back">Voltar</button>
        </div>`;

    const read = body => {
        for (const input of body.querySelectorAll('[data-ai-book]')) state.books[Number(input.dataset.aiBook)].checked = input.checked;
        for (const input of body.querySelectorAll('[data-ai]')) state.extra[input.dataset.ai] = input.type === 'checkbox' ? input.checked : input.value;
        state.prompt = state.extra.prompt ?? '';
        state.profileId = state.extra.profileId ?? '';
        state.maxTokens = Math.max(512, Math.min(64000, Number(state.extra.maxTokens) || 4096));
        settings.aiProfileId = state.profileId;
        settings.aiMaxTokens = state.maxTokens;
        saveSettings();
    };
    const picks = body => [...body.querySelectorAll('[data-ai-pick]')];

    const show = (view, name) => {
        state.view = name;
        view.setHtml({ form: formHtml, loading: loadingHtml, preview: previewHtml }[name]());
        // Os campos extras vêm prontos de quem chamou: devolve o que já estava escrito ou desmarcado.
        if (name === 'preview') for (const input of picks(view.body)) input.checked = !state.refused.has(input.dataset.aiPick);
        if (name !== 'form') return;
        for (const input of view.body.querySelectorAll('[data-ai]')) {
            const value = state.extra[input.dataset.ai];
            if (value === undefined) continue;
            if (input.type === 'checkbox') input.checked = value;
            else input.value = value;
        }
    };

    /** Pede, confere e mostra. Uma resposta que não serve volta para a IA uma vez, com o motivo. */
    const generate = async (view, { request, adjust = '', refused = [] }) => {
        const from = state.view;
        const controller = new AbortController();
        state.controller = controller;
        Object.assign(state, { error: null, note: '' });
        show(view, 'loading');
        try {
            const chosen = state.books.filter(book => book.checked).map(book => book.name);
            const context = chosen.length ? await buildLoreContext(chosen) : { text: '' };
            const messages = await buildMessages({ ...state.extra, prompt: request, lore: context.text });
            const before = { plan: state.plan, adjust, refused };
            let failure = '';
            let answer = '';
            for (let attempt = 1; ; attempt += 1) {
                answer = await requestFill(followUp(messages, { ...before, failure, answer }), { profileId: state.profileId, maxTokens: state.maxTokens, signal: controller.signal });
                if (controller.signal.aborted) return;
                let truncated = false;
                try {
                    const read = readAiJson(answer);
                    ({ truncated } = read);
                    const result = await check(read.value);
                    if (controller.signal.aborted) return;
                    Object.assign(state, { plan: read.value, result, truncated, refused: new Set(), adjust: '' });
                    show(view, 'preview');
                    return;
                } catch (error) {
                    if (controller.signal.aborted) return;
                    if (truncated) throw new Error('a resposta foi cortada no limite de tokens. Aumente o máximo de tokens em "Modelo e contexto".');
                    answer = typeof answer === 'string' ? answer.trim() : JSON.stringify(answer);
                    if (!answer) throw new Error(`${errorMessage(error)} Se o modelo pensa antes de responder, aumente o máximo de tokens; ou use outro modelo.`);
                    if (attempt === 2) throw error;
                    failure = errorMessage(error);
                    state.note = 'A primeira resposta não serviu. Pedindo de novo…';
                    show(view, 'loading');
                }
            }
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error(LOG_PREFIX, error);
            const cause = error?.cause ? ` (${errorMessage(error.cause)})` : '';
            state.error = `Não deu certo: ${errorMessage(error)}${cause}`;
            // Um ajuste que falha não perde a proposta anterior.
            show(view, from);
        }
    };

    const modal = openModal({
        title,
        icon: 'fa-wand-magic-sparkles',
        html: formHtml(),
        onClose: () => state.controller?.abort(),
        onAction: async (action, button, view) => {
            const { body } = view;
            if (action === 'suggest') {
                const field = body.querySelector('[data-ai="prompt"]');
                const { text } = suggestions[Number(button.dataset.index)];
                const written = field.value.trim();
                const untouched = !written || suggestions.some(item => item.text.trim() === written);
                field.value = untouched ? text : `${field.value.trimEnd()}\n${text}`;
                field.focus();
                field.setSelectionRange(field.value.length, field.value.length);
            } else if (action === 'stop') {
                state.controller?.abort();
                show(view, state.adjust ? 'preview' : 'form');
            } else if (action === 'back') {
                Object.assign(state, { error: null, adjust: '' });
                show(view, 'form');
            } else if (action === 'generate') {
                read(body);
                // Um atalho sem complemento ("Crie uma habilidade: ") já é um pedido.
                const request = state.prompt.trim().replace(/\s*:$/, '');
                if (!request) {
                    toastr.info('Escreva o que você quer.');
                    return;
                }
                state.adjust = '';
                await generate(view, { request });
            } else if (action === 'adjust') {
                const adjust = body.querySelector('[data-role="ai-adjust"]').value.trim();
                if (!adjust) {
                    toastr.info('Escreva o que mudar na proposta.');
                    body.querySelector('[data-role="ai-adjust"]').focus();
                    return;
                }
                const off = picks(body).filter(input => !input.checked);
                Object.assign(state, { adjust, refused: new Set(off.map(input => input.dataset.aiPick)) });
                await generate(view, { request: state.prompt.trim().replace(/\s*:$/, ''), adjust, refused: off.map(input => input.closest('label')?.querySelector('b')?.textContent).filter(Boolean) });
            } else if (action === 'apply') {
                await apply(state.result, picks(body).filter(input => input.checked).map(input => Number(input.dataset.aiPick)));
                view.close();
            }
        },
        onMount: ({ body }) => {
            body.addEventListener('change', event => {
                if (!event.target.matches('[data-ai="profileId"]')) return;
                state.profileId = event.target.value;
                body.querySelector('[data-role="ai-model"]').textContent = modelName();
            });
        },
    });
    const field = modal.body.querySelector('[data-ai="prompt"]');
    field.setSelectionRange(field.value.length, field.value.length);
    return modal;
}
