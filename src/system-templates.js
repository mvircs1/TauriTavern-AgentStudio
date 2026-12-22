// Sistemas prontos para começar ("Novo sistema"). São só pontos de partida: tudo é editável depois.
// Formato de definitionFromPlan (system-definition.js): atributos citados pelo nome.

import { DEFAULT_SYSTEM } from './system-definition.js';

const skill = (name, attribute, description = '') => ({ name, attribute, description });

const ABILITY_FIELDS = DEFAULT_SYSTEM.abilityFields;

export const SYSTEM_TEMPLATES = Object.freeze({
    simples: {
        label: 'Simples (padrão)',
        description: '5 atributos, 8 perícias, Vida e Mana. 1d20 + modificador.',
        plan: { ...DEFAULT_SYSTEM },
    },
    d20: {
        label: 'Fantasia d20',
        description: '6 atributos, 20 perícias, Classe de Armadura e proficiência. 1d20 + modificador, estilo D&D.',
        plan: {
            default_score: 10,
            currency: 'Peças de ouro',
            dice: { countMode: 'fixed', fixedCount: 1, sides: 20, keep: 'highest', attributeBonus: 'modifier', zeroRule: 'lowest2', naturalRule: 'normal' },
            attributes: [
                { name: 'Força', description: 'Poder físico: levantar, empurrar, golpear.' },
                { name: 'Destreza', description: 'Agilidade, reflexos e equilíbrio.' },
                { name: 'Constituição', description: 'Saúde, vigor e fôlego.' },
                { name: 'Inteligência', description: 'Memória, raciocínio e estudo.' },
                { name: 'Sabedoria', description: 'Percepção, intuição e força de vontade.' },
                { name: 'Carisma', description: 'Presença, persuasão e liderança.' },
            ],
            skills: [
                skill('Luta', 'Força', 'Atacar corpo a corpo.'),
                skill('Pontaria', 'Destreza', 'Atacar à distância.'),
                skill('Acrobacia', 'Destreza', 'Equilíbrio, piruetas, escapar.'),
                skill('Adestrar Animais', 'Sabedoria', 'Acalmar, montar e comandar animais.'),
                skill('Arcanismo', 'Inteligência', 'Magia, símbolos e planos.'),
                skill('Atletismo', 'Força', 'Escalar, nadar, saltar, agarrar.'),
                skill('Atuação', 'Carisma', 'Música, teatro e entretenimento.'),
                skill('Enganação', 'Carisma', 'Mentir e disfarçar intenções.'),
                skill('Furtividade', 'Destreza', 'Mover-se sem ser notado.'),
                skill('História', 'Inteligência', 'Reinos, guerras e lendas.'),
                skill('Intimidação', 'Carisma', 'Ameaçar e impor medo.'),
                skill('Intuição', 'Sabedoria', 'Perceber mentiras e intenções.'),
                skill('Investigação', 'Inteligência', 'Deduzir e procurar pistas.'),
                skill('Medicina', 'Sabedoria', 'Estabilizar e diagnosticar.'),
                skill('Natureza', 'Inteligência', 'Plantas, bichos e clima.'),
                skill('Percepção', 'Sabedoria', 'Ver, ouvir e notar perigos.'),
                skill('Persuasão', 'Carisma', 'Convencer com tato.'),
                skill('Prestidigitação', 'Destreza', 'Furtar, esconder, truques de mão.'),
                skill('Religião', 'Inteligência', 'Deuses, ritos e mortos-vivos.'),
                skill('Sobrevivência', 'Sabedoria', 'Rastrear, caçar e se orientar.'),
            ],
            training_levels: [{ name: 'Proficiente', bonus: 2 }, { name: 'Veterano', bonus: 4 }, { name: 'Especialista', bonus: 6 }],
            resources: [
                { name: 'Vida', description: 'Pontos de vida. Em 0, o personagem cai.', default_max: 10 },
                { name: 'Mana', description: 'Energia para magias e poderes.', default_max: 10 },
            ],
            stats: [
                { name: 'Classe de Armadura', description: 'CD dos ataques contra o personagem. Armadura e escudo somam aqui.', base: 10, attribute: 'Destreza', defense: true },
                { name: 'Iniciativa', description: 'Ordem de ação no combate.', base: 0, attribute: 'Destreza' },
                { name: 'Deslocamento', description: 'Metros por turno.', base: 9 },
            ],
            ability_fields: ABILITY_FIELDS,
        },
    },
    ordem: {
        label: 'Investigação (pool de d20)',
        description: '5 atributos de 0 a 5 que são o nº de d20 (fica o maior), 28 perícias com treino +5/+10/+15, Vida, Esforço e Sanidade. Estilo Ordem.',
        plan: {
            default_score: 1,
            currency: 'Reais',
            dice: { countMode: 'attribute', fixedCount: 1, sides: 20, keep: 'highest', attributeBonus: 'none', zeroRule: 'lowest2', naturalRule: 'normal' },
            attributes: [
                { name: 'Agilidade', description: 'Reflexos, coordenação e velocidade.' },
                { name: 'Força', description: 'Potência muscular e luta.' },
                { name: 'Intelecto', description: 'Raciocínio, memória e educação.' },
                { name: 'Presença', description: 'Sentidos, vontade e habilidades sociais.' },
                { name: 'Vigor', description: 'Saúde e resistência física.' },
            ],
            skills: [
                skill('Acrobacia', 'Agilidade'), skill('Adestramento', 'Presença'), skill('Artes', 'Presença'),
                skill('Atletismo', 'Força'), skill('Atualidades', 'Intelecto'), skill('Ciências', 'Intelecto'),
                skill('Crime', 'Agilidade', 'Arrombar, furtar, sabotar.'), skill('Diplomacia', 'Presença'), skill('Enganação', 'Presença'),
                skill('Fortitude', 'Vigor', 'Resistir a venenos, doenças e cansaço.'), skill('Furtividade', 'Agilidade'),
                skill('Iniciativa', 'Agilidade', 'Ordem de ação no combate.'), skill('Intimidação', 'Presença'),
                skill('Intuição', 'Presença', 'Perceber mentiras e intenções.'), skill('Investigação', 'Intelecto', 'Procurar pistas e interrogar.'),
                skill('Luta', 'Força', 'Atacar corpo a corpo.'), skill('Medicina', 'Intelecto'), skill('Ocultismo', 'Intelecto', 'Conhecer o sobrenatural.'),
                skill('Percepção', 'Presença'), skill('Pilotagem', 'Agilidade'), skill('Pontaria', 'Agilidade', 'Atacar à distância.'),
                skill('Profissão', 'Intelecto'), skill('Reflexos', 'Agilidade', 'Escapar de perigos rápidos.'), skill('Religião', 'Presença'),
                skill('Sobrevivência', 'Intelecto'), skill('Tática', 'Intelecto'), skill('Tecnologia', 'Intelecto'),
                skill('Vontade', 'Presença', 'Resistir a medo e efeitos mentais.'),
            ],
            training_levels: [{ name: 'Treinado', bonus: 5 }, { name: 'Veterano', bonus: 10 }, { name: 'Especialista', bonus: 15 }],
            resources: [
                { name: 'Vida', description: 'Pontos de vida. Em 0, o personagem cai, morrendo.', default_max: 20 },
                { name: 'Esforço', description: 'Energia gasta em habilidades e rituais.', default_max: 5 },
                { name: 'Sanidade', description: 'Estabilidade mental. Cai diante do horror; em 0, o personagem enlouquece.', default_max: 15 },
            ],
            stats: [
                { name: 'Defesa', description: 'CD dos ataques contra o personagem. Proteções somam aqui.', base: 10, attribute: 'Agilidade', defense: true },
                { name: 'Deslocamento', description: 'Metros por turno.', base: 9 },
            ],
            ability_fields: [...ABILITY_FIELDS, { name: 'Execução', description: 'Tipo de ação para usar (padrão, movimento, completa, reação).' }],
            body_slots: [
                { name: 'Cabeça' }, { name: 'Corpo', description: 'Roupas e proteções.' }, { name: 'Mão principal' }, { name: 'Mão secundária' }, { name: 'Vestimentas', description: 'Itens vestidos que dão bônus.' },
            ],
        },
    },
    futurista: {
        label: 'Futurista',
        description: 'Corpo, Reflexos, Técnica, Mente e Atitude de 1 a 8, somados direto ao d10. Vida, Energia e Humanidade.',
        plan: {
            default_score: 4,
            currency: 'Créditos',
            dice: { countMode: 'fixed', fixedCount: 1, sides: 10, keep: 'highest', attributeBonus: 'value', zeroRule: 'none', naturalRule: 'normal' },
            attributes: [
                { name: 'Corpo', description: 'Força física e resistência.' },
                { name: 'Reflexos', description: 'Velocidade, mira e coordenação.' },
                { name: 'Técnica', description: 'Máquinas, invasão e consertos.' },
                { name: 'Mente', description: 'Inteligência, percepção e vontade.' },
                { name: 'Atitude', description: 'Estilo, lábia e intimidação.' },
            ],
            skills: [
                skill('Luta', 'Corpo', 'Socos, lâminas, briga.'), skill('Atletismo', 'Corpo'), skill('Resistência', 'Corpo'),
                skill('Armas de Fogo', 'Reflexos', 'Atirar.'), skill('Furtividade', 'Reflexos'), skill('Pilotagem', 'Reflexos'),
                skill('Invasão', 'Técnica', 'Hackear sistemas e redes.'), skill('Eletrônica', 'Técnica'), skill('Primeiros Socorros', 'Técnica'),
                skill('Percepção', 'Mente'), skill('Investigação', 'Mente'), skill('Concentração', 'Mente'),
                skill('Lábia', 'Atitude'), skill('Intimidação', 'Atitude'), skill('Contatos', 'Atitude', 'Conhecer gente e conseguir coisas na rua.'),
            ],
            training_levels: [{ name: 'Treinado', bonus: 2 }, { name: 'Profissional', bonus: 4 }, { name: 'Lenda', bonus: 6 }],
            resources: [
                { name: 'Vida', description: 'Em 0, o personagem cai.', default_max: 25 },
                { name: 'Energia', description: 'Gasta em implantes e programas.', default_max: 10 },
                { name: 'Humanidade', description: 'Cai com implantes e traumas; em 0, a pessoa se perde.', default_max: 40 },
            ],
            stats: [
                { name: 'Defesa', description: 'CD dos ataques contra o personagem. Blindagem e cobertura somam aqui.', base: 6, attribute: 'Reflexos', defense: true },
                { name: 'Iniciativa', description: 'Ordem de ação no combate.', base: 0, attribute: 'Reflexos' },
            ],
            ability_fields: ABILITY_FIELDS,
            body_slots: [{ name: 'Cabeça' }, { name: 'Olhos', description: 'Óculos e implantes ópticos.' }, { name: 'Torso' }, { name: 'Mão principal' }, { name: 'Mão secundária' }, { name: 'Pernas' }, { name: 'Implantes', description: 'Ciberware instalado.' }],
        },
    },
    vazio: {
        label: 'Do zero',
        description: 'Só a Vida e a Defesa. Você cria o resto.',
        plan: {
            default_score: 10,
            attributes: [], skills: [], training_levels: [], ability_fields: [], body_slots: [],
            resources: [{ name: 'Vida', description: 'Em 0, o personagem cai.', default_max: 10 }],
            stats: [{ name: 'Defesa', description: 'CD dos ataques contra o personagem.', base: 10, defense: true }],
        },
    },
});
