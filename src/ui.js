// Pequenos utilitários de interface compartilhados pelos painéis.

import { errorMessage, escapeHtml, LOG_PREFIX } from './util.js';

function context() {
    return SillyTavern.getContext();
}

export async function promptText(title, defaultValue = '', hint = '') {
    const { Popup } = context();
    if (Popup?.show?.input) {
        const value = await Popup.show.input(title, hint, defaultValue);
        return typeof value === 'string' ? value : null;
    }
    return window.prompt(hint ? `${title}\n${hint}` : title, defaultValue);
}

export async function confirmDialog(title, text) {
    const { Popup, POPUP_RESULT } = context();
    if (Popup?.show?.confirm) {
        const result = await Popup.show.confirm(title, text);
        return POPUP_RESULT ? result === POPUP_RESULT.AFFIRMATIVE : Boolean(result);
    }
    return window.confirm(text ? `${title}\n\n${text}` : title);
}

export function renderMarkdown(text) {
    const libs = globalThis.SillyTavern?.libs ?? {};
    if (libs.showdown?.Converter && libs.DOMPurify?.sanitize) {
        const converter = new libs.showdown.Converter({ tables: true, strikethrough: true, simpleLineBreaks: true });
        return libs.DOMPurify.sanitize(converter.makeHtml(text));
    }
    return `<pre>${escapeHtml(text)}</pre>`;
}

export function downloadText(fileName, text) {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Janela por cima do painel. Botões com data-modal="ação" chamam onAction; "close" fecha.
 * @param {{ title: string, icon?: string, html: string, onAction?: (action: string, button: HTMLElement, modal: any) => any, onMount?: (modal: any) => void, onClose?: () => void }} options
 */
export function openModal({ title, icon = '', html, onAction, onMount, onClose }) {
    const host = document.querySelector('.agst-overlay');
    const element = document.createElement('div');
    element.className = 'agst-modal';
    element.innerHTML = `
        <div class="agst-modal-box" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
            <header class="agst-modal-head">
                <h4>${icon ? `<i class="fa-solid ${icon}"></i> ` : ''}${escapeHtml(title)}</h4>
                <button type="button" class="agst-icon-button" data-modal="close" title="Fechar"><i class="fa-solid fa-xmark"></i></button>
            </header>
            <div class="agst-modal-body"></div>
        </div>`;
    const body = element.querySelector('.agst-modal-body');
    body.innerHTML = html;
    const previousFocus = document.activeElement;
    let open = true;
    const modal = {
        element,
        body,
        setHtml(next) {
            body.innerHTML = next;
            body.scrollTop = 0;
        },
        close() {
            if (!open) return;
            open = false;
            document.removeEventListener('keydown', onKey, true);
            element.remove();
            previousFocus?.focus?.();
            onClose?.();
        },
    };
    // Esc fecha só esta janela, não o painel inteiro.
    const onKey = event => {
        if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
        event.preventDefault();
        event.stopPropagation();
        modal.close();
    };
    document.addEventListener('keydown', onKey, true);
    element.addEventListener('click', async event => {
        const button = event.target.closest('[data-modal]');
        if (!button || button.disabled) return;
        if (button.dataset.modal === 'close') {
            modal.close();
            return;
        }
        // Trava o botão enquanto a ação roda: dois toques não criam duas coisas.
        button.disabled = true;
        try {
            await onAction?.(button.dataset.modal, button, modal);
        } catch (error) {
            console.error(LOG_PREFIX, error);
            toastr.error(errorMessage(error), 'Agent Studio');
        } finally {
            button.disabled = false;
        }
    });
    host.append(element);
    onMount?.(modal);
    const first = body.querySelector('input:not([type="checkbox"]), textarea, select');
    first?.focus();
    return modal;
}

/** Mostra um texto para copiar ou baixar (no celular, copiar costuma ser o caminho mais fácil). */
export function shareText({ title, hint, text, fileName }) {
    openModal({
        title,
        icon: 'fa-file-export',
        html: `
            <p class="agst-muted">${escapeHtml(hint)}</p>
            <textarea class="text_pole agst-share-text" rows="10" readonly>${escapeHtml(text)}</textarea>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="copy"><i class="fa-solid fa-copy"></i><span>Copiar</span></button>
                <button type="button" class="menu_button menu_button_icon" data-modal="download"><i class="fa-solid fa-download"></i><span>Baixar arquivo</span></button>
            </div>`,
        onAction: async (action, button, modal) => {
            if (action === 'download') {
                downloadText(fileName, text);
                return;
            }
            const area = modal.body.querySelector('textarea');
            area.select();
            try {
                await navigator.clipboard.writeText(text);
            } catch {
                document.execCommand('copy');
            }
            toastr.success('Copiado.');
        },
    });
}

/** Pede um texto colado ou um arquivo. `onText` recebe o conteúdo; se der erro, a janela continua aberta. */
export function askText({ title, hint, onText }) {
    openModal({
        title,
        icon: 'fa-file-import',
        html: `
            <p class="agst-muted">${escapeHtml(hint)}</p>
            <label class="agst-field">Arquivo <input type="file" class="text_pole" accept=".json,application/json,text/plain" data-role="file"></label>
            <label class="agst-field">ou cole o texto aqui
                <textarea class="text_pole agst-share-text" rows="8" data-role="text" placeholder="{ ... }"></textarea></label>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="import"><i class="fa-solid fa-check"></i><span>Importar</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onMount: modal => {
            const file = modal.body.querySelector('[data-role="file"]');
            file.addEventListener('change', async () => {
                if (file.files[0]) modal.body.querySelector('[data-role="text"]').value = await file.files[0].text();
            });
        },
        onAction: async (action, button, modal) => {
            const text = modal.body.querySelector('[data-role="text"]').value;
            if (!text.trim()) {
                toastr.info('Escolha um arquivo ou cole o texto.');
                return;
            }
            await onText(text);
            modal.close();
        },
    });
}
