// Configurações do plugin (extensionSettings.agentStudio): valores padrão, leitura e gravação.

export const SETTINGS_KEY = 'agentStudio';

export const DEFAULT_SETTINGS = Object.freeze({
    studioTools: true,
    loreReadTools: true,
    loreWriteTools: true,
    systemTools: true,
    mapTools: true,
    mapPrompt: true,
    mapLore: true,
    campaignTools: true,
    statePrompt: true,
    stateQuests: true,
    stateMarks: true,
    stateLooks: true,
    // Tags e características de quem está em cena ativam entradas de lorebook com essas chaves.
    marksLore: false,
    rollToChat: true,
    undoOnRegenerate: true,
    backupsPerBook: 20,
    // Última escolha de modelo nas janelas de gerar com IA.
    aiProfileId: '',
    aiMaxTokens: 4096,
});

export function getSettings() {
    const { extensionSettings } = SillyTavern.getContext();
    if (!extensionSettings[SETTINGS_KEY] || typeof extensionSettings[SETTINGS_KEY] !== 'object') {
        extensionSettings[SETTINGS_KEY] = structuredClone(DEFAULT_SETTINGS);
    }
    const settings = extensionSettings[SETTINGS_KEY];
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        if (!Object.hasOwn(settings, key)) settings[key] = value;
    }
    return settings;
}

export function saveSettings() {
    SillyTavern.getContext().saveSettingsDebounced();
}
