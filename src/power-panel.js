// Interface do sistema de poder: a sub-aba "Poder" (configuração e comparação) e a parte da ficha.
// As janelas (editar transformação, criar com IA) ficam em power-dialogs.js.

import { formDetailsText, formEffectText } from './power-forms.js';
import { formatEffect, formatPower } from './power-number.js';
import { POWER_PRESETS, POWER_TOTALS, POWER_VIEWS, powerLabel } from './power.js';
import { escapeHtml } from './util.js';

const options = (map, current) => Object.entries(map).map(([id, label]) => `<option value="${id}"${id === current ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');

/** Quanto do gráfico cada valor ocupa (0 a 1). Sem máximo, compara com o maior valor da própria ficha. */
function shares(view, key = 'now') {
    const highest = Math.max(1, ...view.fields.map(field => Math.max(field.now ?? 0, field.value ?? 0)));
    return view.fields.map(field => Math.min(1, (field[key] ?? 0) / (field.max ?? highest)));
}
/** Se a transformação mexe em algum valor (e não só no total). */
const changed = view => view.fields.some(field => field.now !== field.value);

/** Gráfico de radar em SVG. Precisa de 3 valores ou mais. */
export function radarSvg(view) {
    const [width, height, radius] = [320, 250, 82];
    const [cx, cy] = [width / 2, height / 2];
    const count = view.fields.length;
    const point = (index, share) => {
        const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
        return [cx + Math.cos(angle) * radius * share, cy + Math.sin(angle) * radius * share];
    };
    const polygon = list => list.map((share, index) => point(index, share).map(n => n.toFixed(1)).join(',')).join(' ');
    const rings = [0.2, 0.4, 0.6, 0.8, 1].map(share => `<polygon class="agst-radar-ring" points="${polygon(view.fields.map(() => share))}"/>`).join('');
    const axes = view.fields.map((field, index) => {
        const [x, y] = point(index, 1);
        const [labelX, labelY] = point(index, 1.17);
        const anchor = Math.abs(labelX - cx) < 8 ? 'middle' : labelX > cx ? 'start' : 'end';
        const name = field.name.length > 13 ? `${field.name.slice(0, 12)}…` : field.name;
        return `<line class="agst-radar-ring" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>
            <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle">${escapeHtml(name)} <tspan class="agst-radar-value">${escapeHtml(formatPower(field.now))}</tspan></text>`;
    }).join('');
    return `<svg class="agst-radar" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(view.name)}: ${escapeHtml(powerLabel(view))}">
        ${rings}${axes}<polygon class="agst-radar-shape" points="${polygon(shares(view))}"/>${changed(view) ? `<polygon class="agst-radar-base" points="${polygon(shares(view, 'value'))}"/>` : ''}</svg>`;
}

function barsHtml(view) {
    const parts = shares(view);
    return `<div class="agst-power-bars">${view.fields.map((field, index) => `
        <div><span>${escapeHtml(field.name)}</span><b>${escapeHtml(formatPower(field.now))}${field.max ? `<span class="agst-muted">/${escapeHtml(formatPower(field.max))}</span>` : ''}</b>
            <div class="agst-res-bar" style="--agst-res-color:var(--agst-accent)"><div class="agst-res-fill" style="width:${Math.round(parts[index] * 100)}%"></div></div>
        </div>`).join('')}</div>`;
}

function chartHtml(view) {
    if (!view.set || view.view === 'number') return '';
    return view.view === 'chart' && view.fields.length >= 3 ? radarSvg(view) : barsHtml(view);
}

const plain = value => (value === null || value === undefined ? '' : escapeHtml(value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })));

/** Transformações da ficha: botões que ligam e desligam, e as que são só deste personagem. */
function sheetFormsHtml(view) {
    if (!view.hasForms) return '';
    const own = view.forms.filter(form => form.own);
    const chip = form => (form.locked
        ? `<button type="button" class="agst-form-chip is-locked" data-sys-action="form-unlock" data-form="${escapeHtml(form.id)}" title="Ainda não liberada. Toque para liberar."><i class="fa-solid fa-lock"></i> ${escapeHtml(form.name)}</button>`
        : `<button type="button" class="agst-form-chip${form.active ? ' is-on' : ''}" data-sys-action="form-toggle" data-form="${escapeHtml(form.id)}" aria-pressed="${form.active}" title="${escapeHtml([form.details, form.description].filter(Boolean).join(' · '))}">${escapeHtml(form.name)}${form.effect ? ` <span>${escapeHtml(form.effect)}</span>` : ''}</button>`);
    return `
        <div class="agst-forms">
            <div class="agst-sys-section-head"><b>Transformações</b><span class="agst-muted">${view.stack ? 'dá para somar' : ''}</span><span class="agst-spacer"></span>
                <button type="button" class="agst-icon-button" data-sys-action="form-new-own" title="Nova transformação só deste personagem"><i class="fa-solid fa-plus"></i></button></div>
            <div class="agst-form-chips">
                <button type="button" class="agst-form-chip${view.active.length ? '' : ' is-on'}" data-sys-action="form-base" aria-pressed="${!view.active.length}">Normal</button>
                ${view.forms.map(chip).join('')}
            </div>
            ${view.active.map(form => {
                const details = view.forms.find(item => item.id === form.id)?.details;
                return form.form.variable || details || form.rounds ? `
                    <div class="agst-form-now"><b>${escapeHtml(form.name)}</b>
                        ${form.form.variable ? `<label>efeito agora <input type="text" class="text_pole agst-power-number" data-sheet-field="form-effect" data-id="${escapeHtml(form.id)}" value="${escapeHtml(formatEffect(form.form.total))}"></label>` : ''}
                        <span class="agst-muted">${escapeHtml([form.rounds ? `faltam ${form.rounds} rodada${form.rounds === 1 ? '' : 's'}` : '', details].filter(Boolean).join(' · '))}</span>
                    </div>` : '';
            }).join('')}
            ${own.length ? `
                <details class="agst-form-more" data-keep="own-forms"><summary>Só deste personagem <span class="agst-muted">${own.length}</span></summary>
                    ${own.map(form => formRowHtml(form, form.effect, form.details, '-own')).join('')}
                </details>` : ''}
        </div>`;
}

/** Linha de uma transformação com editar, duplicar e excluir. `suffix` separa as da ficha das do sistema. */
function formRowHtml(form, effect, details, suffix = '') {
    const button = (action, icon, title) => `<button type="button" class="agst-icon-button" data-sys-action="form-${action}${suffix}" data-form="${escapeHtml(form.id)}" title="${title}"><i class="fa-solid ${icon}"></i></button>`;
    return `
        <div class="agst-form-row">
            <div><b>${escapeHtml(form.name)}</b> <span class="agst-badge agst-badge-accent">${escapeHtml(effect || 'sem efeito no poder')}</span>
                ${details || form.description ? `<div class="agst-muted">${escapeHtml([details, form.description].filter(Boolean).join(' · '))}</div>` : ''}</div>
            ${button('edit', 'fa-pencil', 'Editar')}
            ${suffix ? button('share', 'fa-users', 'Passar para a lista de todos') : button('copy', 'fa-copy', 'Duplicar')}
            ${button('delete', 'fa-trash-can', 'Excluir')}
        </div>`;
}

/** Parte "Poder" da ficha. */
export function sheetPowerHtml(sheet) {
    const view = sheet.power;
    if (!view) return '';
    return `
        <div class="agst-sys-section-head"><h5>${escapeHtml(view.name)}</h5><span class="agst-spacer"></span><b class="agst-power-total">${escapeHtml(powerLabel(view) || 'não definido')}</b></div>
        <div class="agst-power">
            ${chartHtml(view)}
            <div class="agst-power-side">
                <div class="agst-ability-grid">
                    ${view.fields.map(field => `
                        <label>${escapeHtml(field.name)}${field.max ? ` <span class="agst-muted">0 a ${escapeHtml(formatPower(field.max))}</span>` : view.active.length && view.single ? ' <span class="agst-muted">sem transformação</span>' : ''}
                            <input type="text" class="text_pole" data-sheet-field="power" data-id="${escapeHtml(field.id)}" value="${plain(field.value)}" placeholder="—" title="Aceita 9k, 1,5 milhão, e também +500, x2 ou +10% para mudar o atual">
                        </label>`).join('')}
                    <label title="Quando esconde o poder: a IA sabe o real, mas os outros percebem este">Aparenta ter
                        <input type="text" class="text_pole" data-sheet-field="power-shown" value="${plain(view.shown)}" placeholder="o real"></label>
                </div>
                ${sheetFormsHtml(view)}
            </div>
        </div>`;
}

// ---------- configuração ----------

function boardHtml(sheets, power) {
    const known = sheets.filter(sheet => sheet.location !== 'bestiary');
    const ranked = known.filter(sheet => sheet.power?.set).sort((a, b) => (b.power.total ?? 0) - (a.power.total ?? 0));
    if (!known.length) return '';
    const top = Math.max(1, ...ranked.map(sheet => sheet.power.total ?? 0));
    const missing = known.length - ranked.length;
    const cards = power.view === 'chart' && power.fields.length >= 3;
    return `
        <div class="agst-sys-section">
            <div class="agst-sys-section-head"><h4>Quem é mais forte neste chat</h4></div>
            <div class="${cards ? 'agst-npc-grid' : 'agst-power-board'}">${ranked.map(sheet => `
                <div class="agst-power-row">
                    <div class="agst-power-who"><b>${escapeHtml(sheet.name)}</b>${sheet.power.form ? ` <span class="agst-badge">${escapeHtml(sheet.power.form)}</span>` : ''}<span class="agst-spacer"></span><span>${escapeHtml(powerLabel(sheet.power))}</span></div>
                    ${cards ? radarSvg(sheet.power) : sheet.power.total === null ? '' : `<div class="agst-res-bar" style="--agst-res-color:var(--agst-accent)"><div class="agst-res-fill" style="width:${Math.max(1, Math.round((sheet.power.total / top) * 100))}%"></div></div>`}
                </div>`).join('') || '<div class="agst-muted">Ninguém tem poder definido ainda. Preencha na ficha, ou deixe a IA preencher.</div>'}</div>
            ${missing && ranked.length ? `<div class="agst-muted agst-sys-hint">${missing} ficha(s) sem poder definido.</div>` : ''}
        </div>`;
}

/** Lista de transformações do sistema e as regras de uso. */
function formsSectionHtml(power, names) {
    if (!power.forms) {
        return `
            <div class="agst-sys-section">
                <div class="agst-sys-section-head"><h4>Transformações</h4><span class="agst-muted">desligadas</span></div>
                <label class="checkbox_label"><input type="checkbox" data-power="forms"> <span>Usar transformações: formas que você cria e que mudam o poder</span></label>
            </div>`;
    }
    return `
        <div class="agst-sys-section" data-role="power-forms">
            <div class="agst-sys-section-head"><h4>Transformações</h4><span class="agst-muted">${power.formList.length || ''}</span><span class="agst-spacer"></span>
                <button type="button" class="menu_button menu_button_icon" data-sys-action="form-generate"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Com IA</span></button>
                <button type="button" class="menu_button menu_button_icon" data-sys-action="form-new"><i class="fa-solid fa-plus"></i><span>Nova</span></button></div>
            <div class="agst-muted agst-sys-hint">Crie as suas, com qualquer efeito. Estas valem para todos; para criar uma só de um personagem, use a ficha dele.</div>
            ${power.formList.map(form => formRowHtml(form, formEffectText(form, power.fields), formDetailsText(form, names))).join('') || '<div class="agst-muted agst-list-empty">Nenhuma ainda. Toque em Nova.</div>'}
            <label class="checkbox_label"><input type="checkbox" data-power="forms" checked> <span>Usar transformações</span></label>
            <label class="checkbox_label"><input type="checkbox" data-power="stackForms"${power.stackForms ? ' checked' : ''}> <span>Dá para usar mais de uma ao mesmo tempo</span></label>
            <label class="checkbox_label"><input type="checkbox" data-power="unlockForms"${power.unlockForms ? ' checked' : ''}> <span>Cada personagem precisa liberar uma transformação antes de usar</span></label>
            <label class="checkbox_label"><input type="checkbox" data-power="improvise"${power.improvise ? ' checked' : ''}> <span>A IA pode criar transformações novas para um personagem durante a história</span></label>
        </div>`;
}

/** O poder pesando nos dados: degraus de vantagem. */
function edgeSectionHtml(power) {
    const { edge } = power;
    const ratio = edge.mode === 'ratio';
    return `
        <div class="agst-sys-section">
            <div class="agst-sys-section-head"><h4>Peso nos dados</h4><span class="agst-muted">${edge.enabled ? '' : 'desligado'}</span><span class="agst-spacer"></span>
                ${edge.enabled ? '<button type="button" class="agst-icon-button" data-sys-action="power-add" data-list="edge" title="Novo degrau"><i class="fa-solid fa-plus"></i></button>' : ''}</div>
            <label class="checkbox_label"><input type="checkbox" data-power="edge-enabled"${edge.enabled ? ' checked' : ''}> <span>Quem é bem mais forte leva vantagem nos testes e no dano contra o alvo</span></label>
            ${edge.enabled ? `
                <label class="agst-field">Comparar por <select class="text_pole" data-power="edge-mode">
                    <option value="ratio"${ratio ? ' selected' : ''}>Quantas vezes mais forte</option>
                    <option value="difference"${ratio ? '' : ' selected'}>Diferença entre os dois</option>
                </select>
                    <span class="agst-muted">Vezes serve para números que crescem muito (PDL); diferença, para escalas pequenas (0 a 5).</span></label>
                <div class="agst-power-edge agst-muted"><span>${ratio ? 'Vezes mais forte' : 'Diferença a partir de'}</span><span>Bônus no teste</span><span>Dano ×</span><span></span></div>
                ${edge.steps.map((step, index) => `
                    <div class="agst-power-edge" data-power-row="edge">
                        <input type="text" class="text_pole" data-power="edge-from" data-index="${index}" value="${plain(step.from)}" aria-label="${ratio ? 'Vezes mais forte' : 'Diferença'}">
                        <input type="number" class="text_pole" data-power="edge-bonus" data-index="${index}" value="${step.bonus}" aria-label="Bônus no teste">
                        <input type="text" class="text_pole" data-power="edge-damage" data-index="${index}" value="${plain(step.damage)}" aria-label="Dano multiplicado por">
                        <button type="button" class="agst-icon-button" data-sys-action="power-remove" data-list="edge" data-index="${index}" title="Tirar"><i class="fa-solid fa-trash-can"></i></button>
                    </div>`).join('')}
                <div class="agst-muted agst-sys-hint">Vale o maior degrau alcançado. O mais fraco recebe o contrário: bônus vira penalidade, e o dano é dividido. A rolagem mostra de onde veio.</div>` : ''}
        </div>`;
}

/** Sub-aba "Poder". `names` traduz recursos e alvos de bônus (SystemService.formNames). */
export function powerTabHtml({ definition, sheets, system }, names = {}) {
    const { power } = definition;
    const presets = `
        <div class="agst-power-presets">${Object.entries(POWER_PRESETS).map(([id, preset]) => `
            <button type="button" class="agst-template" data-sys-action="power-preset" data-preset="${id}">
                <span><b>${escapeHtml(preset.label)}</b><br><span class="agst-muted">${escapeHtml(preset.hint)}</span></span>
            </button>`).join('')}
            <button type="button" class="agst-template" data-sys-action="power-generate">
                <span><b><i class="fa-solid fa-wand-magic-sparkles"></i> Criar com IA</b><br><span class="agst-muted">Descreva como o poder funciona no seu mundo.</span></span>
            </button></div>`;
    if (!power.enabled) {
        return `
            <div class="agst-sys-scroll">
                <div class="agst-sys-section">
                    <div class="agst-sys-section-head"><h4>Sistema de poder</h4><span class="agst-muted">opcional, desligado</span></div>
                    <p>Diz à IA, num relance, quem é forte de verdade: um número, como PDL, ou um gráfico. Vai junto do estado do jogo, então ela não precisa abrir as fichas para saber.</p>
                    ${power.fields.length ? '<div class="agst-sys-form-actions"><button type="button" class="menu_button menu_button_icon" data-sys-action="power-on"><i class="fa-solid fa-power-off"></i><span>Ligar de novo</span></button></div>' : ''}
                    <p class="agst-muted">Escolha um ponto de partida. Tudo é editável depois.</p>
                    ${presets}
                </div>
            </div>`;
    }
    const remove = (list, index) => `<button type="button" class="agst-icon-button" data-sys-action="power-remove" data-list="${list}" data-index="${index}" title="Tirar"${list === 'fields' && power.fields.length === 1 ? ' disabled' : ''}><i class="fa-solid fa-trash-can"></i></button>`;
    const shown = value => (value === null ? '' : escapeHtml(value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })));
    return `
        <div class="agst-sys-scroll" data-role="power-config">
            <div class="agst-sys-section">
                <div class="agst-sys-section-head"><h4>Sistema de poder</h4><span class="agst-muted">de ${escapeHtml(system.name)}</span><span class="agst-spacer"></span>
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="power-off"><i class="fa-solid fa-power-off"></i><span>Desligar</span></button></div>
                <div class="agst-dice-grid">
                    <label>Nome <input type="text" class="text_pole" data-power="name" maxlength="60" value="${escapeHtml(power.name)}"></label>
                    <label>Unidade <input type="text" class="text_pole" data-power="unit" maxlength="30" placeholder="PDL, ki… (opcional)" value="${escapeHtml(power.unit)}"></label>
                    <label>Mostrar como <select class="text_pole" data-power="view">${options(POWER_VIEWS, power.view)}</select></label>
                    <label>Poder total <select class="text_pole" data-power="total"${power.fields.length === 1 ? ' disabled' : ''}>${options(POWER_TOTALS, power.total)}</select></label>
                </div>
                <label class="checkbox_label"><input type="checkbox" data-power="inPrompt"${power.inPrompt ? ' checked' : ''}> <span>A IA sempre vê o poder de quem está no chat</span></label>
                <label class="agst-field">Como a IA deve usar <textarea class="text_pole" data-power="description" rows="3" maxlength="1000" placeholder="ex.: quem tem o dobro do poder vence quase sempre">${escapeHtml(power.description)}</textarea></label>
            </div>
            <div class="agst-sys-section">
                <div class="agst-sys-section-head"><h4>Valores</h4><span class="agst-muted">${power.fields.length}</span><span class="agst-spacer"></span>
                    <button type="button" class="agst-icon-button" data-sys-action="power-add" data-list="fields" title="Novo valor"><i class="fa-solid fa-plus"></i></button></div>
                <div class="agst-muted agst-sys-hint">O que é medido. Com um máximo (como 5) vira uma escala; vazio não tem limite. O gráfico de radar precisa de 3 ou mais.</div>
                ${power.fields.map((field, index) => `
                    <div class="agst-power-edit" data-power-row="fields" data-id="${escapeHtml(field.id)}">
                        <input type="text" class="text_pole" data-power="field-name" data-index="${index}" maxlength="60" value="${escapeHtml(field.name)}" aria-label="Nome do valor">
                        <input type="text" inputmode="decimal" class="text_pole agst-power-number" data-power="field-max" data-index="${index}" value="${shown(field.max)}" placeholder="sem limite" aria-label="Máximo" title="Máximo">
                        ${remove('fields', index)}
                        <input type="text" class="text_pole agst-power-description" data-power="field-description" data-index="${index}" maxlength="300" value="${escapeHtml(field.description)}" placeholder="O que significa (opcional, a IA lê)" aria-label="Descrição">
                    </div>`).join('')}
            </div>
            <div class="agst-sys-section">
                <div class="agst-sys-section-head"><h4>Níveis</h4><span class="agst-muted">${power.tiers.length || ''}</span><span class="agst-spacer"></span>
                    <button type="button" class="agst-icon-button" data-sys-action="power-add" data-list="tiers" title="Novo nível"><i class="fa-solid fa-plus"></i></button></div>
                <div class="agst-muted agst-sys-hint">Nome dado a partir de um total (opcional): Elite a partir de 10.000, Jonin a partir de 24.</div>
                ${power.tiers.map((tier, index) => `
                    <div class="agst-power-edit" data-power-row="tiers" data-id="${escapeHtml(tier.id)}">
                        <input type="text" class="text_pole" data-power="tier-name" data-index="${index}" maxlength="60" value="${escapeHtml(tier.name)}" aria-label="Nome do nível">
                        <input type="text" inputmode="decimal" class="text_pole agst-power-number" data-power="tier-min" data-index="${index}" value="${shown(tier.min)}" aria-label="A partir de" title="A partir de">
                        ${remove('tiers', index)}
                    </div>`).join('')}
            </div>
            ${formsSectionHtml(power, names)}
            ${edgeSectionHtml(power)}
            ${boardHtml(sheets, power)}
            <details class="agst-sys-section"><summary>Trocar por um modelo pronto</summary>${presets}</details>
        </div>`;
}

/** Lê a tela de volta para o formato de normalizePower. */
export function readPowerForm(root) {
    const value = name => root.querySelector(`[data-power="${name}"]`)?.value ?? '';
    const checked = name => root.querySelector(`[data-power="${name}"]`)?.checked === true;
    const rows = (list, read) => [...root.querySelectorAll(`[data-power-row="${list}"]`)].map(row => ({
        id: row.dataset.id,
        ...read(name => row.querySelector(`[data-power="${name}"]`)?.value ?? ''),
    }));
    const forms = checked('forms');
    return {
        enabled: true,
        name: value('name'),
        unit: value('unit'),
        view: value('view'),
        total: value('total'),
        forms,
        // Com as transformações ou o peso desligados, as opções deles não estão na tela: ficam como estavam.
        ...(root.querySelector('[data-power="stackForms"]') ? { stackForms: checked('stackForms'), unlockForms: checked('unlockForms'), improvise: checked('improvise') } : {}),
        edge: root.querySelector('[data-power="edge-mode"]')
            ? { enabled: checked('edge-enabled'), mode: value('edge-mode'), steps: rows('edge', get => ({ from: get('edge-from'), bonus: get('edge-bonus'), damage: get('edge-damage') })) }
            : { enabled: checked('edge-enabled') },
        inPrompt: checked('inPrompt'),
        description: value('description'),
        fields: rows('fields', get => ({ name: get('field-name'), max: get('field-max'), description: get('field-description') })),
        tiers: rows('tiers', get => ({ name: get('tier-name'), min: get('tier-min') })),
    };
}
