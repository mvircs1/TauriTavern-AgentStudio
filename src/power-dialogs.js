// Janelas do sistema de poder: criar ou editar uma transformação, e criar poder ou transformações com IA.

import { openAiDialog } from './ai-dialog.js';
import { buildPowerMessages, checkPowerPlan } from './generate.js';
import { formDetailsText, formEffectText, normalizeForm } from './power-forms.js';
import { formatEffect, formatPower, parseEffect, parsePowerNumber } from './power-number.js';
import { normalizePower, powerLabel, powerView } from './power.js';
import { openModal } from './ui.js';
import { escapeHtml } from './util.js';

const text = value => escapeHtml(value ?? '');
const option = (value, label, selected) => `<option value="${text(value)}"${selected ? ' selected' : ''}>${text(label)}</option>`;
const amount = value => (value ? String(value) : '');

/** O que está escrito no formulário, do jeito que SystemService.buildForm espera. */
function readForm(body, id) {
    const field = name => body.querySelector(`[data-form-field="${name}"]`);
    const value = name => field(name)?.value.trim() ?? '';
    return {
        id,
        name: value('name'),
        description: value('description'),
        total: value('total'),
        values: Object.fromEntries([...body.querySelectorAll('[data-form-value]')].map(input => [input.dataset.formValue, input.value.trim()])),
        variable: field('variable')?.checked === true,
        resource: value('resource'),
        cost: value('cost'),
        upkeep: value('upkeep'),
        rounds: value('rounds'),
        min: value('min'),
        bonuses: value('bonuses'),
        after: { name: value('after-name'), value: value('after-value'), rounds: value('after-rounds') },
    };
}

/** "Com 8.000 de base: 400.000 PDL · Lendário", ou o que está errado no que foi escrito. */
function previewText(input, power, sheetPower) {
    const total = parseEffect(input.total);
    if (total === undefined) return `Não entendi "${input.total}". Use ×50, +1000, +30% ou x2 +500.`;
    for (const [id, raw] of Object.entries(input.values)) {
        if (parseEffect(raw) === undefined) return `Não entendi "${raw}" em ${power.fields.find(field => field.id === id)?.name}. Use ×2, +1 ou -10%.`;
    }
    const form = normalizeForm({ ...input, name: input.name || 'Prévia', total, bonuses: [] }, power.fields);
    const config = normalizePower({ ...power, enabled: true, forms: true, unlockForms: false, formList: [{ ...form, id: 'previa' }] });
    const hasValues = Object.keys(sheetPower?.values ?? {}).length > 0;
    const values = hasValues ? sheetPower.values : Object.fromEntries(power.fields.map(field => [field.id, field.max ? field.max / 2 : 1000]));
    const before = powerView(config, { values });
    const after = powerView(config, { values, active: [{ id: 'previa' }] });
    return `${hasValues ? 'Nesta ficha' : 'Por exemplo'}: ${powerLabel(before)} → ${powerLabel(after)}`;
}

/**
 * @param {{ system: any, definition: any, form?: any, sheet?: { id: string, name: string }|null, sheetPower?: any, onDone: () => any }} options
 *   com `sheet`, a transformação é só daquele personagem
 */
export function openFormEditor({ system, definition, form = null, sheet = null, sheetPower = null, onDone }) {
    const { power } = definition;
    const effects = { total: formatEffect(form?.total), of: id => formatEffect(form?.values?.[id]) };
    const targetName = reference => (reference === 'checks' ? 'todos os testes' : [...definition.skills, ...definition.attributes, ...definition.stats].find(item => item.id === reference)?.name ?? reference);
    const bonuses = (form?.bonuses ?? []).map(item => `${targetName(item.target)} ${item.value < 0 ? '-' : '+'}${Math.abs(item.value)}`).join(', ');
    const single = power.fields.length === 1;
    const withCost = Boolean(form?.cost || form?.upkeep || form?.rounds || form?.min);
    const withExtras = Boolean(bonuses || form?.after);
    const refresh = modal => {
        modal.body.querySelector('[data-role="form-preview"]').textContent = previewText(readForm(modal.body), power, sheetPower);
    };
    openModal({
        title: `${form ? 'Editar' : 'Nova'} transformação${sheet ? ` de ${sheet.name}` : ''}`,
        icon: 'fa-bolt',
        html: `
            <label class="agst-field">Nome <input type="text" class="text_pole" data-form-field="name" maxlength="60" placeholder="ex.: Forma Demoníaca" value="${text(form?.name)}"></label>
            <label class="agst-field">${power.total === 'none' && !single ? 'Muda todos os valores' : 'Muda o poder total'}
                <input type="text" class="text_pole" data-form-field="total" maxlength="60" placeholder="×7,5" value="${text(effects.total)}">
                <span class="agst-muted">Qualquer número: <b>×7,5</b> multiplica, <b>+1000</b> soma, <b>+30%</b> aumenta, <b>÷2</b> enfraquece. Dá para juntar: <b>x2 +500</b>.</span>
            </label>
            ${single ? '' : `
                <div class="agst-field">Muda só alguns valores <span class="agst-muted">(opcional; pode passar do máximo da escala)</span>
                    <div class="agst-ability-grid">${power.fields.map(field => `
                        <label>${text(field.name)} <input type="text" class="text_pole" data-form-value="${text(field.id)}" maxlength="40" placeholder="+1 ou ×2" value="${text(effects.of(field.id))}"></label>`).join('')}</div>
                </div>`}
            <div class="agst-power-preview" data-role="form-preview" aria-live="polite"></div>
            <label class="checkbox_label"><input type="checkbox" data-form-field="variable"${form?.variable ? ' checked' : ''}> <span>O efeito pode mudar a cada uso (Kaioken ×2, ×3, ×10…). O de cima vira o padrão.</span></label>
            <label class="agst-field">Descrição <textarea class="text_pole" data-form-field="description" rows="2" maxlength="600" placeholder="Como é, o que muda no corpo. A IA lê.">${text(form?.description)}</textarea></label>
            <details class="agst-form-more"${withCost ? ' open' : ''}><summary>Custo, duração e requisito</summary>
                <div class="agst-ability-grid">
                    <label>Gasta <select class="text_pole" data-form-field="resource">${option('', '(nada)', !form?.resource)}${definition.resources.map(item => option(item.id, item.name, item.id === form?.resource || item.name === form?.resource)).join('')}</select></label>
                    <label>Ao ativar <input type="number" class="text_pole" data-form-field="cost" min="0" placeholder="0" value="${amount(form?.cost)}"></label>
                    <label>Por rodada <input type="number" class="text_pole" data-form-field="upkeep" min="0" placeholder="0" value="${amount(form?.upkeep)}"></label>
                    <label>Dura (rodadas) <input type="number" class="text_pole" data-form-field="rounds" min="0" placeholder="sem limite" value="${amount(form?.rounds)}"></label>
                    <label>Poder base mínimo <input type="text" class="text_pole" data-form-field="min" placeholder="nenhum" value="${form?.min ? text(formatPower(form.min)) : ''}"></label>
                </div>
                <p class="agst-muted">Custo por rodada e duração contam no combate, a cada rodada nova. Quando acaba, a pessoa volta ao normal sozinha.</p>
            </details>
            <details class="agst-form-more"${withExtras ? ' open' : ''}><summary>Bônus nos testes e consequência</summary>
                <label class="agst-field">Enquanto ativa <input type="text" class="text_pole" data-form-field="bonuses" maxlength="300" placeholder="Defesa +2, todos os testes +1" value="${text(bonuses)}">
                    <span class="agst-muted">Perícias, atributos ou estatísticas do seu sistema. Vale nas rolagens.</span></label>
                <div class="agst-ability-grid">
                    <label>Ao terminar, fica <input type="text" class="text_pole" data-form-field="after-name" maxlength="60" placeholder="Exausto" value="${text(form?.after?.name)}"></label>
                    <label>Em todos os testes <input type="number" class="text_pole" data-form-field="after-value" placeholder="-2" value="${amount(form?.after?.value)}"></label>
                    <label>Por (rodadas) <input type="number" class="text_pole" data-form-field="after-rounds" min="0" placeholder="até tirar" value="${amount(form?.after?.rounds)}"></label>
                </div>
                <p class="agst-muted">Vale ao voltar ao normal. Passar direto para outra transformação não conta.</p>
            </details>
            <div class="agst-sys-form-actions">
                <button type="button" class="menu_button menu_button_icon" data-modal="save"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                <button type="button" class="menu_button" data-modal="close">Cancelar</button>
            </div>`,
        onMount: modal => {
            modal.body.addEventListener('input', () => refresh(modal));
            refresh(modal);
        },
        onAction: async (action, button, modal) => {
            const input = readForm(modal.body, form?.id);
            if (!input.name) {
                toastr.info('Escreva o nome da transformação.');
                return;
            }
            if ((Number(input.cost) || Number(input.upkeep)) && !input.resource) {
                toastr.info('Escolha o recurso que ela gasta.');
                return;
            }
            await system.saveForm(input, { sheet: sheet?.id ?? null });
            modal.close();
            await onDone();
        },
    });
}

/** Cria transformações (mode "forms") ou um sistema de poder inteiro (mode "power") a partir de um pedido. */
export function openPowerGenerator({ system, lore = null, mode, onDone }) {
    const all = mode === 'power';
    return openAiDialog({
        title: all ? 'Criar sistema de poder com IA' : 'Criar transformações com IA',
        intro: all
            ? 'Descreva como o poder funciona no seu mundo. A IA monta valores, níveis e transformações; você vê antes de aplicar.'
            : 'Descreva as transformações. A IA usa os valores e recursos do seu sistema; você escolhe quais ficam.',
        placeholder: all
            ? 'ex.: selos demoníacos no corpo, de 1 a 9, cada um dobra a força e cobra sanidade'
            : 'ex.: cinco formas de dragão, cada vez mais fortes e mais difíceis de controlar',
        lore,
        buildMessages: async ({ prompt, lore: context }) => buildPowerMessages({ definition: await system.getDefinition(), prompt, lore: context, mode }),
        check: async plan => checkPowerPlan(plan, await system.getDefinition(), mode),
        preview: ({ power, forms, problems }) => `
            ${all ? `
                <div class="agst-ai-summary">
                    <div><b>${text(power.name)}</b>${power.unit ? ` em ${text(power.unit)}` : ''}</div>
                    <div><b>Valores</b> ${power.fields.map(field => text(field.name) + (field.max ? ` 0 a ${formatPower(field.max)}` : '')).join(', ')}</div>
                    <div><b>Níveis</b> ${power.tiers.map(tier => `${text(tier.name)} ${formatPower(tier.min)}`).join(', ') || '—'}</div>
                    ${power.description ? `<div class="agst-muted">${text(power.description)}</div>` : ''}
                </div>` : ''}
            <div class="agst-ai-list">${forms.map((form, index) => `
                <label class="agst-ai-item">
                    <input type="checkbox" data-ai-pick="${index}" checked>
                    <span><b>${text(form.name)}</b> <span class="agst-badge">${text(formEffectText(form, power.fields) || 'sem efeito no poder')}</span>
                        <br><span class="agst-muted">${text([formDetailsText(form), form.description].filter(Boolean).join(' · '))}</span></span>
                </label>`).join('')}</div>
            ${problems.length ? `<p class="agst-muted">Deixei de fora: ${text(problems.join('; '))}.</p>` : ''}`,
        apply: async ({ power, forms }, chosen) => {
            const picked = chosen.map(index => forms[index]);
            if (all) {
                await system.setPower({ ...power, forms: power.forms || picked.length > 0, formList: picked });
                toastr.success(`"${power.name}" em uso.`);
            } else if (picked.length) {
                await system.addForms(picked);
                toastr.success(`${picked.length} ${picked.length === 1 ? 'transformação criada' : 'transformações criadas'}.`);
            }
            await onDone();
        },
    });
}

/** Valor escrito para um efeito variável ("3" vira ×3). null se não der para ler. */
export function readChosenEffect(raw) {
    const effect = parseEffect(parsePowerNumber(raw) === null ? raw : `x${raw}`);
    return effect ? formatEffect(effect) : null;
}
