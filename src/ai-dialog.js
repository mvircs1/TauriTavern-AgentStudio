// Janela "Criar com IA": escolhe lorebooks, modelo e pedido; mostra uma prévia; aplica se a pessoa quiser.

import { buildLoreContext, listConnectionProfiles, parseAiJson, requestFill } from './map-fill.js';
import { getSettings, saveSettings } from './settings-store.js';
import { openModal } from './ui.js';
import { errorMessage, escapeHtml, LOG_PREFIX } from './util.js';

/**
 * @param {{
 *   title: string, intro: string, placeholder: string,
 *   lore?: import('./lorebook.js').LorebookService|null, se vier, mostra a escolha de lorebooks
 *   extraFields?: string, HTML extra do formulário; os campos com data-ai="nome" chegam em buildMessages
 *   prompt?: string, pedido já escrito no campo
 *   defaultPrompt?: (extra: Record<string, any>) => string, o pedido usado se a pessoa não escrever nada
 *   buildMessages: (input: Record<string, any>) => Promise<object[]>|object[],
 *   check: (plan: any) => any, valida a resposta e devolve o que a prévia e o apply usam
 *   preview: (result: any) => string, HTML
 *   apply: (result: any, chosen: number[]) => Promise<void>,
 * }} options
 */
export async function openAiDialog({ title, intro, placeholder, lore = null, extraFields = '', prompt = '', defaultPrompt = () => '', buildMessages, check, preview, apply }) {
    const settings = getSettings();
    const books = lore ? await lore.bookNames().catch(() => []) : [];
    const active = lore ? await lore.activeBookNames().catch(() => new Set()) : new Set();
    const state = {
        view: 'form', error: null, result: null, controller: null,
        prompt, extra: {},
        books: books.map(name => ({ name, checked: active.has(name) })),
        profileId: settings.aiProfileId ?? '',
        maxTokens: settings.aiMaxTokens ?? 4096,
    };
    const profiles = listConnectionProfiles();

    const formHtml = () => `
        <p class="agst-muted">${escapeHtml(intro)}</p>
        ${state.error ? `<div class="agst-banner">${escapeHtml(state.error)}</div>` : ''}
        <label class="agst-field">O que você quer
            <textarea class="text_pole" data-ai="prompt" rows="4" placeholder="${escapeHtml(placeholder)}">${escapeHtml(state.prompt)}</textarea>
        </label>
        ${extraFields}
        ${state.books.length ? `
            <details class="agst-ai-books"${state.books.length <= 6 ? ' open' : ''}>
                <summary>Lorebooks de contexto <span class="agst-muted">(opcional)</span></summary>
                <div class="agst-fill-books">${state.books.map((book, index) => `<label class="checkbox_label"><input type="checkbox" data-ai-book="${index}"${book.checked ? ' checked' : ''}> <span>${escapeHtml(book.name)}</span></label>`).join('')}</div>
            </details>` : ''}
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
        <div class="agst-sys-form-actions">
            <button type="button" class="menu_button menu_button_icon" data-modal="generate"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Gerar</span></button>
            <button type="button" class="menu_button" data-modal="close">Cancelar</button>
        </div>`;

    const loadingHtml = () => `
        <div class="agst-empty"><i class="fa-solid fa-spinner fa-spin"></i>
            <p>Gerando…</p><p class="agst-muted">Modelos maiores podem levar um tempo.</p>
            <button type="button" class="menu_button" data-modal="back">Parar</button>
        </div>`;

    const previewHtml = () => `
        ${preview(state.result)}
        <div class="agst-sys-form-actions">
            <button type="button" class="menu_button menu_button_icon" data-modal="apply"><i class="fa-solid fa-check"></i><span>Aplicar</span></button>
            <button type="button" class="menu_button" data-modal="back">Voltar e ajustar</button>
            <button type="button" class="menu_button" data-modal="close">Descartar</button>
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

    const modal = openModal({
        title,
        icon: 'fa-wand-magic-sparkles',
        html: formHtml(),
        onClose: () => state.controller?.abort(),
        onAction: async (action, button, view) => {
            const show = name => {
                state.view = name;
                view.setHtml({ form: formHtml, loading: loadingHtml, preview: previewHtml }[name]());
                if (name !== 'form') return;
                // Os campos extras vêm prontos de quem chamou: devolve o que já estava escrito.
                for (const input of view.body.querySelectorAll('[data-ai]')) {
                    const value = state.extra[input.dataset.ai];
                    if (value === undefined) continue;
                    if (input.type === 'checkbox') input.checked = value;
                    else input.value = value;
                }
            };
            if (action === 'back') {
                state.controller?.abort();
                show('form');
                return;
            }
            if (action === 'generate') {
                read(view.body);
                const request = state.prompt.trim() || defaultPrompt(state.extra);
                if (!request) {
                    toastr.info('Escreva o que você quer.');
                    return;
                }
                const controller = new AbortController();
                state.controller = controller;
                state.error = null;
                show('loading');
                try {
                    const chosen = state.books.filter(book => book.checked).map(book => book.name);
                    const context = chosen.length ? await buildLoreContext(chosen) : { text: '' };
                    const messages = await buildMessages({ ...state.extra, prompt: request, lore: context.text });
                    const response = await requestFill(messages, { profileId: state.profileId, maxTokens: state.maxTokens, signal: controller.signal });
                    if (controller.signal.aborted) return;
                    state.result = await check(parseAiJson(response));
                    show('preview');
                } catch (error) {
                    if (controller.signal.aborted) return;
                    console.error(LOG_PREFIX, error);
                    const cause = error?.cause ? ` (${errorMessage(error.cause)})` : '';
                    state.error = `Não deu certo: ${errorMessage(error)}${cause}`;
                    show('form');
                }
                return;
            }
            if (action === 'apply') {
                const chosen = [...view.body.querySelectorAll('[data-ai-pick]')].filter(input => input.checked).map(input => Number(input.dataset.aiPick));
                await apply(state.result, chosen);
                view.close();
            }
        },
    });
    return modal;
}
