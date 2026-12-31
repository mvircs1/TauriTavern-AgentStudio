// Tags e características na ficha: o HTML (os cliques são tratados em system-panel.js).

import { bodyText, COMMON_PARTS, MAX_PARTS } from './looks.js';
import { escapeHtml, foldText } from './util.js';

const icon = (action, name, title, data = '') => `<button type="button" class="agst-icon-button" data-sys-action="${action}"${data} title="${title}"><i class="fa-solid ${name}"></i></button>`;

/** Etiquetas logo abaixo do nome. `known`: tags usadas em outras fichas, como sugestão. */
export function tagsHtml(sheet, known = []) {
    const mine = new Set(sheet.tags.map(foldText));
    return `
        <div class="agst-tags">
            ${sheet.tags.map(tag => `<span class="agst-tag">${escapeHtml(tag)}<button type="button" data-sys-action="tag-remove" data-tag="${escapeHtml(tag)}" title="Tirar ${escapeHtml(tag)}" aria-label="Tirar ${escapeHtml(tag)}"><i class="fa-solid fa-xmark"></i></button></span>`).join('')}
            <input type="text" class="text_pole agst-tag-input" data-sheet-field="tag-add" list="agst-known-tags" maxlength="200" placeholder="+ tag (Konoha, Genin…)" aria-label="Nova tag">
            <datalist id="agst-known-tags">${known.filter(tag => !mine.has(foldText(tag))).slice(0, 60).map(tag => `<option value="${escapeHtml(tag)}"></option>`).join('')}</datalist>
        </div>`;
}

export function traitsHtml(sheet, { adding = false } = {}) {
    const row = trait => {
        const has = new Set(trait.values.map(foldText));
        const name = escapeHtml(trait.name);
        return `
            <div class="agst-trait">
                <label title="${escapeHtml(trait.description)}"><b>${name}</b>
                    <input type="text" class="text_pole" data-sheet-field="trait" data-id="${name}" maxlength="2000" placeholder="${escapeHtml(trait.options.slice(0, 3).join(', ') || 'separe com vírgula')}" value="${escapeHtml(trait.values.join(', '))}">
                </label>
                ${trait.own ? icon('trait-delete', 'fa-trash-can', `Excluir ${name}`, ` data-trait="${name}"`) : ''}
                ${trait.options.length ? `<div class="agst-form-chips">${trait.options.map(option => `<button type="button" class="agst-form-chip agst-trait-option${has.has(foldText(option)) ? ' is-on' : ''}" data-sys-action="trait-option" data-trait="${name}" data-option="${escapeHtml(option)}" aria-pressed="${has.has(foldText(option))}">${escapeHtml(option)}</button>`).join('')}</div>` : ''}
            </div>`;
    };
    const form = `
        <div class="agst-sys-form" data-role="trait-form">
            <input type="text" class="text_pole" data-trait-field="name" maxlength="60" placeholder="Nome (ex.: Afinidades, Clã, Vila, Medo)">
            <input type="text" class="text_pole" data-trait-field="values" maxlength="2000" placeholder="Valores, separados por vírgula (ex.: Elétrico, Vento)">
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-sys-action="trait-save"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                <button type="button" class="menu_button" data-sys-action="trait-cancel">Cancelar</button>
            </div>
            <span class="agst-muted">Fica só nesta ficha. Para todas as fichas terem, crie em Regras → Características.</span>
        </div>`;
    return `
        <div class="agst-sys-section-head">
            <h5>Características</h5><span class="agst-spacer"></span>
            ${icon('trait-new', 'fa-plus', 'Nova característica')}
        </div>
        ${adding ? form : ''}
        ${sheet.traits.length ? `<div class="agst-traits">${sheet.traits.map(row).join('')}</div>` : adding ? '' : '<div class="agst-muted">Afinidades, clã, vila, medos… Toque em + para criar.</div>'}`;
}

/** Etiquetas de um cartão de NPC: tocar numa filtra a lista. */
export function tagBadges(sheet, max = 6) {
    return sheet.tags.slice(0, max).map(tag => `<button type="button" class="agst-badge agst-tag-badge" data-npc-action="filter-tag" data-tag="${escapeHtml(tag)}" title="Mostrar quem tem ${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join('');
}

/**
 * Aparência: "Cabelo, cor azul, 50cm" no campo do + vira uma parte com detalhes. Fechada, mostra um resumo.
 * @param {{ open?: boolean, draft?: string, known?: string[] }} [options] draft: texto já no campo; known: partes usadas em outras fichas
 */
export function looksHtml(sheet, { open = false, draft = '', known = [] } = {}) {
    const { appearance, description } = sheet.profile;
    const mine = new Set(sheet.body.map(part => foldText(part.name)));
    const seen = new Set();
    const ideas = [...COMMON_PARTS, ...known].filter(name => {
        const key = foldText(name);
        return !mine.has(key) && !seen.has(key) && seen.add(key);
    }).slice(0, 18);
    const row = (part, index) => `
        <div class="agst-look">
            <input type="text" class="text_pole agst-look-name" data-sheet-field="body-name" data-index="${index}" maxlength="60" aria-label="Parte" value="${escapeHtml(part.name)}">
            <input type="text" class="text_pole" data-sheet-field="body-details" data-index="${index}" maxlength="2000" placeholder="cor, tamanho, formato…" aria-label="Detalhes de ${escapeHtml(part.name)}" value="${escapeHtml(part.details.join(', '))}">
            ${icon('look-delete', 'fa-trash-can', `Excluir ${escapeHtml(part.name)}`, ` data-index="${index}"`)}
        </div>`;
    return `
        <div class="agst-looks">
            <details class="agst-npc-details" data-role="looks-details"${open ? ' open' : ''}>
                <summary>Aparência <span class="agst-muted">${escapeHtml(bodyText(sheet.body) || appearance || 'cabelo, olhos, altura, roupa…')}</span></summary>
                ${sheet.body.map(row).join('')}
                ${sheet.body.length < MAX_PARTS ? `
                <div class="agst-look">
                    <input type="text" class="text_pole" data-sheet-field="body-add" maxlength="2000" enterkeyhint="done" placeholder="Cabelo, cor azul, 50cm" aria-label="Nova parte da aparência" value="${escapeHtml(draft)}">
                    ${icon('look-add', 'fa-check', 'Adicionar')}
                </div>
                <div class="agst-form-chips">${ideas.map(name => `<button type="button" class="agst-form-chip agst-trait-option" data-sys-action="look-idea" data-name="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('')}</div>` : ''}
                ${!sheet.body.length && (appearance || description) ? '<button type="button" class="menu_button menu_button_icon agst-about" data-sys-action="look-split" title="A IA lê o texto que você já tem e monta as partes, com prévia"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Montar as partes a partir do texto</span></button>' : ''}
                <label class="agst-field">No geral
                    <textarea class="text_pole" data-sheet-field="profile" data-profile="appearance" rows="2" placeholder="A impressão que passa, em texto livre">${escapeHtml(appearance)}</textarea>
                </label>
            </details>
            ${icon('look-new', 'fa-plus', 'Nova parte da aparência')}
        </div>`;
}
