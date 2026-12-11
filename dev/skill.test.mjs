// Testes da Skill agent-studio: formato, cobertura das ferramentas e instalação automática.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';

import { createAgentMock, createExtensionStoreMock, createSillyTavernMock, createSkillMock } from './mocks.mjs';

const st = createSillyTavernMock();
const agent = createAgentMock();
const skillApi = createSkillMock();
globalThis.SillyTavern = st.SillyTavern;
globalThis.__TAURITAVERN__ = { api: { agent: agent.api, extension: { store: createExtensionStoreMock() }, skill: skillApi } };

const { createStorage } = await import('../src/storage.js');
const { StudioFS } = await import('../src/studio-fs.js');
const { LorebookService } = await import('../src/lorebook.js');
const { SystemService } = await import('../src/system.js');
const { buildToolDefinitions } = await import('../src/tools.js');
const { SKILL_FILES, SKILL_NAME, skillStatus, syncSkill } = await import('../src/skill.js');

const files = [];
for (const path of SKILL_FILES) {
    files.push({ path, content: await readFile(new URL(`../skill/agent-studio/${path}`, import.meta.url), 'utf8') });
}
const content = files[0].content;
const everything = files.map(file => file.content).join('\n');

describe('Skill agent-studio', () => {
    test('tem o frontmatter que o TauriTavern exige e cada arquivo cabe numa leitura', () => {
        const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
        assert.ok(frontmatter, 'SKILL.md precisa começar com frontmatter YAML');
        assert.match(frontmatter, /^name: agent-studio$/m);
        assert.match(frontmatter, /^description: .{40,}$/m);
        assert.match(frontmatter, /^version: \d+\.\d+\.\d+$/m);
        for (const file of files) {
            assert.ok(file.content.length < 20_000, `${file.path} tem ${file.content.length} caracteres; a leitura padrão é de 20000`);
        }
    });

    test('o SKILL.md aponta para cada arquivo de referência', () => {
        for (const file of files.slice(1)) assert.ok(content.includes('`' + file.path + '`'), file.path);
    });

    test('cita todas as ferramentas registradas pelo plugin', () => {
        const storage = createStorage();
        const lore = new LorebookService(storage, () => ({ backupsPerBook: 20 }));
        const definitions = buildToolDefinitions({ fs: new StudioFS(storage), lore, system: new SystemService(storage, lore) });
        assert.equal(definitions.length, 40);
        const missing = definitions.map(d => d.name).filter(name => !everything.includes('`' + name + '`'));
        assert.deepEqual(missing, [], `ferramentas sem menção na Skill: ${missing.join(', ')}`);
        // O mapa rápido do SKILL.md (lido sempre) cita todas.
        const quick = definitions.map(d => d.name).filter(name => !content.includes('`' + name + '`'));
        assert.deepEqual(quick, [], `ferramentas fora do SKILL.md: ${quick.join(', ')}`);
    });

    test('instala o SKILL.md junto com as referências', async () => {
        const installed = [];
        const original = skillApi.installImport;
        skillApi.installImport = async request => {
            installed.push(...request.input.files.map(file => file.path));
            return original.call(skillApi, request);
        };
        await syncSkill({ loadFiles: async () => files });
        skillApi.installImport = original;
        skillApi.installed.clear();
        assert.deepEqual(installed, SKILL_FILES);
    });

    test('instala, reconhece que está atualizada e substitui versões antigas', async () => {
        const load = async () => content;
        assert.deepEqual(await syncSkill({ loadContent: load }), { status: 'installed' });
        assert.deepEqual(await syncSkill({ loadContent: load }), { status: 'up-to-date' });
        const status = await skillStatus();
        assert.equal(status.installed, true);
        assert.match(status.version, /^\d+\.\d+\.\d+$/);

        skillApi.installed.set(SKILL_NAME, { name: SKILL_NAME, version: '0.0.1', content: 'versão antiga' });
        assert.deepEqual(await syncSkill({ loadContent: load }), { status: 'replaced' });
        assert.equal(skillApi.installed.get(SKILL_NAME).content, content);
    });
});
