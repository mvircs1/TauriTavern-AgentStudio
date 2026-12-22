// Interface do sistema de poder: a sub-aba "Poder" (configuração e comparação) e a parte da ficha.

import { formatPower, POWER_PRESETS, POWER_TOTALS, POWER_VIEWS, powerLabel } from './power.js';
import { escapeHtml } from './util.js';

const options = (map, current) => Object.entries(map).map(([id, label]) => `<option value="${id}"${id === current ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');

/** Quanto do gráfico cada valor ocupa (0 a 1). Sem máximo, compara com o maior valor da própria ficha. */
function shares(view) {
    const highest = Math.max(1, ...view.fields.map(field => field.value ?? 0));
    return view.fields.map(field => Math.min(1, (field.value ?? 0) / (field.max ?? highest)));
}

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
            <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle">${escapeHtml(name)} <tspan class="agst-radar-value">${escapeHtml(formatPower(field.value))}</tspan></text>`;
    }).join('');
    return `<svg class="agst-radar" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(view.name)}: ${escapeHtml(powerLabel(view))}">
        ${rings}${axes}<polygon class="agst-radar-shape" points="${polygon(shares(view))}"/></svg>`;
}

function barsHtml(view) {
    const parts = shares(view);
    return `<div class="agst-power-bars">${view.fields.map((field, index) => `
        <div><span>${escapeHtml(field.name)}</span><b>${escapeHtml(formatPower(field.value))}${field.max ? `<span class="agst-muted">/${escapeHtml(formatPower(field.max))}</span>` : ''}</b>
            <div class="agst-res-bar" style="--agst-res-color:var(--agst-accent)"><div class="agst-res-fill" style="width:${Math.round(parts[index] * 100)}%"></div></div>
        </div>`).join('')}</div>`;
}

function chartHtml(view) {
    if (!view.set || view.view === 'number') return '';
    return view.view === 'chart' && view.fields.length >= 3 ? radarSvg(view) : barsHtml(view);
}

/** Parte "Poder" da ficha. */
export function sheetPowerHtml(sheet) {
    const view = sheet.power;
    if (!view) return '';
    return `
        <div class="agst-sys-section-head"><h5>${escapeHtml(view.name)}</h5><span class="agst-spacer"></span><b class="agst-power-total">${escapeHtml(powerLabel(view) || 'não definido')}</b></div>
        <div class="agst-power">
            ${chartHtml(view)}
            <div class="agst-ability-grid">
                ${view.fields.map(field => `
                    <label>${escapeHtml(field.name)}${field.max ? ` <span class="agst-muted">0 a ${escapeHtml(formatPower(field.max))}</span>` : ''}
                        <input type="text" inputmode="decimal" class="text_pole" data-sheet-field="power" data-id="${escapeHtml(field.id)}" value="${field.value === null ? '' : escapeHtml(field.value.toLocaleString('pt-BR', { maximumFractionDigits: 2 }))}" placeholder="—">
                    </label>`).join('')}
                ${view.forms ? `
                    <label>Forma ou transformação
                        <input type="text" class="text_pole" data-sheet-field="power-form" maxlength="60" placeholder="base" value="${escapeHtml(view.form)}"></label>
                    <label>Multiplica por
                        <input type="text" inputmode="decimal" class="text_pole" data-sheet-field="power-multiplier" value="${escapeHtml(view.multiplier.toLocaleString('pt-BR', { maximumFractionDigits: 2 }))}"></label>` : ''}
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

/** Sub-aba "Poder". */
export function powerTabHtml({ definition, sheets, system }) {
    const { power } = definition;
    const presets = `
        <div class="agst-power-presets">${Object.entries(POWER_PRESETS).map(([id, preset]) => `
            <button type="button" class="agst-template" data-sys-action="power-preset" data-preset="${id}">
                <span><b>${escapeHtml(preset.label)}</b><br><span class="agst-muted">${escapeHtml(preset.hint)}</span></span>
            </button>`).join('')}</div>`;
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
                    <label>Unidade <input type="text" class="text_pole" data-power="unit" maxlength="20" placeholder="PDL, ki… (opcional)" value="${escapeHtml(power.unit)}"></label>
                    <label>Mostrar como <select class="text_pole" data-power="view">${options(POWER_VIEWS, power.view)}</select></label>
                    <label>Poder total <select class="text_pole" data-power="total"${power.fields.length === 1 ? ' disabled' : ''}>${options(POWER_TOTALS, power.total)}</select></label>
                </div>
                <label class="checkbox_label"><input type="checkbox" data-power="forms"${power.forms ? ' checked' : ''}> <span>Tem transformações que multiplicam o poder (Super Saiyajin ×50)</span></label>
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
    return {
        enabled: true,
        name: value('name'),
        unit: value('unit'),
        view: value('view'),
        total: value('total'),
        forms: checked('forms'),
        inPrompt: checked('inPrompt'),
        description: value('description'),
        fields: rows('fields', get => ({ name: get('field-name'), max: get('field-max'), description: get('field-description') })),
        tiers: rows('tiers', get => ({ name: get('tier-name'), min: get('tier-min') })),
    };
}
