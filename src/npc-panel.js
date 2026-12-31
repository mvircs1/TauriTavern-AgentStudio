// Aba "NPCs" do Agent Studio: quem está neste chat (NPCs, aliados, inimigos, monstros) e o bestiário,
// os modelos reutilizáveis que valem para todos os chats. Os detalhes são editados na ficha (aba Sistema).

import { openCreatureForm, openCreatureGenerator } from './creature-dialogs.js';
import { ROLES } from './creature.js';
import { powerLabel } from './power.js';
import { tagBadges } from './sheet-marks.js';
import { bodyText } from './looks.js';
import { traitsText } from './traits.js';
import { askText, confirmDialog, shareText } from './ui.js';
import { errorMessage, escapeHtml, foldText, LOG_PREFIX } from './util.js';

export class NpcView {
    /** @param {{ system: any, bestiary: any, lore: any, map: any, campaign: any, activity: any, container: HTMLElement, openSheet: (id: string) => void }} deps */
    constructor({ system, bestiary, lore, map = null, campaign = null, activity, container, openSheet }) {
        Object.assign(this, { system, bestiary, lore, map, campaign, activity, container, openSheet });
        this.sub = 'chat';
        this.filter = '';
        this.role = '';
        this.data = { npcs: [], creatures: [], hasChat: false };
        this.pendingRefresh = false;
        /** Último dano/cura digitado, para repetir sem escrever de novo. */
        this.amount = 5;
    }

    mount() {
        this.container.innerHTML = `
            <div class="agst-subtabs">
                <button type="button" class="agst-subtab" data-npc-tab="chat"><i class="fa-solid fa-users"></i><span>Neste chat</span></button>
                <button type="button" class="agst-subtab" data-npc-tab="bestiary"><i class="fa-solid fa-book-skull"></i><span>Bestiário</span></button>
            </div>
            <div class="agst-sys-body">
                <div class="agst-sys-scroll">
                    <div class="agst-npc-toolbar" data-role="npc-toolbar"></div>
                    <div class="agst-npc-filters">
                        <input type="search" class="text_pole" data-role="npc-filter" placeholder="Buscar por nome, tipo ou tag…" aria-label="Buscar">
                        <select class="text_pole" data-role="npc-role" aria-label="Filtrar por papel">
                            <option value="">Todos os papéis</option>
                            ${Object.entries(ROLES).map(([id, role]) => `<option value="${id}">${escapeHtml(role.plural)}</option>`).join('')}
                        </select>
                    </div>
                    <div data-role="npc-list"></div>
                </div>
            </div>`;
        this.toolbar = this.container.querySelector('[data-role="npc-toolbar"]');
        this.list = this.container.querySelector('[data-role="npc-list"]');
        this.container.addEventListener('click', event => this.onClick(event));
        this.container.addEventListener('input', event => {
            if (!event.target.matches('[data-role="npc-filter"]')) return;
            this.filter = event.target.value;
            this.renderList();
        });
        this.container.addEventListener('change', event => {
            if (!event.target.matches('[data-role="npc-role"]')) return;
            this.role = event.target.value;
            this.renderList();
        });
        this.container.addEventListener('focusout', () => {
            if (this.pendingRefresh) setTimeout(() => { if (!this.isTyping()) this.refresh(); }, 0);
        });
    }

    fail(error) {
        console.error(LOG_PREFIX, error);
        toastr.error(errorMessage(error), 'Agent Studio');
    }

    /** Só os campos dentro dos cartões se perdem ao redesenhar; a busca fica fora da lista. */
    isTyping() {
        return this.list.contains(document.activeElement) && document.activeElement.matches('input, select');
    }

    refresh() {
        if (this.isTyping()) {
            this.pendingRefresh = true;
            return;
        }
        this.render().catch(error => this.fail(error));
    }

    async render() {
        this.pendingRefresh = false;
        for (const button of this.container.querySelectorAll('[data-npc-tab]')) {
            button.classList.toggle('is-active', button.dataset.npcTab === this.sub);
        }
        const snapshot = await this.system.snapshot();
        const npcs = snapshot.sheets.filter(sheet => sheet.location !== 'player');
        this.data = {
            hasChat: snapshot.scope.hasChat,
            player: snapshot.sheets.find(sheet => sheet.location === 'player') ?? null,
            npcs,
            creatures: this.sub === 'bestiary' ? await this.bestiary.snapshot() : [],
            places: npcs.length && this.sub === 'chat' ? await this.placesOf() : new Map(),
            fighting: this.sub === 'chat' ? await this.fighters() : null,
        };
        this.renderToolbar();
        this.renderList();
    }

    /** id da ficha → nome do lugar onde o NPC está no mapa. */
    async placesOf() {
        if (!this.map) return new Map();
        try {
            const { state, world } = await this.map.snapshot();
            return new Map(Object.entries(state.npcs).filter(([, place]) => world?.places[place]).map(([id, place]) => [id, world.places[place].name]));
        } catch {
            return new Map();
        }
    }

    /** ids das fichas em combate, ou null se não há combate. */
    async fighters() {
        if (!this.campaign || !this.data) return null;
        try {
            const { combat } = await this.campaign.snapshot();
            return combat ? new Set(combat.order.map(entry => entry.sheetId)) : null;
        } catch {
            return null;
        }
    }

    renderToolbar() {
        const { hasChat, npcs } = this.data;
        const button = (action, icon, label, title = '', disabled = false) => `<button type="button" class="menu_button menu_button_icon" data-npc-action="${action}" title="${escapeHtml(title)}"${disabled ? ' disabled' : ''}><i class="fa-solid ${icon}"></i><span>${label}</span></button>`;
        const down = npcs.filter(npc => npc.location === 'chat' && npc.down).length;
        this.toolbar.innerHTML = this.sub === 'chat'
            ? [
                button('new', 'fa-user-plus', 'Novo', 'Criar um NPC ou criatura', !hasChat),
                button('generate', 'fa-wand-magic-sparkles', 'Criar com IA', 'Descreva e a IA monta as fichas', !hasChat),
                down ? button('clear-down', 'fa-broom', `Limpar caídos (${down})`, 'Exclui as fichas deste chat com Vida em 0') : '',
            ].join('')
            : [
                button('new', 'fa-plus', 'Nova criatura'),
                button('generate', 'fa-wand-magic-sparkles', 'Criar com IA', 'Descreva e a IA monta os modelos'),
                button('starters', 'fa-box-open', 'Criaturas prontas', 'Goblin, lobo, bandido, dragão… com números do seu sistema'),
                button('import', 'fa-file-import', 'Importar'),
                button('export', 'fa-file-export', 'Exportar', '', !this.data.creatures.length),
            ].join('');
    }

    renderList() {
        const chat = this.sub === 'chat';
        const all = chat ? this.data.npcs : this.data.creatures;
        const wanted = foldText(this.filter).trim();
        const shown = all
            .filter(npc => !this.role || npc.role === this.role)
            .filter(npc => !wanted || foldText(`${npc.name} ${npc.profile.type} ${npc.tags.join(' ')} ${traitsText(npc.traits)} ${bodyText(npc.body)}`).includes(wanted));
        if (!shown.length) {
            const empty = all.length ? 'Nada com esse filtro.'
                : chat ? (this.data.hasChat ? 'Nenhum NPC neste chat ainda. Crie um, traga do bestiário ou deixe a IA criar durante a história.' : 'Abra um chat para ver os NPCs dele.')
                    : 'O bestiário está vazio. Toque em "Criaturas prontas" para começar, ou guarde um NPC do chat aqui.';
            this.list.innerHTML = `<div class="agst-empty"><i class="fa-solid ${chat ? 'fa-users' : 'fa-book-skull'}"></i><p>${empty}</p></div>`;
            return;
        }
        // Agrupa por papel quando não há filtro de papel.
        this.list.innerHTML = Object.entries(ROLES).map(([id, role]) => {
            const group = shown.filter(npc => npc.role === id);
            if (!group.length) return '';
            return `
                <h5 class="agst-npc-group"><i class="fa-solid ${role.icon}"></i> ${escapeHtml(role.plural)} <span class="agst-muted">${group.length}</span></h5>
                <div class="agst-npc-grid">${group.map(npc => (chat ? this.npcCard(npc) : this.creatureCard(npc))).join('')}</div>`;
        }).join('');
    }

    headHtml(npc, extra = '') {
        const defense = npc.stats.find(stat => stat.defense);
        const subtitle = [npc.profile.type, npc.threatLabel, defense ? `${defense.name} ${defense.total}` : null, powerLabel(npc.power)].filter(Boolean).join(' · ');
        return `
            <button type="button" class="agst-npc-name" data-npc-action="open" data-id="${escapeHtml(npc.id)}" title="Abrir a ficha">
                <b>${escapeHtml(npc.name)}</b>${extra}
                <span class="agst-muted">${escapeHtml(subtitle)}</span>
            </button>`;
    }

    /** Ataques e habilidades em uma linha. */
    kitHtml(npc) {
        const kit = [
            ...npc.items.filter(item => item.kind === 'weapon' && item.damage).map(item => `${item.name} (${item.damage})`),
            ...npc.abilities.map(ability => ability.name),
        ];
        return kit.length ? `<div class="agst-npc-kit" title="Ataques e habilidades">${escapeHtml(kit.slice(0, 5).join(', '))}${kit.length > 5 ? '…' : ''}</div>` : '';
    }

    npcCard(npc) {
        const id = escapeHtml(npc.id);
        const life = npc.resources[0];
        const place = this.data.places.get(npc.id);
        const badges = [
            npc.down ? '<span class="agst-badge agst-badge-danger">caído</span>' : '',
            npc.location === 'lorebook' ? `<span class="agst-badge" title="Ficha vinculada a ${escapeHtml(npc.link?.book ?? 'um lorebook')}: vale em todo chat com ele"><i class="fa-solid fa-link"></i> lorebook</span>` : '',
            place ? `<span class="agst-badge"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(place)}</span>` : '',
            npc.attitude ? `<span class="agst-badge">${escapeHtml(npc.attitude)}</span>` : '',
            tagBadges(npc),
            ...npc.conditions.map(condition => `<span class="agst-badge agst-badge-accent">${escapeHtml(condition.name)}</span>`),
        ].join('');
        const lifeHtml = life ? `
            <div class="agst-npc-life">
                <div class="agst-res-bar" style="--agst-res-color:#d9534f"><div class="agst-res-fill" style="width:${life.max > 0 ? Math.round((life.current / life.max) * 100) : 0}%"></div></div>
                <span>${escapeHtml(life.name)} ${life.current}/${life.max}</span>
                <span class="agst-spacer"></span>
                <input type="number" class="text_pole agst-number" data-role="amount" min="1" value="${this.amount}" aria-label="Quantidade de dano ou cura">
                <button type="button" class="agst-icon-button agst-danger" data-npc-action="damage" data-id="${id}" title="Causar dano"><i class="fa-solid fa-heart-crack"></i></button>
                <button type="button" class="agst-icon-button agst-heal" data-npc-action="heal" data-id="${id}" title="Curar"><i class="fa-solid fa-heart-circle-plus"></i></button>
            </div>` : '';
        const hasLoot = npc.money > 0 || npc.items.some(item => !item.natural);
        const fighting = this.data.fighting;
        return `
            <article class="agst-npc${npc.down ? ' is-down' : ''}">
                ${this.headHtml(npc)}
                ${badges ? `<div class="agst-npc-badges">${badges}</div>` : ''}
                ${lifeHtml}
                ${this.kitHtml(npc)}
                <div class="agst-card-actions">
                    <button type="button" class="agst-icon-button" data-npc-action="open" data-id="${id}" title="Abrir a ficha"><i class="fa-solid fa-id-card"></i></button>
                    ${fighting && !fighting.has(npc.id) && !npc.down ? `<button type="button" class="agst-icon-button" data-npc-action="fight" data-id="${id}" title="Entrar no combate"><i class="fa-solid fa-khanda"></i></button>` : ''}
                    ${hasLoot && this.data.player ? `<button type="button" class="agst-icon-button" data-npc-action="loot" data-id="${id}" title="Pegar tudo: itens e dinheiro vão para ${escapeHtml(this.data.player.name)}"><i class="fa-solid fa-sack-dollar"></i></button>` : ''}
                    <button type="button" class="agst-icon-button" data-npc-action="duplicate" data-id="${id}" title="Duplicar"><i class="fa-solid fa-clone"></i></button>
                    <button type="button" class="agst-icon-button" data-npc-action="save" data-id="${id}" title="Guardar no bestiário"><i class="fa-solid fa-book-medical"></i></button>
                    <button type="button" class="agst-icon-button" data-npc-action="delete" data-id="${id}" title="Excluir"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </article>`;
    }

    creatureCard(npc) {
        const id = escapeHtml(npc.id);
        const life = npc.resources[0];
        return `
            <article class="agst-npc">
                ${this.headHtml(npc)}
                ${npc.tags.length ? `<div class="agst-npc-badges">${tagBadges(npc)}</div>` : ''}
                ${npc.body.length || npc.profile.appearance || npc.profile.description ? `<div class="agst-npc-text">${escapeHtml(npc.profile.appearance || bodyText(npc.body) || npc.profile.description)}</div>` : ''}
                ${life ? `<div class="agst-muted">${escapeHtml(life.name)} ${life.max}</div>` : ''}
                ${this.kitHtml(npc)}
                <div class="agst-card-actions">
                    <input type="number" class="text_pole agst-number" data-role="amount" min="1" max="20" value="1" aria-label="Quantos trazer">
                    <button type="button" class="menu_button menu_button_icon" data-npc-action="spawn" data-id="${id}"${this.data.hasChat ? '' : ' disabled'} title="Cria cópias neste chat"><i class="fa-solid fa-right-to-bracket"></i><span>Trazer</span></button>
                    <span class="agst-spacer"></span>
                    <button type="button" class="agst-icon-button" data-npc-action="open" data-id="${id}" title="Editar"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" class="agst-icon-button" data-npc-action="remove-creature" data-id="${id}" title="Excluir do bestiário"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </article>`;
    }

    // ---------- eventos ----------

    async onClick(event) {
        const tab = event.target.closest('[data-npc-tab]');
        if (tab) {
            this.sub = tab.dataset.npcTab;
            await this.render().catch(error => this.fail(error));
            return;
        }
        const button = event.target.closest('[data-npc-action]');
        if (!button || button.disabled) return;
        const { npcAction: action, id } = button.dataset;
        const amount = () => Math.trunc(Number(button.closest('.agst-npc')?.querySelector('[data-role="amount"]')?.value));
        const log = summary => this.activity.add({ tool: 'ui_npc', ok: true, summary });
        // O foco no campo de quantidade seguraria a atualização da lista.
        if (this.isTyping()) document.activeElement.blur();
        button.disabled = true;
        try {
            const npc = [...this.data.npcs, ...this.data.creatures].find(item => item.id === id);
            const dialog = {
                system: this.system, bestiary: this.bestiary, lore: this.lore, hasChat: this.data.hasChat,
                destination: this.sub === 'chat' ? 'chat' : 'bestiary',
                onDone: async (ids, destination) => {
                    this.sub = destination === 'chat' ? 'chat' : 'bestiary';
                    await this.render();
                },
            };
            switch (action) {
                case 'filter-tag':
                    this.filter = foldText(this.filter) === foldText(button.dataset.tag) ? '' : button.dataset.tag;
                    this.container.querySelector('[data-role="npc-filter"]').value = this.filter;
                    this.renderList();
                    break;
                case 'open':
                    this.openSheet(id);
                    return;
                case 'new':
                    openCreatureForm(dialog);
                    return;
                case 'generate':
                    await openCreatureGenerator(dialog);
                    return;
                case 'damage':
                case 'heal': {
                    const value = amount();
                    if (!(value > 0)) {
                        toastr.info('Escreva quanto.');
                        return;
                    }
                    this.amount = value;
                    const life = npc.resources[0];
                    await this.system.adjustResource(id, { resource: life.id, delta: action === 'damage' ? -value : value });
                    log(`${npc.name}: ${life.name} ${action === 'damage' ? '−' : '+'}${value}`);
                    break;
                }
                case 'duplicate': {
                    const [copy] = await this.system.duplicateSheet(id);
                    toastr.success(`${copy.name} criado.`);
                    break;
                }
                case 'save': {
                    const base = npc.name.replace(/\s+\d+$/, '');
                    const existing = (await this.bestiary.snapshot()).find(item => foldText(item.name) === foldText(base));
                    if (existing && !(await confirmDialog(`Substituir "${existing.name}" no bestiário?`, 'Já existe um modelo com esse nome.'))) return;
                    const { saved } = await this.bestiary.saveFrom(id);
                    toastr.success(`${saved} guardado no bestiário.`);
                    break;
                }
                case 'fight':
                    await this.campaign.combat({ action: 'add', participants: [id] });
                    toastr.success(`${npc.name} entrou no combate.`);
                    break;
                case 'loot': {
                    if (!npc.down && !(await confirmDialog(`Pegar tudo de ${npc.name}?`, `Os itens e o dinheiro vão para ${this.data.player.name}.`))) return;
                    const result = await this.system.transferItems(id, this.data.player.id, { item: npc.items.some(item => !item.natural) ? 'all' : undefined, money: true });
                    toastr.success(result.summary);
                    log(result.summary);
                    break;
                }
                case 'delete':
                    if (!(await confirmDialog(`Excluir a ficha de ${npc.name}?`, 'Isto não pode ser desfeito. Para usar de novo depois, guarde no bestiário antes.'))) return;
                    await this.system.deleteSheet(id);
                    break;
                case 'clear-down': {
                    const down = this.data.npcs.filter(item => item.location === 'chat' && item.down);
                    if (!(await confirmDialog(`Excluir ${down.length} ficha(s) caída(s)?`, down.map(item => item.name).join(', ')))) return;
                    for (const item of down) await this.system.deleteSheet(item.id);
                    break;
                }
                case 'spawn': {
                    const { created } = await this.bestiary.spawn(id, { count: amount() || 1 });
                    toastr.success(`Neste chat: ${created.join(', ')}.`);
                    log(`Trouxe do bestiário: ${created.join(', ')}`);
                    return;
                }
                case 'remove-creature':
                    if (!(await confirmDialog(`Excluir "${npc.name}" do bestiário?`, 'As cópias que já estão nos chats continuam.'))) return;
                    await this.bestiary.remove(id);
                    break;
                case 'starters': {
                    const added = await this.bestiary.addStarters();
                    toastr[added ? 'success' : 'info'](added ? `${added} criaturas adicionadas.` : 'Você já tem todas.');
                    break;
                }
                case 'export':
                    shareText({
                        title: 'Exportar bestiário',
                        hint: 'Guarde este texto (ou o arquivo) para usar em outro aparelho.',
                        text: JSON.stringify(await this.bestiary.exportCreatures(), null, 1),
                        fileName: 'bestiario-agent-studio.json',
                    });
                    return;
                case 'import':
                    askText({
                        title: 'Importar bestiário',
                        hint: 'Escolha o arquivo exportado ou cole o texto. Criaturas com nomes que você já tem são puladas.',
                        onText: async text => {
                            const { added, skipped } = await this.bestiary.importCreatures(text);
                            toastr.success(`${added} importada(s)${skipped ? `, ${skipped} pulada(s)` : ''}.`);
                            await this.render();
                        },
                    });
                    return;
                default:
                    return;
            }
            await this.render();
        } catch (error) {
            this.fail(error);
        } finally {
            button.disabled = false;
        }
    }
}
