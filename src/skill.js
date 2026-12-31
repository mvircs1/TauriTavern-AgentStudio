// Instala/atualiza a Skill "agent-studio" no TauriTavern (window.__TAURITAVERN__.api.skill),
// para o Agent saber como usar as ferramentas do plugin.

export const SKILL_NAME = 'agent-studio';

function skillApi() {
    return globalThis.__TAURITAVERN__?.api?.skill;
}

export function isSkillApiAvailable() {
    const api = skillApi();
    return typeof api?.installImport === 'function' && typeof api?.previewImport === 'function';
}

/** Arquivos da Skill: o SKILL.md (curto, lido sempre) e as referências que a IA lê quando precisa. */
export const SKILL_FILES = ['SKILL.md', 'references/rpg.md', 'references/fichas.md', 'references/itens.md', 'references/mundo.md', 'references/lorebook-estudio.md'];

async function loadBundledFiles() {
    const files = [];
    for (const path of SKILL_FILES) {
        const response = await fetch(new URL(`../skill/agent-studio/${path}`, import.meta.url));
        if (!response.ok) throw new Error(`Não encontrei ${path} da Skill do plugin (HTTP ${response.status}).`);
        files.push({ path, content: await response.text() });
    }
    return files;
}

/**
 * Instala a Skill se ela não existir, ou substitui se a instalada for diferente da que vem com o plugin.
 * @param {{ loadContent?: () => Promise<string>, loadFiles?: () => Promise<{ path: string, content: string }[]> }} [options]
 *   substituíveis nos testes (loadContent = só o SKILL.md)
 * @returns {Promise<{ status: 'unavailable'|'up-to-date'|'installed'|'replaced'|string }>}
 */
export async function syncSkill({ loadContent, loadFiles = loadBundledFiles } = {}) {
    if (!isSkillApiAvailable()) return { status: 'unavailable' };
    const api = skillApi();
    const files = loadContent ? [{ path: 'SKILL.md', content: await loadContent() }] : await loadFiles();
    const input = {
        kind: 'inlineFiles',
        files: files.map(file => ({ path: file.path, encoding: 'utf8', content: file.content, mediaType: 'text/markdown' })),
    };
    const preview = await api.previewImport(input);
    if (preview?.conflict?.kind === 'same') return { status: 'up-to-date' };
    const result = await api.installImport({ input, conflictStrategy: 'replace' });
    return { status: result?.action ?? 'installed' };
}

/** @returns {Promise<{ available: boolean, installed: boolean, version?: string }>} */
export async function skillStatus() {
    const api = skillApi();
    if (typeof api?.list !== 'function') return { available: false, installed: false };
    const list = await api.list();
    const entry = (Array.isArray(list) ? list : []).find(item => item.name === SKILL_NAME);
    return { available: true, installed: Boolean(entry), version: entry?.version };
}
