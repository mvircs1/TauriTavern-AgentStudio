// Aba "Sistema" do Agent Studio: fichas (jogador e NPCs) e regras (atributos, perícias, recursos).

import { sharePlayerRoll } from './chat-rolls.js';
import { openCreatureForm, openGiveItem, roleOptions, threatOptions } from './creature-dialogs.js';
import { DICE_PRESETS } from './dice.js';
import { openFormEditor, openPowerGenerator, readChosenEffect } from './power-dialogs.js';
import { formatEffect } from './power-number.js';
import { morph } from './morph.js';
import { powerTabHtml, readPowerForm, sheetPowerHtml } from './power-panel.js';
import { findAbout, openSheetAssistant } from './sheet-dialogs.js';
import { findPart } from './looks.js';
import { looksHtml, tagsHtml, traitsHtml } from './sheet-marks.js';
import { exportSystem, importSystem, openNewSystem, openRest, openSystemGenerator } from './system-dialogs.js';
import { abbreviation, ATTITUDES, formatModifier, ITEM_KINDS, itemLabel, KINDS } from './system.js';
import { splitList } from './traits.js';
import { confirmDialog, promptText } from './ui.js';
import { errorMessage, escapeHtml, foldText, LOG_PREFIX } from './util.js';
import { ViewKeeper } from './view-keeper.js';

const KIND_ICONS = { weapon: 'fa-khanda', armor: 'fa-shield-halved', consumable: 'fa-flask', tool: 'fa-screwdriver-wrench' };

const KIND_LABELS = {
    attributes: { title: 'Atributos', single: 'atributo' },
    skills: { title: 'Perícias', single: 'perícia' },
    resources: { title: 'Recursos', single: 'recurso' },
    stats: { title: 'Estatísticas', single: 'estatística' },
    abilityFields: { title: 'Campos de habilidade', single: 'campo de habilidade' },
    trainingLevels: { title: 'Níveis de treinamento', single: 'nível de treinamento' },
    slots: { title: 'Partes do corpo (equipamento)', single: 'parte do corpo' },
    traits: { title: 'Características', single: 'característica' },
};
const KIND_HINTS = {
    traits: 'O que toda ficha tem além dos números: Afinidades, Clã, Vila, Raça… Cada uma aceita vários valores, e as sugestões viram botões na ficha. A IA lê e preenche.',
    trainingLevels: 'Escolhidos em cada perícia da ficha. O bônus soma no teste (ex.: Treinado +5, Veterano +10, Especialista +15).',
    slots: 'Onde os itens podem ser equipados. O bônus de um item só vale enquanto ele está equipado; o resto fica na mochila.',
    stats: 'Valores derivados: base + modificador do atributo + bônus da ficha. A marcada como Defesa é a CD dos ataques contra o personagem.',
    abilityFields: 'Campos extras que toda habilidade tem, além de custo, teste e efeito (ex.: Alcance, Duração, Recarga).',
};
const LOCATION_LABELS = { player: 'Jogador', chat: 'NPC deste chat', lorebook: 'NPC de lorebook', bestiary: 'Modelo do bestiário' };
const PROFILE_LABELS = {
    description: ['Descrição', 'Quem é, de onde veio, como vive'],
    personality: ['Personalidade', 'Como age e fala'],
    goal: ['O que quer', 'Objetivo, desejo ou medo'],
    secret: ['Segredo', 'Só o narrador sabe; a IA não conta direto'],
};
const RESOURCE_COLORS = ['#d9534f', '#4a90d9', '#e0a35d', '#6fbf73', '#a77bd9'];
/** Botões que mudam uma lista da ficha (tags, características, partes da aparência): antes, termina a edição em curso. */
const LIST_ACTIONS = /^(look-|tag-|trait-(delete|option)$)/;
const FOCUS_KEYS = ['sheetField', 'id', 'res', 'form', 'role', 'dice', 'profile', 'power', 'index'];

export class SystemView {
    constructor({ system, bestiary = null, lore, activity, container, goBack = null }) {
        this.system = system;
        this.bestiary = bestiary;
        /** Volta para a aba NPCs, quando a ficha foi aberta de lá. */
        this.goBack = goBack;
        this.cameFromNpcs = false;
        /** Ficha escolhida em "Alvo": ataques e habilidades do painel aplicam o efeito nela. */
        this.targetId = '';
        this.profileOpen = false;
        this.looksOpen = false;
        /** Parte da aparência em edição: { index: número|'new'|'general', name, description }, com o que já foi digitado. */
        this.lookForm = null;
        this.lore = lore;
        this.activity = activity;
        this.container = container;
        this.sub = 'sheets';
        this.selectedId = null;
        /** { kind, id } do item de regra em edição; id 'new' para um item novo. */
        this.editing = null;
        /** id da habilidade em edição na ficha aberta ('new' para uma nova). */
        this.editingAbility = null;
        /** Formulário de nova característica aberto. */
        this.addingTrait = false;
        /** Ficha como era antes da última mudança com IA, para desfazer. */
        this.beforeAi = null;
        /** id do item em edição na ficha aberta ('new' para um novo). */
        this.editingItem = null;
        this.data = null;
        this.pendingRefresh = false;
    }

    mount() {
        this.container.innerHTML = `
            <div class="agst-subtabs">
                <button type="button" class="agst-subtab" data-sys-tab="sheets"><i class="fa-solid fa-id-card"></i><span>Fichas</span></button>
                <button type="button" class="agst-subtab" data-sys-tab="rules"><i class="fa-solid fa-scroll"></i><span>Regras</span></button>
                <button type="button" class="agst-subtab" data-sys-tab="power"><i class="fa-solid fa-bolt"></i><span>Poder</span></button>
            </div>
            <div class="agst-sys-body" data-role="sys-body"></div>`;
        this.body = this.container.querySelector('[data-role="sys-body"]');
        this.keeper = new ViewKeeper(this.body);
        this.container.addEventListener('click', event => this.onClick(event));
        /** Campos com algo digitado que ainda não foi gravado. */
        this.typing = new WeakSet();
        this.container.addEventListener('input', event => {
            this.typing.add(event.target);
            if (this.lookForm && event.target.dataset.look) this.lookForm[event.target.dataset.look] = event.target.value;
        });
        this.container.addEventListener('keydown', event => {
            // Enter no nome da parte passa para a descrição.
            if (event.key !== 'Enter' || event.isComposing || !event.target.matches('[data-look="name"]')) return;
            event.preventDefault();
            this.focusLook('description');
        });
        this.container.addEventListener('change', event => {
            this.typing.delete(event.target);
            this.changing = this.onChange(event);
        });
        // Sem isto, tocar num destes botões com um campo em edição redesenhava a ficha no meio do toque, e ele se perdia.
        this.container.addEventListener('mousedown', event => {
            if (LIST_ACTIONS.test(event.target.closest('[data-sys-action]')?.dataset.sysAction ?? '')) event.preventDefault();
        });
        this.container.addEventListener('focusout', () => {
            if (!this.pendingRefresh) return;
            setTimeout(() => {
                if (!this.isTyping()) this.refresh();
            }, 0);
        });
    }

    fail(error) {
        console.error(LOG_PREFIX, error);
        toastr.error(errorMessage(error), 'Agent Studio');
    }

    /** Abre uma ficha (de um NPC do chat ou um modelo do bestiário) vinda da aba NPCs. */
    openSheet(id) {
        this.sub = 'sheets';
        this.selectedId = id;
        this.targetId = '';
        this.cameFromNpcs = true;
        this.keeper?.forget(`sheet:${id}`);
        this.stopEditing();
    }

    stopEditing() {
        this.editing = null;
        this.editingAbility = null;
        this.editingItem = null;
        this.addingTrait = false;
        this.lookForm = null;
    }

    isTyping() {
        const element = document.activeElement;
        return Boolean(element && this.container.contains(element) && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
    }

    /** Atualização vinda de fora (ex.: a IA mudou a Vida). Não atrapalha quem está digitando. */
    refresh() {
        if (this.isTyping() || this.editing || this.editingAbility || this.editingItem || this.addingTrait || this.lookForm) {
            this.pendingRefresh = true;
            return;
        }
        this.pendingRefresh = false;
        this.render().catch(error => this.fail(error));
    }

    async render() {
        for (const button of this.container.querySelectorAll('.agst-subtab')) {
            button.classList.toggle('is-active', button.dataset.sysTab === this.sub);
        }
        const focus = this.captureFocus();
        this.data = await this.system.snapshot({ include: this.selectedId });
        if (this.sub === 'rules') await this.renderRules();
        else if (this.sub === 'power') this.renderPower();
        else await this.renderSheets();
        this.restoreFocus(focus);
    }

    /** Troca o conteúdo sem perder a rolagem. `key` é o que está na tela: regras, poder ou uma ficha. */
    paint(key, html) {
        this.keeper.save();
        const same = this.painted === key && Boolean(this.body.querySelector('.agst-sys-scroll'));
        // Na mesma tela, muda só o que mudou: o campo em uso continua lá, com o teclado aberto e a rolagem no lugar.
        if (same) morph(this.body, html, { keepValue: field => field === document.activeElement && this.typing.has(field) });
        else this.body.innerHTML = html;
        this.painted = key;
        this.keeper.restore(key, this.body.querySelector('.agst-sys-scroll'));
    }

    captureFocus() {
        const element = document.activeElement;
        if (!element || !this.container.contains(element)) return null;
        const keys = FOCUS_KEYS.filter(key => element.dataset[key] !== undefined);
        if (!keys.length) return null;
        return { tag: element.tagName, keys: keys.map(key => [key, element.dataset[key]]) };
    }

    restoreFocus(focus) {
        // O campo sobreviveu, ou a pessoa já foi para outro enquanto isto gravava.
        if (!focus || this.isTyping()) return;
        const selector = focus.keys
            .map(([key, value]) => `[data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(value)}"]`)
            .join('');
        const element = this.body.querySelector(`${focus.tag.toLowerCase()}${selector}`);
        // A rolagem já voltou ao lugar: o foco não pode puxar a tela.
        element?.focus({ preventScroll: true });
    }

    // ---------- regras ----------

    /** Sistemas salvos: escolher, criar, copiar, renomear, exportar... */
    libraryHtml({ items, activeId }) {
        const active = items.find(item => item.id === activeId);
        const { scope } = this.data;
        const icon = (action, name, title, disabled = false) => `<button type="button" class="agst-icon-button" data-sys-action="${action}" title="${title}"${disabled ? ' disabled' : ''}><i class="fa-solid ${name}"></i></button>`;
        return `
            <div class="agst-sys-section agst-library">
                <div class="agst-sys-section-head"><h4>Sistema em uso</h4><span class="agst-muted">${items.length} salvo${items.length === 1 ? '' : 's'}</span></div>
                <div class="agst-library-row">
                    <select class="text_pole" data-role="system-select" aria-label="Sistema em uso">
                        ${items.map(item => `<option value="${escapeHtml(item.id)}"${item.id === activeId ? ' selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}
                    </select>
                    ${icon('rename-system', 'fa-i-cursor', 'Renomear')}
                    ${icon('duplicate-system', 'fa-clone', 'Duplicar (as fichas levam os valores)')}
                    ${icon('export-system', 'fa-file-export', 'Exportar')}
                    ${icon('delete-system', 'fa-trash-can', 'Excluir', items.length < 2)}
                </div>
                <div class="agst-sys-form-actions">
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="new-system"><i class="fa-solid fa-plus"></i><span>Novo sistema</span></button>
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="generate-system"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Criar com IA</span></button>
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="import-system"><i class="fa-solid fa-file-import"></i><span>Importar</span></button>
                </div>
                <div class="agst-muted agst-sys-hint">
                    Tudo o que você muda abaixo fica salvo em <b>${escapeHtml(active?.name ?? '')}</b>.
                    ${scope.characterName ? `<b>${escapeHtml(scope.characterName)}</b> usa este sistema; cada personagem lembra o seu.` : 'Cada personagem lembra o sistema que usa.'}
                    Ao trocar, os números das fichas no sistema anterior ficam guardados e voltam quando você voltar.
                </div>
            </div>`;
    }

    async renderRules() {
        const library = await this.system.library.list();
        const definition = this.data.definition;
        const attributeName = id => definition.attributes.find(attribute => attribute.id === id)?.name ?? null;

        const itemHtml = (kind, item) => {
            let badge = '';
            if (kind === KINDS.skills) badge = `<span class="agst-badge">${escapeHtml(attributeName(item.attribute) ?? 'sem atributo')}</span>`;
            if (kind === KINDS.resources) badge = `<span class="agst-badge">máx. padrão ${item.defaultMax}</span>`;
            if (kind === KINDS.traits) badge = item.options.map(option => `<span class="agst-badge">${escapeHtml(option)}</span>`).join('');
            if (kind === KINDS.trainingLevels) badge = `<span class="agst-badge agst-badge-accent">${formatModifier(item.bonus)}</span>`;
            if (kind === KINDS.stats) {
                const formula = [String(item.base), attributeName(item.attribute)].filter(Boolean).join(' + ');
                badge = `<span class="agst-badge">${escapeHtml(formula)} + bônus</span>${item.defense ? ' <span class="agst-badge agst-badge-accent">Defesa</span>' : ''}`;
            }
            return `
                <div class="agst-sys-item">
                    <div class="agst-sys-item-main">
                        <div><b>${escapeHtml(item.name)}</b> ${badge}</div>
                        ${item.description ? `<div class="agst-muted">${escapeHtml(item.description)}</div>` : ''}
                    </div>
                    <div class="agst-card-actions">
                        <button type="button" class="agst-icon-button" data-sys-action="edit-item" data-kind="${kind}" data-item="${escapeHtml(item.id)}" title="Editar"><i class="fa-solid fa-pen"></i></button>
                        <button type="button" class="agst-icon-button" data-sys-action="delete-item" data-kind="${kind}" data-item="${escapeHtml(item.id)}" title="Excluir"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                </div>`;
        };

        const formHtml = (kind, item) => {
            const withAttribute = kind === KINDS.skills || kind === KINDS.stats;
            const attributeSelect = withAttribute
                ? `<label class="agst-sys-inline">${kind === KINDS.stats ? '+ modificador de' : 'Atributo'}
                    <select class="text_pole" data-form="attribute">
                        <option value="">(nenhum)</option>
                        ${definition.attributes.map((attribute, index) => {
                            const selected = item ? item.attribute === attribute.id : (kind === KINDS.skills && index === 0);
                            return `<option value="${escapeHtml(attribute.id)}"${selected ? ' selected' : ''}>${escapeHtml(attribute.name)}</option>`;
                        }).join('')}
                    </select></label>`
                : '';
            const maxInput = kind === KINDS.resources
                ? `<label class="agst-sys-inline">Máximo padrão <input type="number" class="text_pole agst-number" data-form="defaultMax" min="0" value="${item?.defaultMax ?? 10}"></label>`
                : '';
            const bonusInput = kind === KINDS.trainingLevels
                ? `<label class="agst-sys-inline">Bônus <input type="number" class="text_pole agst-number" data-form="bonus" value="${item?.bonus ?? 5}"></label>`
                : '';
            const optionsInput = kind === KINDS.traits
                ? `<input type="text" class="text_pole" data-form="options" maxlength="2000" placeholder="Sugestões, separadas por vírgula (opcional): Fogo, Vento, Elétrico" value="${escapeHtml(item?.options.join(', ') ?? '')}">`
                : '';
            const statInputs = kind === KINDS.stats
                ? `<label class="agst-sys-inline">Valor base <input type="number" class="text_pole agst-number" data-form="base" value="${item?.base ?? 0}"></label>
                   <label class="checkbox_label"><input type="checkbox" data-form="defense"${item?.defense ? ' checked' : ''}> <span>É a Defesa (CD dos ataques contra o personagem)</span></label>`
                : '';
            return `
                <div class="agst-sys-form" data-kind="${kind}" data-item="${escapeHtml(item?.id ?? 'new')}">
                    <input type="text" class="text_pole" data-form="name" maxlength="60" placeholder="Nome" value="${escapeHtml(item?.name ?? '')}">
                    ${kind === KINDS.stats ? statInputs : ''}${attributeSelect}${maxInput}${bonusInput}${optionsInput}
                    <textarea class="text_pole" data-form="description" rows="3" placeholder="Descrição: a IA lê isto para saber quando usar">${escapeHtml(item?.description ?? '')}</textarea>
                    <div class="agst-sys-form-actions">
                        <button type="button" class="menu_button menu_button_icon" data-sys-action="save-item"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                        <button type="button" class="menu_button" data-sys-action="cancel-edit">Cancelar</button>
                    </div>
                </div>`;
        };

        const section = kind => {
            const { title, single } = KIND_LABELS[kind];
            const items = definition[kind];
            const isEditing = id => this.editing?.kind === kind && this.editing.id === id;
            const rows = items.map(item => (isEditing(item.id) ? formHtml(kind, item) : itemHtml(kind, item))).join('');
            return `
                <div class="agst-sys-section">
                    <div class="agst-sys-section-head">
                        <h4>${title}</h4>
                        <span class="agst-muted">${items.length}</span>
                        <span class="agst-spacer"></span>
                        <button type="button" class="agst-icon-button" data-sys-action="new-item" data-kind="${kind}" title="Novo ${single}"><i class="fa-solid fa-plus"></i></button>
                    </div>
                    ${KIND_HINTS[kind] ? `<div class="agst-muted agst-sys-hint">${KIND_HINTS[kind]}</div>` : ''}
                    ${isEditing('new') ? formHtml(kind, null) : ''}
                    <div class="agst-sys-items">${rows || '<div class="agst-muted agst-list-empty">Nenhum ainda.</div>'}</div>
                </div>`;
        };

        this.paint('rules', `
            <div class="agst-sys-scroll">
                ${this.libraryHtml(library)}
                ${this.diceMethodHtml(definition)}
                ${section(KINDS.attributes)}
                ${section(KINDS.skills)}
                ${section(KINDS.trainingLevels)}
                ${section(KINDS.resources)}
                ${section(KINDS.stats)}
                ${section(KINDS.traits)}
                ${section(KINDS.abilityFields)}
                ${section(KINDS.slots)}
                <div class="agst-sys-note agst-muted">
                    <b>Como funciona:</b> modificador = (valor − 10) ÷ 2, arredondado para baixo
                    (8–9 = −1, 10–11 = +0, 12–13 = +1, 14–15 = +2…). Perícia = modificador do atributo + bônus da perícia.
                    Estatística = base + modificador do atributo + bônus da ficha (ex.: Defesa = 10 + Destreza + armadura).
                    Teste = d20 + perícia, atributo ou estatística contra a dificuldade (CD 10 fácil, 15 médio, 20 difícil),
                    ou contra a Defesa do alvo, num ataque. Sem nível nem XP.
                </div>
                <div class="agst-sys-form-actions">
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="reset-rules"><i class="fa-solid fa-rotate-left"></i><span>Restaurar o padrão</span></button>
                </div>
            </div>`);
        this.body.querySelector('.agst-sys-form [data-form="name"]')?.focus();
    }

    renderPower() {
        this.paint('power', powerTabHtml(this.data, this.system.formNames()));
    }

    /** Muda a configuração do poder a partir do que está na tela. */
    async changePowerForm(change = () => {}) {
        const { power } = this.data.definition;
        const screen = readPowerForm(this.body.querySelector('[data-role="power-config"]'));
        // O que não está na tela (a lista de transformações, por exemplo) continua como está.
        const config = { ...power, ...screen, edge: { ...power.edge, ...screen.edge } };
        // Nome apagado volta ao que era, em vez de sumir com a linha (para tirar, há a lixeira).
        for (const list of ['fields', 'tiers']) {
            for (const item of config[list]) if (!item.name.trim()) item.name = this.data.definition.power[list].find(old => old.id === item.id)?.name ?? item.name;
        }
        change(config);
        await this.system.setPower(config);
        await this.render();
    }

    /** Botões de transformações: na aba Poder (as de todos) e na ficha (usar, liberar, criar as próprias). */
    async onFormAction(action, id) {
        const { definition } = this.data;
        const sheet = this.data.sheets.find(entry => entry.id === this.selectedId);
        const shared = definition.power.formList.find(form => form.id === id);
        const theirs = sheet?.power?.forms.find(form => form.id === id);
        const onDone = () => this.render();
        const own = { system: this.system, definition, sheet, sheetPower: { values: Object.fromEntries((sheet?.power?.fields ?? []).filter(field => field.value !== null).map(field => [field.id, field.value])) }, onDone };
        const use = async options => {
            const result = await this.system.transform(this.selectedId, { ...options, free: true });
            this.activity.add({ tool: 'ui_transform', ok: true, summary: result.summary });
            toastr.info(result.summary, 'Transformação');
        };
        switch (action) {
            case 'form-new':
            case 'form-edit':
                openFormEditor({ system: this.system, definition, form: shared, onDone });
                return;
            case 'form-copy': {
                let name = `${shared.name} (cópia)`;
                for (let n = 2; definition.power.formList.some(form => form.name === name); n++) name = `${shared.name} (cópia ${n})`;
                await this.system.addForms([{ ...shared, id: undefined, name }]);
                break;
            }
            case 'form-delete':
                if (!(await confirmDialog(`Excluir "${shared?.name}"?`, 'Quem está nela volta ao normal.'))) return;
                await this.system.removeForm(id);
                break;
            case 'form-new-own':
            case 'form-edit-own':
                openFormEditor({ ...own, form: action === 'form-new-own' ? null : theirs });
                return;
            case 'form-share-own':
                await this.system.addForms([{ ...theirs, id: undefined }]);
                await this.system.removeForm(id, { sheet: this.selectedId });
                toastr.success(`"${theirs.name}" agora vale para todos.`);
                break;
            case 'form-delete-own':
                if (!(await confirmDialog(`Excluir "${theirs?.name}"?`, `A transformação sai da ficha de ${sheet.name}.`))) return;
                await this.system.removeForm(id, { sheet: this.selectedId });
                break;
            case 'form-unlock':
                if (!(await confirmDialog(`Liberar "${theirs?.name}"?`, `${sheet.name} passa a poder usar esta transformação.`))) return;
                await use({ form: id, action: 'unlock' });
                break;
            case 'form-base':
                if (!sheet?.power?.active.length) return;
                await use({ form: 'base' });
                break;
            case 'form-toggle': {
                let effect;
                if (theirs?.variable && !theirs.active) {
                    const answer = await promptText(theirs.name, formatEffect(theirs.total) || '×2', 'Qual o efeito desta vez? Ex.: ×3, ×10, +5000');
                    if (answer === null || answer === undefined || answer === false) return;
                    effect = readChosenEffect(answer);
                    if (!effect) throw new Error(`Não entendi "${answer}". Use ×3, +1000 ou +30%.`);
                }
                await use({ form: id, action: theirs?.active ? 'leave' : 'enter', effect });
                break;
            }
            default:
                return;
        }
        await this.render();
    }

    /** Seção "Método de rolagem": modelos prontos + campos para personalizar. */
    diceMethodHtml(definition) {
        const dice = definition.dice;
        const option = (value, label, current) => `<option value="${value}"${String(current) === String(value) ? ' selected' : ''}>${label}</option>`;
        const presets = Object.entries(DICE_PRESETS).map(([id, preset]) => `
            <button type="button" class="menu_button agst-preset${dice.preset === id ? ' is-active' : ''}" data-sys-action="apply-preset" data-preset="${id}" title="${escapeHtml(preset.description)}">
                ${escapeHtml(preset.label.split(':')[0])}
            </button>`).join('');
        const current = dice.preset === 'custom' ? 'Personalizado' : DICE_PRESETS[dice.preset]?.label ?? '';
        const skillExample = dice.countMode === 'attribute'
            ? `valor do atributo × d${dice.sides}`
            : `${dice.fixedCount}d${dice.sides}`;
        const keepText = { highest: 'fica o maior', lowest: 'fica o menor', sum: 'soma todos' }[dice.keep];
        const attributeText = { modifier: '+ modificador do atributo', value: '+ valor do atributo', none: '' }[dice.attributeBonus];
        return `
            <div class="agst-sys-section">
                <div class="agst-sys-section-head"><h4>Método de rolagem</h4><span class="agst-muted">${escapeHtml(current)}</span></div>
                <div class="agst-dice-presets">${presets}</div>
                <div class="agst-dice-grid">
                    <label>Quantos dados
                        <select class="text_pole" data-dice="countMode">
                            ${option('fixed', 'Quantidade fixa', dice.countMode)}
                            ${option('attribute', 'Valor do atributo', dice.countMode)}
                        </select>
                    </label>
                    <label>Quantidade fixa
                        <input type="number" class="text_pole" data-dice="fixedCount" min="1" max="30" value="${dice.fixedCount}"${dice.countMode === 'attribute' ? ' disabled' : ''}>
                    </label>
                    <label>Tipo de dado
                        <select class="text_pole" data-dice="sides">
                            ${[4, 6, 8, 10, 12, 20, 100].map(sides => option(sides, `d${sides}`, dice.sides)).join('')}
                        </select>
                    </label>
                    <label>Resultado
                        <select class="text_pole" data-dice="keep">
                            ${option('highest', 'Fica com o maior', dice.keep)}
                            ${option('lowest', 'Fica com o menor', dice.keep)}
                            ${option('sum', 'Soma todos', dice.keep)}
                        </select>
                    </label>
                    <label>Atributo no total
                        <select class="text_pole" data-dice="attributeBonus">
                            ${option('modifier', 'Modificador D&D: (valor − 10) ÷ 2', dice.attributeBonus)}
                            ${option('value', 'O próprio valor', dice.attributeBonus)}
                            ${option('none', 'Não soma (só define os dados)', dice.attributeBonus)}
                        </select>
                    </label>
                    <label>Com 0 dados
                        <select class="text_pole" data-dice="zeroRule">
                            ${option('lowest2', 'Rola 2 e fica com o menor', dice.zeroRule)}
                            ${option('none', 'Rola 1', dice.zeroRule)}
                        </select>
                    </label>
                    <label>20 e 1 naturais
                        <select class="text_pole" data-dice="naturalRule"${dice.sides === 20 ? '' : ' disabled'}>
                            ${option('normal', 'Só marcam crítico', dice.naturalRule)}
                            ${option('auto', '20 sempre acerta, 1 sempre erra', dice.naturalRule)}
                        </select>
                    </label>
                    <label>Valor inicial dos atributos
                        <input type="number" class="text_pole" data-dice="defaultScore" min="0" max="99" value="${definition.defaultScore}">
                    </label>
                    <label>Nome da moeda
                        <input type="text" class="text_pole" data-dice="currency" maxlength="30" value="${escapeHtml(definition.currency)}">
                    </label>
                </div>
                <div class="agst-muted agst-sys-hint">
                    Teste de perícia = <b>${escapeHtml(skillExample)}</b> (${keepText}) ${escapeHtml(attributeText)} + treinamento + modificador extra + itens.
                    Trocar o método não muda os valores já salvos nas fichas: ajuste os atributos se precisar.
                </div>
            </div>`;
    }

    async saveItem(form) {
        const kind = form.dataset.kind;
        const id = form.dataset.item;
        const value = field => form.querySelector(`[data-form="${field}"]`)?.value;
        await this.system.saveItem(kind, {
            id: id === 'new' ? undefined : id,
            name: value('name'),
            description: value('description'),
            attribute: value('attribute') || null,
            defaultMax: value('defaultMax'),
            base: value('base'),
            bonus: value('bonus'),
            options: value('options'),
            defense: form.querySelector('[data-form="defense"]')?.checked === true,
        });
        this.editing = null;
        await this.render();
    }

    // ---------- fichas ----------

    async renderSheets() {
        const { scope, sheets, definition } = this.data;
        if (!sheets.length) {
            this.body.innerHTML = `
                <div class="agst-empty">
                    <i class="fa-solid fa-dice-d20"></i>
                    <p>Abra um chat com um personagem para ver as fichas.</p>
                    <p class="agst-muted">A ficha do jogador é uma por personagem; as de NPC ficam no chat (ou num lorebook, se vinculadas).</p>
                </div>`;
            return;
        }
        const selected = sheets.find(sheet => sheet.id === this.selectedId) ?? sheets[0];
        this.selectedId = selected.id;

        const groups = [['player', 'Jogador'], ['chat', 'NPCs deste chat'], ['lorebook', 'NPCs de lorebooks'], ['bestiary', 'Bestiário']];
        const options = groups.map(([location, label]) => {
            const items = sheets.filter(sheet => sheet.location === location);
            if (!items.length) return '';
            return `<optgroup label="${label}">${items.map(sheet => `<option value="${escapeHtml(sheet.id)}"${sheet.id === selected.id ? ' selected' : ''}>${escapeHtml(sheet.name)}</option>`).join('')}</optgroup>`;
        }).join('');

        const describe = (kind, id) => definition[kind].find(item => item.id === id)?.description ?? '';

        const resources = selected.resources.map((resource, index) => {
            const percent = resource.max > 0 ? Math.round((resource.current / resource.max) * 100) : 0;
            return `
                <div class="agst-res" style="--agst-res-color:${RESOURCE_COLORS[index % RESOURCE_COLORS.length]}" title="${escapeHtml(describe(KINDS.resources, resource.id))}">
                    <div class="agst-res-top">
                        <span class="agst-res-name">${escapeHtml(resource.name)}</span>
                        <div class="agst-res-controls">
                            <button type="button" class="agst-icon-button" data-sys-action="res-delta" data-res="${escapeHtml(resource.id)}" data-delta="-1" title="−1"><i class="fa-solid fa-minus"></i></button>
                            <input type="number" class="text_pole agst-res-input" data-sheet-field="res-current" data-res="${escapeHtml(resource.id)}" value="${resource.current}" min="0" aria-label="${escapeHtml(resource.name)} atual">
                            <span class="agst-muted">/</span>
                            <input type="number" class="text_pole agst-res-input" data-sheet-field="res-max" data-res="${escapeHtml(resource.id)}" value="${resource.max}" min="0" aria-label="${escapeHtml(resource.name)} máximo">
                            <button type="button" class="agst-icon-button" data-sys-action="res-delta" data-res="${escapeHtml(resource.id)}" data-delta="1" title="+1"><i class="fa-solid fa-plus"></i></button>
                        </div>
                    </div>
                    <div class="agst-res-bar"><div class="agst-res-fill" style="width:${Math.max(0, Math.min(100, percent))}%"></div></div>
                </div>`;
        }).join('');

        // No D&D o destaque do atributo é o modificador; nos outros métodos, a rolagem ("2d20", "1d20+3").
        const dndStyle = definition.dice.attributeBonus === 'modifier' && definition.dice.countMode === 'fixed';
        const attributes = selected.attributes.map(attribute => `
            <div class="agst-attr" title="${escapeHtml(describe(KINDS.attributes, attribute.id))}">
                <div class="agst-attr-name">${escapeHtml(attribute.name)}</div>
                <div class="agst-mod">${escapeHtml(dndStyle ? formatModifier(attribute.modifier) : attribute.roll)}</div>
                <div class="agst-attr-row">
                    <input type="number" class="text_pole agst-attr-input" data-sheet-field="attr" data-id="${escapeHtml(attribute.id)}" value="${attribute.score}" min="0" max="99" aria-label="${escapeHtml(attribute.name)}">
                    <button type="button" class="agst-icon-button agst-roll" data-sys-action="roll" data-check="${escapeHtml(attribute.id)}" title="Rolar ${escapeHtml(attribute.name)}: ${escapeHtml(attribute.roll)}"><i class="fa-solid fa-dice-d20"></i></button>
                </div>
            </div>`).join('');

        const levels = definition.trainingLevels;
        const skills = selected.skills.map(skill => {
            const training = levels.length
                ? `<select class="text_pole agst-training-select" data-sheet-field="training" data-id="${escapeHtml(skill.id)}" aria-label="Treinamento em ${escapeHtml(skill.name)}">
                        <option value="">—</option>
                        ${levels.map(level => `<option value="${escapeHtml(level.id)}"${skill.training === level.id ? ' selected' : ''}>${escapeHtml(level.name)} (${formatModifier(level.bonus)})</option>`).join('')}
                   </select>`
                : '';
            const breakdown = [
                skill.trainingName ? `${skill.trainingName} ${formatModifier(skill.trainingBonus)}` : null,
                skill.bonus ? `modificador ${formatModifier(skill.bonus)}` : null,
                skill.itemBonus ? `itens ${formatModifier(skill.itemBonus)}` : null,
                skill.conditionBonus ? `condições ${formatModifier(skill.conditionBonus)}` : null,
            ].filter(Boolean).join(', ');
            return `
            <div class="agst-skill" title="${escapeHtml(describe(KINDS.skills, skill.id))}">
                <span class="agst-skill-name">${escapeHtml(skill.name)} <span class="agst-muted">${escapeHtml(skill.attribute ? abbreviation(skill.attribute) : '—')}</span></span>
                ${training}
                <input type="number" class="text_pole agst-skill-input" data-sheet-field="skill" data-id="${escapeHtml(skill.id)}" value="${skill.bonus}" title="Modificador extra (não fixo)" aria-label="Modificador extra de ${escapeHtml(skill.name)}">
                <span class="agst-mod agst-roll-formula" title="${escapeHtml(breakdown || 'sem bônus')}">${escapeHtml(skill.roll)}</span>
                <button type="button" class="agst-icon-button agst-roll" data-sys-action="roll" data-check="${escapeHtml(skill.id)}" title="Rolar ${escapeHtml(skill.name)}: ${escapeHtml(skill.roll)}"><i class="fa-solid fa-dice-d20"></i></button>
            </div>`;
        }).join('');

        const stats = selected.stats.map(stat => {
            const formula = [String(stat.base), stat.attribute ? `${abbreviation(stat.attribute)}` : null].filter(Boolean).join(' + ');
            return `
            <div class="agst-attr agst-stat${stat.defense ? ' is-defense' : ''}" title="${escapeHtml(describe(KINDS.stats, stat.id))}">
                <div class="agst-attr-name">${stat.defense ? '<i class="fa-solid fa-shield-halved"></i> ' : ''}${escapeHtml(stat.name)}</div>
                <div class="agst-mod">${stat.total}</div>
                <div class="agst-muted agst-stat-formula">${escapeHtml(formula)} + bônus${stat.itemBonus ? ` (${formatModifier(stat.itemBonus)} itens)` : ''}</div>
                <div class="agst-attr-row">
                    <input type="number" class="text_pole agst-attr-input" data-sheet-field="stat" data-id="${escapeHtml(stat.id)}" value="${stat.bonus}" aria-label="Bônus de ${escapeHtml(stat.name)}" title="Bônus (armadura, itens…)">
                    ${stat.defense ? '' : `<button type="button" class="agst-icon-button agst-roll" data-sys-action="roll" data-check="${escapeHtml(stat.id)}" title="Rolar ${escapeHtml(stat.name)}: d20 ${formatModifier(stat.total)}"><i class="fa-solid fa-dice-d20"></i></button>`}
                </div>
            </div>`;
        }).join('');

        const abilities = this.abilitiesHtml(selected, definition);
        const equipment = this.equipmentHtml(selected, definition);

        let linkSection = '';
        if (selected.location === 'chat' || selected.location === 'lorebook') {
            if (selected.link) {
                linkSection = `
                    <h5>Vínculo com lorebook</h5>
                    <div class="agst-sys-link">
                        <i class="fa-solid fa-link"></i>
                        <span><b>${escapeHtml(selected.link.book)}</b> · #${selected.link.uid} ${escapeHtml(selected.link.title ?? '')}</span>
                        <span class="agst-spacer"></span>
                        <button type="button" class="menu_button" data-sys-action="unlink">Desvincular</button>
                    </div>
                    <div class="agst-muted">Esta ficha aparece em todo chat onde esse lorebook estiver ativo.</div>`;
            } else {
                const books = await this.lore.bookNames().catch(() => []);
                linkSection = `
                    <h5>Vínculo com lorebook</h5>
                    <div class="agst-sys-link-form">
                        <select class="text_pole" data-role="link-book">
                            <option value="">Lorebook…</option>
                            ${books.map(book => `<option value="${escapeHtml(book)}">${escapeHtml(book)}</option>`).join('')}
                        </select>
                        <select class="text_pole" data-role="link-entry" disabled><option value="">Entrada…</option></select>
                        <button type="button" class="menu_button" data-sys-action="link">Vincular</button>
                    </div>
                    <div class="agst-muted">Vincule à entrada do personagem para a ficha valer em outros chats.</div>`;
            }
        }

        const context = [];
        if (scope.characterName) context.push(`Personagem: <b>${escapeHtml(scope.characterName)}</b>`);
        if (!scope.hasChat) context.push('nenhum chat aberto');

        if (selected.location === 'bestiary') context.push('modelo do bestiário: o que você muda aqui vale para as próximas cópias');

        this.paint(`sheet:${selected.id}`, `
            <div class="agst-sys-scroll">
                <div class="agst-list-toolbar">
                    ${this.cameFromNpcs && this.goBack ? '<button type="button" class="menu_button menu_button_icon" data-sys-action="back-to-npcs"><i class="fa-solid fa-arrow-left"></i><span>NPCs</span></button>' : ''}
                    <select class="text_pole agst-sheet-select" data-role="sheet-select">${options}</select>
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="new-npc"${scope.hasChat ? '' : ' disabled'}><i class="fa-solid fa-user-plus"></i><span>NPC</span></button>
                    ${selected.location !== 'player' ? '<button type="button" class="agst-icon-button" data-sys-action="delete-sheet" title="Excluir ficha"><i class="fa-solid fa-trash-can"></i></button>' : ''}
                </div>
                ${context.length ? `<div class="agst-muted agst-sys-context">${context.join(' · ')}</div>` : ''}
                <div class="agst-sheet">
                    <div class="agst-sheet-head">
                        <input type="text" class="text_pole agst-sheet-name" data-sheet-field="name" maxlength="60" value="${escapeHtml(selected.name)}" aria-label="Nome">
                        <span class="agst-badge">${LOCATION_LABELS[selected.location]}</span>
                    </div>
                    ${tagsHtml(selected, [...new Set(sheets.flatMap(sheet => sheet.tags))])}
                    <div class="agst-sys-form-actions agst-sheet-tools">
                        <button type="button" class="menu_button menu_button_icon" data-sys-action="sheet-ai" title="Descreva o que quer e a IA muda a ficha, com prévia"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Mexer com IA</span></button>
                        ${this.beforeAi?.id === selected.id ? '<button type="button" class="menu_button menu_button_icon" data-sys-action="sheet-ai-undo" title="A ficha volta a ser o que era antes da IA mexer"><i class="fa-solid fa-rotate-left"></i><span>Desfazer IA</span></button>' : ''}
                    </div>
                    ${this.profileHtml(selected)}
                    ${looksHtml(selected, { open: this.looksOpen, form: this.lookForm, known: sheets.flatMap(sheet => sheet.body.map(part => part.name)) })}
                    <div class="agst-sheet-extra">
                        <label class="agst-money" title="Dinheiro (${escapeHtml(selected.currency)})"><i class="fa-solid fa-coins"></i>
                            <input type="number" class="text_pole agst-number" data-sheet-field="money" min="0" value="${selected.money}" aria-label="${escapeHtml(selected.currency)}">
                            <span class="agst-muted">${escapeHtml(selected.currency)}</span>
                        </label>
                        ${selected.location !== 'player' ? `<label class="agst-attitude" title="Como este NPC se sente sobre o jogador"><i class="fa-solid fa-handshake"></i>
                            <input type="text" class="text_pole" data-sheet-field="attitude" list="agst-attitudes" maxlength="60" placeholder="disposição" value="${escapeHtml(selected.attitude)}">
                            <datalist id="agst-attitudes">${ATTITUDES.map(a => `<option value="${a}"></option>`).join('')}</datalist>
                        </label>` : ''}
                        <span class="agst-spacer"></span>
                        <span class="agst-free-roll">
                            <input type="text" class="text_pole" data-role="free-dice" maxlength="60" placeholder="2d6+3" aria-label="Rolar dados">
                            <button type="button" class="agst-icon-button agst-roll" data-sys-action="free-roll" title="Rolar a expressão (pode usar atributos: 1d8+FOR)"><i class="fa-solid fa-dice"></i></button>
                        </span>
                    </div>
                    <div class="agst-sys-section-head">
                        <h5>Recursos</h5>
                        <span class="agst-spacer"></span>
                        ${selected.resources.length ? '<button type="button" class="menu_button menu_button_icon agst-rest" data-sys-action="rest" title="Descanso curto ou longo"><i class="fa-solid fa-bed"></i><span>Descansar</span></button>' : ''}
                    </div>
                    <div class="agst-res-list">${resources || '<div class="agst-muted">Nenhum recurso nas regras.</div>'}</div>
                    ${this.conditionsHtml(selected, definition)}
                    ${traitsHtml(selected, { adding: this.addingTrait })}
                    ${sheetPowerHtml(selected)}
                    ${stats ? `<h5>Estatísticas</h5><div class="agst-attr-grid">${stats}</div>` : ''}
                    <h5>Atributos</h5>
                    <div class="agst-attr-grid">${attributes || '<div class="agst-muted">Nenhum atributo nas regras.</div>'}</div>
                    <h5>Perícias</h5>
                    <div class="agst-skill-list">${skills || '<div class="agst-muted">Nenhuma perícia nas regras.</div>'}</div>
                    ${this.targetHtml(selected)}
                    <div class="agst-sys-section-head">
                        <h5>Habilidades</h5>
                        <span class="agst-muted">${selected.abilities.length}</span>
                        <span class="agst-spacer"></span>
                        <button type="button" class="agst-icon-button" data-sys-action="ai-ability" title="Criar habilidade com IA"><i class="fa-solid fa-wand-magic-sparkles"></i></button>
                        <button type="button" class="agst-icon-button" data-sys-action="new-ability" title="Nova habilidade"><i class="fa-solid fa-plus"></i></button>
                    </div>
                    <div class="agst-ability-list">${abilities}</div>
                    ${equipment}
                    ${linkSection}
                    <h5>Notas</h5>
                    <textarea class="text_pole agst-sheet-notes" data-sheet-field="notes" rows="4" placeholder="Equipamento, condições, traços…">${escapeHtml(selected.notes)}</textarea>
                </div>
            </div>`);
    }

    openAssistant(prompt = '') {
        return openSheetAssistant({
            system: this.system, lore: this.lore, prompt,
            canTransform: Boolean(this.data.definition.power.enabled && this.data.definition.power.forms),
            sheet: this.data.sheets.find(sheet => sheet.id === this.selectedId),
            onDone: async ({ before }) => {
                this.beforeAi = before;
                await this.render();
                this.afterAiStamp = this.data.sheets.find(sheet => sheet.id === before.id)?.updatedAt;
            },
        });
    }

    bodyOfSelected() {
        return this.data.sheets.find(sheet => sheet.id === this.selectedId)?.body ?? [];
    }

    /** Abre o formulário de uma parte: 'new', 'general' ou a posição dela. */
    async openLook(index) {
        const { profile, body } = this.data.sheets.find(sheet => sheet.id === this.selectedId);
        this.looksOpen = true;
        this.lookForm = index === 'new' ? { index, name: '', description: '' }
            : index === 'general' ? { index, name: 'No geral', description: profile.appearance }
                : { index: Number(index), ...body[Number(index)] };
        await this.render();
        this.focusLook(index === 'new' ? 'name' : 'description');
    }

    focusLook(field) {
        const input = this.body.querySelector(`[data-look="${field}"]`);
        input?.focus();
        input?.setSelectionRange(input.value.length, input.value.length);
    }

    async saveLook() {
        const { index, name, description } = this.lookForm;
        if (index === 'general') {
            await this.system.updateSheet(this.selectedId, { appearance: description });
        } else {
            const body = this.bodyOfSelected();
            if (!name.trim()) {
                toastr.info('Escreva qual é a parte, como Cabelo ou Olhos.');
                this.focusLook('name');
                return;
            }
            const same = findPart(body, name);
            if (same >= 0 && same !== index) {
                toastr.info(`Esta ficha já tem "${body[same].name}". Toque nela para mudar a descrição.`);
                this.focusLook('name');
                return;
            }
            const part = { name, description };
            await this.system.updateSheet(this.selectedId, { bodyList: index === 'new' ? [...body, part] : body.map((old, position) => (position === index ? part : old)) });
        }
        this.lookForm = null;
        await this.render();
    }

    async deleteLook() {
        const { index, name } = this.lookForm;
        if (!(await confirmDialog(`Excluir ${name.trim() || 'esta parte'}?`, 'A descrição desta parte sai da ficha.'))) return;
        await this.system.updateSheet(this.selectedId, index === 'general' ? { appearance: '' } : { bodyList: this.bodyOfSelected().filter((part, position) => position !== index) });
        this.lookForm = null;
        await this.render();
    }

    /** Papel e ameaça (NPCs) e quem é a pessoa ou criatura. */
    profileHtml(sheet) {
        const player = sheet.location === 'player';
        // Fechado por padrão, com uma amostra: no jogo, a Vida e os ataques vêm primeiro.
        const { profile } = sheet;
        const sample = profile.description || profile.personality || profile.goal || (player ? 'descrição, personalidade, objetivo' : 'descrição, personalidade, objetivo, segredo');
        const fields = Object.entries(PROFILE_LABELS).filter(([field]) => !(player && field === 'secret'));
        const type = `<label>Tipo <input type="text" class="text_pole" data-sheet-field="profile" data-profile="type" maxlength="80" placeholder="${player ? 'ninja, elfa, mercenário…' : 'ferreiro, fera, morto-vivo…'}" value="${escapeHtml(profile.type)}"></label>`;
        return `
            ${player ? '' : `<div class="agst-ability-grid agst-npc-profile">
                <label>Papel <select class="text_pole" data-sheet-field="role">${roleOptions(sheet.role)}</select></label>
                <label title="Trocar refaz atributos, Vida, defesa e treinamento">Ameaça <select class="text_pole" data-sheet-field="threat">${threatOptions(sheet.threat)}</select></label>
                ${type}
            </div>`}
            <details class="agst-npc-details" data-role="profile-details"${this.profileOpen ? ' open' : ''}>
                <summary>Quem é <span class="agst-muted">${escapeHtml(sample)}</span></summary>
                ${player ? type : ''}
                ${fields.map(([field, [label, hint]]) => `
                    <label class="agst-field">${label}
                        <textarea class="text_pole" data-sheet-field="profile" data-profile="${field}" rows="${field === 'description' ? 5 : 2}" placeholder="${hint}">${escapeHtml(profile[field])}</textarea>
                    </label>${field === 'description' ? `<button type="button" class="menu_button menu_button_icon agst-about" data-sys-action="about-fill"><i class="fa-solid fa-file-import"></i><span>Trazer ${player ? 'da persona' : sheet.link ? 'do lorebook' : 'do card'}</span></button>` : ''}`).join('')}
            </details>`;
    }

    /** Fichas que podem ser alvo de quem está aberto (modelos do bestiário não entram em cena). */
    targetsOf(sheet) {
        if (sheet.location === 'bestiary') return [];
        return this.data.sheets.filter(other => other.id !== sheet.id && other.location !== 'bestiary');
    }

    targetHtml(sheet) {
        const others = this.targetsOf(sheet);
        if (!others.length) return '';
        if (!others.some(other => other.id === this.targetId)) this.targetId = '';
        return `
            <label class="agst-target" title="Com um alvo, o ataque rola contra a defesa dele e o dano já sai da Vida">
                <i class="fa-solid fa-crosshairs"></i> <span>Alvo dos ataques e habilidades</span>
                <select class="text_pole" data-role="target">
                    <option value="">(nenhum: só rola)</option>
                    ${others.map(other => `<option value="${escapeHtml(other.id)}"${other.id === this.targetId ? ' selected' : ''}>${escapeHtml(other.name)}${other.resources[0] ? ` (${other.resources[0].current}/${other.resources[0].max})` : ''}</option>`).join('')}
                </select>
            </label>`;
    }

    /** Lista de habilidades da ficha; a que está em edição vira formulário. */
    abilitiesHtml(sheet, definition) {
        const checkOptions = current => [
            '<option value="">(sempre funciona, sem teste)</option>',
            `<optgroup label="Perícias">${sheet.skills.map(s => `<option value="${escapeHtml(s.id)}"${current === s.id ? ' selected' : ''}>${escapeHtml(s.name)} (${formatModifier(s.total)})</option>`).join('')}</optgroup>`,
            `<optgroup label="Atributos">${sheet.attributes.map(a => `<option value="${escapeHtml(a.id)}"${current === a.id ? ' selected' : ''}>${escapeHtml(a.name)} (${formatModifier(a.modifier)})</option>`).join('')}</optgroup>`,
        ].join('');
        const resourceOptions = current => sheet.resources
            .map((r, index) => `<option value="${escapeHtml(r.id)}"${(current ? current === r.id : r.id === 'mana' || (index === 1 && !sheet.resources.some(x => x.id === 'mana'))) ? ' selected' : ''}>${escapeHtml(r.name)}</option>`)
            .join('');

        const form = ability => `
            <div class="agst-sys-form agst-ability-form" data-ability="${escapeHtml(ability?.id ?? 'new')}">
                <input type="text" class="text_pole" data-ability-field="name" maxlength="60" placeholder="Nome (ex.: Bola de Fogo)" value="${escapeHtml(ability?.name ?? '')}">
                <textarea class="text_pole" data-ability-field="description" rows="2" placeholder="O que faz">${escapeHtml(ability?.description ?? '')}</textarea>
                <div class="agst-ability-grid">
                    <label>Custo
                        <span class="agst-sys-inline">
                            <input type="number" class="text_pole agst-number" data-ability-field="cost" min="0" value="${ability?.cost?.amount ?? 0}">
                            <select class="text_pole" data-ability-field="costResource">${resourceOptions(ability?.cost?.resourceId)}</select>
                        </span>
                    </label>
                    <label>Teste para acertar
                        <select class="text_pole" data-ability-field="check">${checkOptions(ability?.check ?? null)}</select>
                    </label>
                    <label>Efeito
                        <input type="text" class="text_pole" data-ability-field="effect" maxlength="300" placeholder="ex.: 2d6+FOR ou texto" value="${escapeHtml(ability?.effect ?? '')}">
                    </label>
                    <label>O efeito
                        <select class="text_pole" data-ability-field="effectMode">
                            ${[['none', 'só rola / descreve'], ['damage', 'causa dano no alvo'], ['heal', 'cura o alvo (ou a si)']].map(([value, label]) => `<option value="${value}"${(ability?.effectMode ?? 'none') === value ? ' selected' : ''}>${label}</option>`).join('')}
                        </select>
                    </label>
                    ${definition.abilityFields.map(field => `
                        <label title="${escapeHtml(field.description)}">${escapeHtml(field.name)}
                            <input type="text" class="text_pole" data-ability-extra="${escapeHtml(field.id)}" maxlength="500" value="${escapeHtml(ability?.fields.find(f => f.id === field.id)?.value ?? '')}">
                        </label>`).join('')}
                </div>
                <div class="agst-sys-form-actions">
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="save-ability"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                    <button type="button" class="menu_button" data-sys-action="cancel-ability">Cancelar</button>
                </div>
            </div>`;

        const card = ability => {
            const badges = [];
            if (ability.cost) badges.push(`<span class="agst-badge">${ability.cost.amount} ${escapeHtml(ability.cost.resource)}</span>`);
            if (ability.checkName) badges.push(`<span class="agst-badge">teste: ${escapeHtml(ability.checkName)}</span>`);
            const mode = { damage: 'dano ', heal: 'cura ' }[ability.effectMode] ?? '';
            if (ability.effect) badges.push(`<span class="agst-badge agst-badge-accent">${mode}${escapeHtml(ability.effect)}</span>`);
            const extras = ability.fields.filter(field => field.value)
                .map(field => `<span class="agst-ability-extra"><b>${escapeHtml(field.name)}:</b> ${escapeHtml(field.value)}</span>`).join('');
            return `
                <div class="agst-sys-item agst-ability">
                    <div class="agst-sys-item-main">
                        <div><b>${escapeHtml(ability.name)}</b> ${badges.join(' ')}</div>
                        ${ability.description ? `<div class="agst-muted">${escapeHtml(ability.description)}</div>` : ''}
                        ${extras ? `<div class="agst-ability-extras">${extras}</div>` : ''}
                    </div>
                    <div class="agst-card-actions">
                        <button type="button" class="agst-icon-button agst-roll" data-sys-action="use-ability" data-ability="${escapeHtml(ability.id)}" title="Usar (paga o custo e rola)"><i class="fa-solid fa-wand-sparkles"></i></button>
                        <button type="button" class="agst-icon-button" data-sys-action="edit-ability" data-ability="${escapeHtml(ability.id)}" title="Editar"><i class="fa-solid fa-pen"></i></button>
                        <button type="button" class="agst-icon-button" data-sys-action="delete-ability" data-ability="${escapeHtml(ability.id)}" title="Excluir"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                </div>`;
        };

        const rows = sheet.abilities.map(ability => (this.editingAbility === ability.id ? form(ability) : card(ability))).join('');
        const empty = '<div class="agst-muted agst-list-empty">Nenhuma habilidade. Toque em + para criar (magias, golpes, poderes).</div>';
        return `${this.editingAbility === 'new' ? form(null) : ''}${rows || (this.editingAbility === 'new' ? '' : empty)}`;
    }

    /** Condições (Envenenado, Caído...): lista com remover e um formulário curto para adicionar. */
    conditionsHtml(selected, definition) {
        const list = selected.conditions.map(condition => `
            <div class="agst-condition" title="${escapeHtml(condition.description || '')}">
                <span><b>${escapeHtml(condition.name)}</b>${condition.value ? ` <span class="agst-muted">${formatModifier(condition.value)} ${escapeHtml(condition.targetName ?? '')}</span>` : ''}${condition.rounds ? ` <span class="agst-badge">${condition.rounds} rod.</span>` : ''}</span>
                <button type="button" class="agst-icon-button" data-sys-action="remove-condition" data-condition="${escapeHtml(condition.name)}" title="Remover"><i class="fa-solid fa-xmark"></i></button>
            </div>`).join('');
        const option = (id, name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
        return `
            <div class="agst-sys-section-head"><h5>Condições</h5><span class="agst-muted">${selected.conditions.length || ''}</span></div>
            <div class="agst-condition-list">${list || '<span class="agst-muted">Nenhuma.</span>'}</div>
            <div class="agst-map-add agst-condition-add">
                <input type="text" class="text_pole" data-role="cond-name" maxlength="60" placeholder="Nova condição (ex.: Envenenado)">
                <select class="text_pole" data-role="cond-target" aria-label="Afeta">
                    <option value="">sem modificador</option>
                    <option value="checks">todos os testes</option>
                    <optgroup label="Estatísticas">${definition.stats.map(s => option(s.id, s.name)).join('')}</optgroup>
                    <optgroup label="Atributos">${definition.attributes.map(a => option(a.id, a.name)).join('')}</optgroup>
                    <optgroup label="Perícias">${definition.skills.map(s => option(s.id, s.name)).join('')}</optgroup>
                </select>
                <input type="number" class="text_pole agst-number" data-role="cond-value" placeholder="±" title="Modificador (ex.: -2)">
                <input type="number" class="text_pole agst-number" data-role="cond-rounds" min="1" placeholder="rodadas" title="Duração em rodadas de combate (vazio = até remover)">
                <button type="button" class="menu_button" data-sys-action="add-condition">Adicionar</button>
            </div>`;
    }

    /** Equipamento (partes do corpo) e mochila; o item em edição vira formulário. */
    equipmentHtml(sheet, definition) {
        const targets = [
            ...sheet.stats.map(stat => ({ id: stat.id, name: stat.name })),
            ...sheet.skills.map(skill => ({ id: skill.id, name: skill.name })),
        ];
        const checks = [...definition.skills, ...definition.attributes];
        const canGive = this.targetsOf(sheet).length > 0;
        const option = (value, label, selected) => `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
        const form = item => `
            <div class="agst-sys-form agst-item-form" data-item-id="${escapeHtml(item?.id ?? 'new')}" data-kind="${escapeHtml(item?.kind ?? 'other')}">
                <div class="agst-item-form-row">
                    <input type="text" class="text_pole" data-item-field="name" maxlength="60" placeholder="Nome (ex.: Espada longa)" value="${escapeHtml(item?.name ?? '')}">
                    <label class="agst-sys-inline">Qtd. <input type="number" class="text_pole agst-number" data-item-field="quantity" min="0" value="${item?.quantity ?? 1}"></label>
                </div>
                <textarea class="text_pole" data-item-field="description" rows="2" placeholder="Descrição (aparência, propriedades, história…)">${escapeHtml(item?.description ?? '')}</textarea>
                <div class="agst-ability-grid">
                    <label>Tipo
                        <select class="text_pole" data-item-field="kind">
                            ${Object.entries(ITEM_KINDS).map(([id, label]) => option(id, label, (item?.kind ?? 'other') === id)).join('')}
                        </select>
                    </label>
                    <label>Valor (${escapeHtml(definition.currency)})
                        <input type="number" class="text_pole" data-item-field="value" min="0" value="${item?.value ?? 0}">
                    </label>
                </div>
                <div class="agst-ability-grid agst-if-weapon">
                    <label>Teste de ataque
                        <select class="text_pole" data-item-field="attack">
                            <option value="">(sem teste: sempre acerta)</option>
                            ${checks.map(check => option(check.id, check.name, item?.attack === check.id)).join('')}
                        </select>
                    </label>
                    <label>Dano <input type="text" class="text_pole" data-item-field="damage" maxlength="60" placeholder="1d8+FOR, 3d6…" value="${escapeHtml(item?.damage ?? '')}"></label>
                    <label>Tipo de dano <input type="text" class="text_pole" data-item-field="damageType" maxlength="40" placeholder="corte, fogo…" value="${escapeHtml(item?.damageType ?? '')}"></label>
                    <label>Alcance <input type="text" class="text_pole" data-item-field="range" maxlength="40" placeholder="corpo a corpo, 30 m…" value="${escapeHtml(item?.range ?? '')}"></label>
                    <label title="A partir de qual resultado e por quanto multiplica os dados do dano">Crítico <input type="text" class="text_pole" data-item-field="crit" maxlength="10" placeholder="20/x2 (ex.: 19, x3, 19/x3)" value="${escapeHtml(item?.crit ?? '')}"></label>
                </div>
                <div class="agst-ability-grid agst-if-effect">
                    <label>Efeito ao usar <input type="text" class="text_pole" data-item-field="effect" maxlength="300" placeholder="2d4+2" value="${escapeHtml(item?.effect ?? '')}"></label>
                    <label>Em qual recurso
                        <select class="text_pole" data-item-field="effectResource">
                            ${definition.resources.map((resource, index) => option(resource.id, resource.name, item?.effectResource ? item.effectResource === resource.id : index === 0)).join('')}
                        </select>
                    </label>
                    <label>Como
                        <select class="text_pole" data-item-field="effectMode">
                            ${option('heal', 'recupera', (item?.effectMode ?? 'heal') === 'heal')}${option('damage', 'causa dano', item?.effectMode === 'damage')}${option('none', 'só rola / descreve', item?.effectMode === 'none')}
                        </select>
                    </label>
                </div>
                <div class="agst-ability-grid">
                    <label>Onde está
                        <select class="text_pole" data-item-field="slot">
                            <option value="">Mochila</option>
                            <option value="natural"${item?.natural ? ' selected' : ''}>Natural (garras, presas…)</option>
                            ${definition.slots.map(slot => `<option value="${escapeHtml(slot.id)}"${item?.slot === slot.id ? ' selected' : ''}>Equipado: ${escapeHtml(slot.name)}</option>`).join('')}
                        </select>
                    </label>
                    <label>Bônus quando equipado
                        <span class="agst-sys-inline">
                            <select class="text_pole" data-item-field="bonusTarget">
                                <option value="">(nenhum)</option>
                                ${targets.map(target => `<option value="${escapeHtml(target.id)}"${item?.bonus?.target === target.id ? ' selected' : ''}>${escapeHtml(target.name)}</option>`).join('')}
                            </select>
                            <input type="number" class="text_pole agst-number" data-item-field="bonusValue" value="${item?.bonus?.value ?? 0}">
                        </span>
                    </label>
                </div>
                <div class="agst-sys-form-actions">
                    <button type="button" class="menu_button menu_button_icon" data-sys-action="save-sheet-item"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                    <button type="button" class="menu_button" data-sys-action="cancel-sheet-item">Cancelar</button>
                </div>
            </div>`;
        const card = item => `
            <div class="agst-item-card">
                <div class="agst-item-main">
                    <div>${KIND_ICONS[item.kind] ? `<i class="fa-solid ${KIND_ICONS[item.kind]} agst-item-kind" title="${ITEM_KINDS[item.kind]}"></i> ` : ''}<b>${escapeHtml(item.name)}</b>${item.quantity !== 1 ? ` <span class="agst-muted">×${item.quantity}</span>` : ''}
                        ${item.bonus ? ` <span class="agst-badge agst-badge-accent">${formatModifier(item.bonus.value)} ${escapeHtml(item.bonus.targetName)}</span>` : ''}
                        ${item.value ? ` <span class="agst-badge">${item.value} ${escapeHtml(definition.currency)}</span>` : ''}</div>
                    ${itemLabel(item) ? `<div class="agst-item-stats">${escapeHtml(itemLabel(item))}</div>` : ''}
                    ${item.description ? `<div class="agst-muted">${escapeHtml(item.description)}</div>` : ''}
                </div>
                <div class="agst-card-actions">
                    ${item.kind === 'weapon' && (item.damage || item.attack) ? `<button type="button" class="agst-icon-button agst-roll" data-sys-action="use-item" data-item-id="${escapeHtml(item.id)}" title="Atacar: rola o ataque e o dano"><i class="fa-solid fa-khanda"></i></button>` : ''}
                    ${item.kind !== 'weapon' && item.effect ? `<button type="button" class="agst-icon-button agst-roll" data-sys-action="use-item" data-item-id="${escapeHtml(item.id)}" title="Usar${item.kind === 'consumable' ? ' (gasta 1)' : ''}"><i class="fa-solid fa-flask"></i></button>` : ''}
                    ${!item.natural && (!item.slot || item.quantity > 1) ? `
                    <button type="button" class="agst-icon-button" data-sys-action="item-qty" data-item-id="${escapeHtml(item.id)}" data-delta="-1" title="−1 (usar/gastar)"><i class="fa-solid fa-minus"></i></button>
                    <button type="button" class="agst-icon-button" data-sys-action="item-qty" data-item-id="${escapeHtml(item.id)}" data-delta="1" title="+1"><i class="fa-solid fa-plus"></i></button>` : ''}
                    ${!item.natural && canGive ? `<button type="button" class="agst-icon-button" data-sys-action="give-item" data-item-id="${escapeHtml(item.id)}" title="Dar para outra ficha"><i class="fa-solid fa-hand-holding"></i></button>` : ''}
                    <button type="button" class="agst-icon-button" data-sys-action="edit-sheet-item" data-item-id="${escapeHtml(item.id)}" title="Editar / mover"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" class="agst-icon-button" data-sys-action="delete-sheet-item" data-item-id="${escapeHtml(item.id)}" title="Excluir"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </div>`;
        const render = item => (this.editingItem === item.id ? form(item) : card(item));
        const slots = definition.slots.map(slot => {
            const worn = sheet.items.filter(item => item.slot === slot.id);
            return `
                <div class="agst-slot">
                    <div class="agst-slot-name" title="${escapeHtml(slot.description)}">${escapeHtml(slot.name)}</div>
                    <div class="agst-slot-items">${worn.map(render).join('') || '<span class="agst-muted">—</span>'}</div>
                </div>`;
        }).join('');
        const natural = sheet.items.filter(item => item.natural);
        const backpack = sheet.items.filter(item => !item.slot && !item.natural);
        return `
            <div class="agst-sys-section-head">
                <h5>Equipamento</h5>
                <span class="agst-spacer"></span>
                <button type="button" class="agst-icon-button" data-sys-action="ai-item" title="Criar item com IA"><i class="fa-solid fa-wand-magic-sparkles"></i></button>
                <button type="button" class="agst-icon-button" data-sys-action="new-sheet-item" title="Novo item"><i class="fa-solid fa-plus"></i></button>
            </div>
            ${this.editingItem === 'new' ? form(null) : ''}
            <div class="agst-slots">${slots || '<div class="agst-muted">Nenhuma parte do corpo nas regras.</div>'}</div>
            ${natural.length ? `<h5><i class="fa-solid fa-paw"></i> Ataques naturais</h5><div class="agst-item-list">${natural.map(render).join('')}</div>` : ''}
            <h5><i class="fa-solid fa-suitcase"></i> Mochila <span class="agst-muted">${backpack.reduce((total, item) => total + item.quantity, 0)}</span></h5>
            <div class="agst-item-list">${backpack.map(render).join('') || '<div class="agst-muted agst-list-empty">Mochila vazia.</div>'}</div>`;
    }

    async saveSheetItem(formElement) {
        const id = formElement.dataset.itemId;
        const value = field => formElement.querySelector(`[data-item-field="${field}"]`)?.value ?? '';
        const input = {
            name: value('name'),
            description: value('description'),
            quantity: value('quantity') || 1,
            slot: value('slot') || null,
            bonusTarget: value('bonusTarget') || null,
            bonusValue: value('bonusValue') || 0,
            kind: value('kind') || 'other',
            value: value('value') || 0,
        };
        if (input.kind === 'weapon') {
            Object.assign(input, { attack: value('attack') || null, damage: value('damage'), damageType: value('damageType'), range: value('range'), crit: value('crit') });
        }
        if (input.kind !== 'weapon') {
            Object.assign(input, { effect: value('effect'), effectResource: value('effectResource') || null, effectMode: value('effectMode') || 'heal' });
        }
        if (id === 'new') await this.system.editItem(this.selectedId, { action: 'add', ...input });
        else await this.system.editItem(this.selectedId, { action: 'update', item: id, ...input });
        this.editingItem = null;
        await this.render();
    }

    async saveAbility(formElement) {
        const id = formElement.dataset.ability;
        const value = field => formElement.querySelector(`[data-ability-field="${field}"]`)?.value ?? '';
        const fields = [...formElement.querySelectorAll('[data-ability-extra]')]
            .map(input => ({ id: input.dataset.abilityExtra, value: input.value }));
        const input = {
            name: value('name'),
            description: value('description'),
            cost: value('cost') || 0,
            costResource: value('costResource') || undefined,
            check: value('check') || null,
            effect: value('effect'),
            effectMode: value('effectMode') || 'none',
            fields,
        };
        if (id === 'new') {
            await this.system.editAbility(this.selectedId, { action: 'add', ...input });
        } else {
            await this.system.editAbility(this.selectedId, { action: 'update', ability: id, ...input });
        }
        this.editingAbility = null;
        await this.render();
    }

    /** O alvo escolhido, menos para curas com um inimigo na mira: essas valem para quem usa. */
    targetFor(used) {
        const target = this.data.sheets.find(sheet => sheet.id === this.targetId);
        if (!target) return undefined;
        const heals = used.kind !== 'weapon' && used.effect && used.effectMode === 'heal';
        return heals && target.hostile ? undefined : target.id;
    }

    async loadLinkEntries(book) {
        const select = this.body.querySelector('[data-role="link-entry"]');
        if (!select) return;
        if (!book) {
            select.innerHTML = '<option value="">Entrada…</option>';
            select.disabled = true;
            return;
        }
        const result = await this.lore.read({ book, limit: 300 });
        select.innerHTML = result.entries
            .map(entry => `<option value="${entry.uid}">#${entry.uid} ${escapeHtml(entry.title || entry.keys.join(', ') || '(sem título)')}</option>`)
            .join('') || '<option value="">(lorebook vazio)</option>';
        select.disabled = !result.entries.length;
    }

    // ---------- eventos ----------

    async onClick(event) {
        const subtab = event.target.closest('[data-sys-tab]');
        if (subtab) {
            this.sub = subtab.dataset.sysTab;
            this.stopEditing();
            await this.render().catch(error => this.fail(error));
            return;
        }
        const details = event.target.closest('summary')?.parentElement;
        if (details?.matches('[data-role="profile-details"]')) this.profileOpen = !details.open;
        if (details?.matches('[data-role="looks-details"]')) this.looksOpen = !details.open;
        const button = event.target.closest('[data-sys-action]');
        if (!button || button.disabled) return;
        const { sysAction: action, kind, item } = button.dataset;
        try {
            if (LIST_ACTIONS.test(action)) {
                if (this.isTyping()) document.activeElement.blur();
                await this.changing;
            }
            switch (action) {
                case 'new-item':
                    this.editing = { kind, id: 'new' };
                    await this.render();
                    break;
                case 'edit-item':
                    this.editing = { kind, id: item };
                    await this.render();
                    break;
                case 'cancel-edit':
                    this.editing = null;
                    await this.render();
                    break;
                case 'save-item':
                    await this.saveItem(button.closest('.agst-sys-form'));
                    break;
                case 'delete-item': {
                    const target = this.data.definition[kind].find(entry => entry.id === item);
                    const extra = kind === KINDS.attributes ? ' As perícias ligadas a ele ficam sem atributo.' : '';
                    if (!(await confirmDialog(`Excluir "${target?.name}"?`, `Os valores já salvos nas fichas são ignorados.${extra}`))) return;
                    await this.system.deleteItem(kind, item);
                    await this.render();
                    break;
                }
                case 'reset-rules':
                    if (!(await confirmDialog(`Restaurar "${this.data.system.name}" ao padrão?`, 'Os atributos, perícias e recursos deste sistema voltam ao padrão, e o que você criou nele é removido. Para manter os dois, crie um novo sistema em vez disso.'))) return;
                    await this.system.resetDefinition();
                    await this.render();
                    break;
                case 'back-to-npcs':
                    this.cameFromNpcs = false;
                    this.stopEditing();
                    this.goBack();
                    return;
                case 'power-preset':
                    if (this.data.definition.power.fields.length && !(await confirmDialog('Trocar o sistema de poder?', 'Os valores e níveis que você montou aqui são substituídos. As transformações que você criou ficam, e nas fichas continuam os valores com o mesmo nome.'))) return;
                    await this.system.applyPowerPreset(button.dataset.preset);
                    await this.render();
                    break;
                case 'power-on':
                case 'power-off':
                    await this.system.setPower({ ...this.data.definition.power, enabled: action === 'power-on' });
                    await this.render();
                    break;
                case 'power-add': {
                    const { list } = button.dataset;
                    await this.changePowerForm(config => {
                        if (list === 'fields') config.fields.push({ name: 'Novo valor', max: config.fields.at(-1)?.max });
                        else if (list === 'edge') {
                            const last = this.data.definition.power.edge.steps.at(-1) ?? { from: 1, bonus: 0, damage: 1 };
                            config.edge.steps.push({ from: last.from * 2 || 1, bonus: last.bonus + 5, damage: last.damage });
                        }
                        else config.tiers.push({ name: 'Novo nível', min: (this.data.definition.power.tiers.at(-1)?.min ?? -1) + 1 });
                    });
                    const names = this.body.querySelectorAll(`[data-power="${{ fields: 'field-name', tiers: 'tier-name', edge: 'edge-from' }[list]}"]`);
                    names[names.length - 1]?.select();
                    break;
                }
                case 'power-remove':
                    await this.changePowerForm(config => (button.dataset.list === 'edge' ? config.edge.steps : config[button.dataset.list]).splice(Number(button.dataset.index), 1));
                    break;
                case 'power-generate':
                case 'form-generate':
                    await openPowerGenerator({ system: this.system, lore: this.system.lore, mode: action === 'power-generate' ? 'power' : 'forms', onDone: () => this.render() });
                    break;
                case 'form-new':
                case 'form-edit':
                case 'form-copy':
                case 'form-delete':
                case 'form-new-own':
                case 'form-edit-own':
                case 'form-share-own':
                case 'form-delete-own':
                case 'form-toggle':
                case 'form-unlock':
                case 'form-base':
                    await this.onFormAction(action, button.dataset.form);
                    break;
                case 'new-system':
                    openNewSystem({ library: this.system.library, onDone: () => this.render() });
                    break;
                case 'generate-system':
                    await openSystemGenerator({ system: this.system, onDone: () => this.render() });
                    break;
                case 'import-system':
                    importSystem({ library: this.system.library, onDone: () => this.render() });
                    break;
                case 'export-system':
                    await exportSystem({ library: this.system.library, id: this.data.system.id });
                    break;
                case 'duplicate-system': {
                    const name = await promptText('Duplicar sistema', `${this.data.system.name} (cópia)`, 'Nome da cópia. As fichas levam os valores que têm agora.');
                    if (!name?.trim()) return;
                    await this.system.library.duplicate(this.data.system.id, name);
                    await this.render();
                    break;
                }
                case 'rename-system': {
                    const name = await promptText('Renomear sistema', this.data.system.name, 'Novo nome');
                    if (!name?.trim() || name.trim() === this.data.system.name) return;
                    await this.system.library.rename(this.data.system.id, name);
                    await this.render();
                    break;
                }
                case 'delete-system':
                    if (!(await confirmDialog(`Excluir o sistema "${this.data.system.name}"?`, 'As regras dele somem de vez, e os personagens que o usam passam para outro sistema. Se tiver dúvida, exporte antes.'))) return;
                    await this.system.library.remove(this.data.system.id);
                    await this.render();
                    break;
                case 'new-npc':
                    openCreatureForm({
                        system: this.system, bestiary: this.bestiary, hasChat: this.data.scope.hasChat,
                        onDone: async ([id]) => {
                            this.selectedId = id;
                            await this.render();
                        },
                    });
                    break;
                case 'delete-sheet': {
                    const current = this.data.sheets.find(sheet => sheet.id === this.selectedId);
                    if (!(await confirmDialog(`Excluir a ficha de ${current?.name}?`, 'Isto não pode ser desfeito.'))) return;
                    await this.system.deleteSheet(this.selectedId);
                    this.selectedId = null;
                    await this.render();
                    break;
                }
                case 'sheet-ai':
                    await this.openAssistant();
                    break;
                case 'ai-ability':
                    await this.openAssistant('Crie uma habilidade: ');
                    break;
                case 'ai-item':
                    await this.openAssistant('Crie um item: ');
                    break;
                case 'look-split':
                    await this.openAssistant('Monte a aparência em partes (cabelo, olhos, altura, corpo, roupa, marcas…) com o que os textos da ficha já dizem. Não invente nada e não mude mais nada.');
                    break;
                case 'look-new':
                    await this.openLook('new');
                    break;
                case 'look-edit':
                    await this.openLook(button.dataset.index === 'general' ? 'general' : Number(button.dataset.index));
                    break;
                case 'look-save':
                    await this.saveLook();
                    break;
                case 'look-cancel':
                    this.lookForm = null;
                    await this.render();
                    break;
                case 'look-delete':
                    await this.deleteLook();
                    break;
                case 'sheet-ai-undo': {
                    const changedSince = this.data.sheets.find(sheet => sheet.id === this.selectedId)?.updatedAt !== this.afterAiStamp;
                    if (changedSince && !(await confirmDialog('Desfazer também o que veio depois?', 'A ficha mudou depois da IA mexer nela (Vida, itens, edições suas). Tudo volta ao que era antes.'))) return;
                    const name = await this.system.restoreSheet(this.beforeAi);
                    this.beforeAi = null;
                    toastr.success(`${name} voltou a ser como era antes da IA mexer.`);
                    await this.render();
                    break;
                }
                case 'about-fill': {
                    const sheet = this.data.sheets.find(entry => entry.id === this.selectedId);
                    const about = await findAbout(sheet);
                    if (!about) {
                        toastr.info(sheet.location === 'player' ? 'Sua persona está sem descrição.' : `Não achei um texto pronto sobre ${sheet.name}.`);
                        return;
                    }
                    if (sheet.profile.description && !(await confirmDialog('Trocar a descrição?', `O texto ${about.from} entra no lugar do que está escrito.`))) return;
                    await this.system.updateSheet(sheet.id, { description: about.text });
                    await this.render();
                    break;
                }
                case 'tag-remove': {
                    const { tags } = this.data.sheets.find(sheet => sheet.id === this.selectedId);
                    await this.system.updateSheet(this.selectedId, { tags: tags.filter(tag => tag !== button.dataset.tag) });
                    await this.render();
                    break;
                }
                case 'trait-new':
                case 'trait-cancel':
                    this.addingTrait = action === 'trait-new';
                    await this.render();
                    this.body.querySelector('[data-trait-field="name"]')?.focus();
                    break;
                case 'trait-save': {
                    const field = name => this.body.querySelector(`[data-trait-field="${name}"]`).value.trim();
                    if (!field('name') || !splitList(field('values')).length) {
                        toastr.info('Preencha o nome e pelo menos um valor. Para uma palavra solta, use as tags.');
                        return;
                    }
                    await this.system.updateSheet(this.selectedId, { traits: [{ name: field('name'), values: field('values') }] });
                    this.addingTrait = false;
                    await this.render();
                    break;
                }
                case 'trait-delete':
                    await this.system.updateSheet(this.selectedId, { traits: [{ name: button.dataset.trait, values: '' }] });
                    await this.render();
                    break;
                case 'trait-option': {
                    const { trait: name, option } = button.dataset;
                    const { values } = this.data.sheets.find(sheet => sheet.id === this.selectedId).traits.find(trait => trait.name === name);
                    const left = values.filter(value => foldText(value) !== foldText(option));
                    await this.system.updateSheet(this.selectedId, { traits: [{ name, values: left.length === values.length ? [...values, option] : left }] });
                    await this.render();
                    break;
                }
                case 'res-delta':
                    await this.system.adjustResource(this.selectedId, { resource: button.dataset.res, delta: Number(button.dataset.delta) });
                    await this.render();
                    break;
                case 'rest':
                    openRest({
                        system: this.system, activity: this.activity,
                        sheet: this.data.sheets.find(entry => entry.id === this.selectedId),
                        hasAllies: this.data.sheets.some(entry => entry.role === 'ally' && entry.location !== 'bestiary'),
                        onDone: () => this.render(),
                    });
                    break;
                case 'add-condition': {
                    const value = field => this.body.querySelector(`[data-role="${field}"]`)?.value ?? '';
                    const name = value('cond-name').trim();
                    if (!name) {
                        toastr.info('Escreva o nome da condição.');
                        return;
                    }
                    const target = value('cond-target');
                    const amount = value('cond-value');
                    if (amount !== '' && Number(amount) !== 0 && !target) {
                        toastr.info('Escolha o que o modificador afeta.');
                        return;
                    }
                    await this.system.condition(this.selectedId, {
                        name,
                        target: target || null,
                        value: target && amount !== '' ? Number(amount) : 0,
                        rounds: value('cond-rounds') === '' ? null : Number(value('cond-rounds')),
                    });
                    await this.render();
                    break;
                }
                case 'remove-condition':
                    await this.system.condition(this.selectedId, { action: 'remove', name: button.dataset.condition });
                    await this.render();
                    break;
                case 'roll': {
                    const result = await this.system.roll(this.selectedId, { check: button.dataset.check });
                    const show = result.natural === 20 ? toastr.success : result.natural === 1 ? toastr.warning : toastr.info;
                    show(result.summary, 'Teste');
                    this.activity.add({ tool: 'ui_roll', ok: true, summary: result.summary });
                    sharePlayerRoll(result);
                    break;
                }
                case 'use-item': {
                    const sheet = this.data.sheets.find(entry => entry.id === this.selectedId);
                    const entry = sheet?.items.find(item => item.id === button.dataset.itemId);
                    if (!entry) return;
                    // Poção e afins sem alvo valem para quem usa; arma sem alvo só rola.
                    const result = await this.system.useItem(this.selectedId, { item: entry.id, target: this.targetFor(entry) });
                    const show = result.attack?.critical_threat ? toastr.success : result.hit === false ? toastr.warning : toastr.info;
                    show(result.summary, entry.kind === 'weapon' ? 'Ataque' : 'Item');
                    this.activity.add({ tool: 'ui_roll', ok: true, summary: result.summary });
                    sharePlayerRoll(result);
                    await this.render();
                    break;
                }
                case 'give-item': {
                    const from = this.data.sheets.find(entry => entry.id === this.selectedId);
                    openGiveItem({
                        system: this.system, from, sheets: this.data.sheets,
                        item: from.items.find(entry => entry.id === button.dataset.itemId),
                        onDone: async result => {
                            this.activity.add({ tool: 'ui_npc', ok: true, summary: result.summary });
                            await this.render();
                        },
                    });
                    break;
                }
                case 'free-roll': {
                    const expression = this.body.querySelector('[data-role="free-dice"]')?.value.trim();
                    if (!expression) {
                        toastr.info('Escreva os dados, por exemplo 2d6+3.');
                        return;
                    }
                    const result = await this.system.rollDice({ expression, sheet: this.selectedId });
                    toastr.info(result.summary, 'Dados');
                    this.activity.add({ tool: 'ui_roll', ok: true, summary: result.summary });
                    sharePlayerRoll(result);
                    break;
                }
                case 'link': {
                    const book = this.body.querySelector('[data-role="link-book"]')?.value;
                    const uid = this.body.querySelector('[data-role="link-entry"]')?.value;
                    if (!book || uid === undefined || uid === '') {
                        toastr.info('Escolha o lorebook e a entrada.');
                        return;
                    }
                    await this.system.updateSheet(this.selectedId, { linkLorebook: { book, uid: Number(uid) } });
                    await this.render();
                    break;
                }
                case 'unlink':
                    await this.system.updateSheet(this.selectedId, { unlinkLorebook: true });
                    await this.render();
                    break;
                case 'apply-preset': {
                    const preset = DICE_PRESETS[button.dataset.preset];
                    const ok = await confirmDialog(`Usar o modelo "${preset.label.split(':')[0]}"?`,
                        `${preset.description} O método de rolagem, o valor inicial dos atributos e os bônus dos níveis de treinamento mudam. Os valores já salvos nas fichas não mudam: ajuste os atributos se precisar.`);
                    if (!ok) return;
                    await this.system.applyDicePreset(button.dataset.preset);
                    await this.render();
                    break;
                }
                case 'new-sheet-item':
                    this.editingItem = 'new';
                    await this.render();
                    this.body.querySelector('.agst-item-form [data-item-field="name"]')?.focus();
                    break;
                case 'edit-sheet-item':
                    this.editingItem = button.dataset.itemId;
                    await this.render();
                    break;
                case 'cancel-sheet-item':
                    this.editingItem = null;
                    await this.render();
                    break;
                case 'save-sheet-item':
                    await this.saveSheetItem(button.closest('.agst-item-form'));
                    break;
                case 'delete-sheet-item': {
                    const sheet = this.data.sheets.find(s => s.id === this.selectedId);
                    const entry = sheet?.items.find(i => i.id === button.dataset.itemId);
                    if (!(await confirmDialog(`Excluir "${entry?.name}"?`, ''))) return;
                    await this.system.editItem(this.selectedId, { action: 'remove', item: button.dataset.itemId });
                    await this.render();
                    break;
                }
                case 'item-qty':
                    await this.system.editItem(this.selectedId, { action: 'update', item: button.dataset.itemId, quantityDelta: Number(button.dataset.delta) });
                    await this.render();
                    break;
                case 'new-ability':
                    this.editingAbility = 'new';
                    await this.render();
                    this.body.querySelector('.agst-ability-form [data-ability-field="name"]')?.focus();
                    break;
                case 'edit-ability':
                    this.editingAbility = button.dataset.ability;
                    await this.render();
                    break;
                case 'cancel-ability':
                    this.editingAbility = null;
                    await this.render();
                    break;
                case 'save-ability':
                    await this.saveAbility(button.closest('.agst-ability-form'));
                    break;
                case 'delete-ability': {
                    const sheet = this.data.sheets.find(s => s.id === this.selectedId);
                    const ability = sheet?.abilities.find(a => a.id === button.dataset.ability);
                    if (!(await confirmDialog(`Excluir a habilidade "${ability?.name}"?`, ''))) return;
                    await this.system.editAbility(this.selectedId, { action: 'remove', ability: button.dataset.ability });
                    await this.render();
                    break;
                }
                case 'use-ability': {
                    const sheet = this.data.sheets.find(entry => entry.id === this.selectedId);
                    const ability = sheet?.abilities.find(entry => entry.id === button.dataset.ability);
                    if (!ability) return;
                    const result = await this.system.useAbility(this.selectedId, { ability: ability.id, target: this.targetFor(ability) });
                    const show = result.check?.natural === 20 ? toastr.success : result.check?.natural === 1 ? toastr.warning : toastr.info;
                    show(result.summary, 'Habilidade');
                    this.activity.add({ tool: 'ui_roll', ok: true, summary: result.summary });
                    sharePlayerRoll(result);
                    await this.render();
                    break;
                }
                default:
                    break;
            }
        } catch (error) {
            this.fail(error);
            // Com um formulário aberto, mantém o que foi digitado para a pessoa corrigir.
            if (!this.editing && !this.editingAbility && !this.editingItem) await this.render().catch(() => undefined);
        }
    }

    async onChange(event) {
        const target = event.target;
        try {
            if (target.matches('[data-role="sheet-select"]')) {
                this.selectedId = target.value;
                this.cameFromNpcs = false;
                this.stopEditing();
                await this.render();
                return;
            }
            if (target.matches('[data-role="target"]')) {
                this.targetId = target.value;
                return;
            }
            if (target.matches('[data-role="system-select"]')) {
                this.stopEditing();
                await this.system.library.select(target.value);
                await this.render();
                return;
            }
            if (target.dataset.power) {
                await this.changePowerForm();
                return;
            }
            if (target.dataset.dice === 'currency') {
                await this.system.setCurrency(target.value);
                await this.render();
                return;
            }
            if (target.matches('[data-sheet-field="money"]')) {
                await this.system.money(this.selectedId, { set: Math.max(0, Number(target.value) || 0) });
                await this.render();
                return;
            }
            if (target.dataset.dice) {
                const key = target.dataset.dice;
                const numeric = ['fixedCount', 'sides', 'defaultScore'].includes(key);
                await this.system.setDice({ [key]: numeric ? Number(target.value) : target.value });
                await this.render();
                return;
            }
            if (target.matches('[data-item-field="kind"]')) {
                target.closest('.agst-item-form').dataset.kind = target.value;
                return;
            }
            // Uma tag nova só conta se a pessoa escreveu algo.
            if (target.dataset.sheetField === 'tag-add' && !target.value.trim()) return;
            // Campos do formulário de habilidade só valem ao tocar em Salvar.
            if (target.closest('.agst-ability-form') || target.closest('.agst-sys-form')) return;
            if (target.matches('[data-role="link-book"]')) {
                await this.loadLinkEntries(target.value);
                return;
            }
            const field = target.dataset.sheetField;
            if (!field) return;
            const { id, res } = target.dataset;
            const value = target.value;
            if (field === 'threat' && value
                && !(await confirmDialog('Trocar a ameaça?', 'Atributos, perícias treinadas, Vida e defesa desta ficha são refeitos para o novo nível. Itens, habilidades e textos continuam.'))) {
                await this.render();
                return;
            }
            if (field === 'form-effect') {
                const effect = readChosenEffect(value);
                if (!effect) throw new Error(`Não entendi "${value}". Use ×3, +1000 ou +30%.`);
                await this.system.transform(this.selectedId, { form: id, effect, free: true });
                await this.render();
                return;
            }
            const changes = {
                'tag-add': { tags: [...this.data.sheets.find(sheet => sheet.id === this.selectedId)?.tags ?? [], ...splitList(value)] },
                trait: { traits: [{ name: id, values: value }] },
                power: { power: [{ id, value }] },
                'power-shown': { powerShown: value || 'none' },
                role: { role: value },
                threat: { threat: value || 'none' },
                profile: { [target.dataset.profile]: value },
                name: { name: value },
                notes: { notes: value },
                attitude: { attitude: value },
                attr: { attributes: [{ id, score: value }] },
                skill: { skills: [{ id, bonus: value }] },
                'res-current': { resources: [{ id: res, current: value }] },
                'res-max': { resources: [{ id: res, max: value }] },
                stat: { stats: [{ id, bonus: value }] },
                training: { skills: [{ id, training: value || 'none' }] },
            }[field];
            if (!changes) return;
            await this.system.updateSheet(this.selectedId, changes);
            await this.render();
        } catch (error) {
            this.fail(error);
            await this.render().catch(() => undefined);
        }
    }
}
