// Tags e características na ficha: o HTML (os cliques são tratados em system-panel.js).

import { COMMON_PARTS, MAX_DESCRIPTION, MAX_NAME, MAX_PARTS } from './looks.js';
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

/** Um ícone para cada parte conhecida; as outras usam o último. */
const LOOK_ICONS = [
    [/^(cabelo|franja|barba|bigode|penteado)/, 'fa-scissors'], [/^(olho|olhar|visao)/, 'fa-eye'], [/^(altura|tamanho|estatura)/, 'fa-ruler-vertical'],
    [/^(corpo|fisico|porte|postura|peso|musculo)/, 'fa-person'], [/^(rosto|face|boca|sorriso|labio|nariz|expressao)/, 'fa-face-smile'], [/^pele/, 'fa-droplet'],
    [/^(roupa|traje|uniforme|armadura|capa|vestido|camisa|manto)/, 'fa-shirt'], [/^(calcado|bota|sapato|pe$|pes$|perna)/, 'fa-shoe-prints'], [/^(mao|braco|dedo|unha|garra)/, 'fa-hand'],
    [/^(marca|cicatriz|tatuagem|sarda|pinta|selo)/, 'fa-fingerprint'], [/^(acessorio|joia|anel|colar|brinco|bandana|oculos)/, 'fa-gem'], [/^(voz|fala|sotaque)/, 'fa-microphone'],
    [/^(cheiro|perfume)/, 'fa-spray-can-sparkles'], [/^(aura|energia|chakra)/, 'fa-wand-sparkles'], [/^(chifre|asa|cauda|rabo|orelha|presa)/, 'fa-paw'], [/./, 'fa-user-pen'],
];
const lookIcon = name => LOOK_ICONS.find(([pattern]) => pattern.test(foldText(name)))?.[1] ?? 'fa-user-pen';

/** Os dois campos de uma parte. Usado na ficha e na janela de novo NPC. */
export function lookFields({ name = '', description = '' } = {}, { fixedName = false } = {}) {
    return `
        <label class="agst-look-field"><span>Parte</span>
            <input type="text" class="text_pole" data-look="name" maxlength="${MAX_NAME}" list="agst-look-names" enterkeyhint="next" autocomplete="off" placeholder="Cabelo" value="${escapeHtml(name)}"${fixedName ? ' disabled' : ''}>
        </label>
        <label class="agst-look-field"><span>Descrição</span>
            <textarea class="text_pole" data-look="description" rows="3" maxlength="${MAX_DESCRIPTION}" placeholder="Azul-escuro, 50cm, quase sempre preso num rabo de cavalo">${escapeHtml(description)}</textarea>
        </label>`;
}

/** Sugestões de nome para o campo Parte, sem as que a ficha já tem. */
export function lookNames(known = [], mine = []) {
    const seen = new Set(mine.map(foldText));
    const names = [...COMMON_PARTS, ...known].filter(name => !seen.has(foldText(name)) && seen.add(foldText(name)));
    return `<datalist id="agst-look-names">${names.slice(0, 40).map(name => `<option value="${escapeHtml(name)}"></option>`).join('')}</datalist>`;
}

/**
 * Aparência: um cartão por parte. O + abre o formulário; tocar num cartão edita ali mesmo.
 * @param {{ open?: boolean, form?: { index: number|'new'|'general', name: string, description: string }|null, known?: string[] }} [options]
 *   known: partes usadas em outras fichas, como sugestão
 */
export function looksHtml(sheet, { open = false, form = null, known = [] } = {}) {
    const { appearance, description } = sheet.profile;
    const card = (index, name, text, iconName) => `
        <button type="button" class="agst-look-card" data-sys-action="look-edit" data-index="${index}" title="Editar ${escapeHtml(name)}">
            <span class="agst-look-icon"><i class="fa-solid ${iconName}"></i></span>
            <span class="agst-look-text"><b>${escapeHtml(name)}</b>${text ? `<span>${escapeHtml(text)}</span>` : ''}</span>
        </button>`;
    const formHtml = () => `
        <div class="agst-sys-form agst-look-form" data-role="look-form" data-index="${form.index}">
            <h5><i class="fa-solid ${form.index === 'new' ? 'fa-plus' : form.index === 'general' ? 'fa-user' : lookIcon(sheet.body[form.index]?.name ?? '')}"></i> ${form.index === 'new' ? 'Nova parte' : 'Editar'}</h5>
            ${lookFields(form, { fixedName: form.index === 'general' })}
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-sys-action="look-save"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                <button type="button" class="menu_button" data-sys-action="look-cancel">Cancelar</button>
                ${form.index === 'new' ? '' : `<span class="agst-spacer"></span>${icon('look-delete', 'fa-trash-can', 'Excluir esta parte')}`}
            </div>
        </div>`;
    const item = (index, name, text, iconName) => (form?.index === index ? formHtml() : card(index, name, text, iconName));
    const cards = [
        ...(appearance || form?.index === 'general' ? [item('general', 'No geral', appearance, 'fa-user')] : []),
        ...sheet.body.map((part, index) => item(index, part.name, part.description, lookIcon(part.name))),
    ];
    const names = [...(appearance ? ['No geral'] : []), ...sheet.body.map(part => part.name)];
    const canSplit = !sheet.body.length && !form && (appearance || description);
    return `
        <div class="agst-looks">
            <details class="agst-npc-details" data-role="looks-details"${open ? ' open' : ''}>
                <summary>Aparência <span class="agst-muted">${escapeHtml(names.join(', ') || 'toque em + para descrever')}</span></summary>
                ${form ? lookNames(known, sheet.body.map(part => part.name)) : ''}
                ${form?.index === 'new' ? formHtml() : ''}
                ${cards.length ? `<div class="agst-look-grid">${cards.join('')}</div>` : form ? '' : `
                <button type="button" class="agst-look-empty" data-sys-action="look-new"><i class="fa-solid fa-user-pen"></i><span>Descreva o cabelo, os olhos, a roupa…<br>uma parte de cada vez.</span></button>`}
                ${canSplit ? '<button type="button" class="menu_button menu_button_icon agst-about" data-sys-action="look-split" title="A IA lê o texto que você já tem e monta as partes, com prévia"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Separar o texto em partes com IA</span></button>' : ''}
            </details>
            ${sheet.body.length < MAX_PARTS ? icon('look-new', 'fa-plus', 'Nova parte da aparência') : ''}
        </div>`;
}
