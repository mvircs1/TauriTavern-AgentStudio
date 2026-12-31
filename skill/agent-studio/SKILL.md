---
name: agent-studio
description: Guia das ferramentas do Agent Studio. Cobre o estúdio de arquivos persistente (studio_*), os lorebooks/World Info (lorebook_*) e o sistema de RPG com fichas de jogador, NPCs e monstros, tags e características, bestiário, nível de poder e transformações, Vida/Mana, Defesa, perícias, habilidades, itens, testes de dados, dinheiro, descanso, condições (system_*, sheet_*, bestiary, ability_use, item_use, roll_dice), combate, missões e tempo (combat, quest, game_time), e o mapa do mundo com a posição do jogador (map_*). Leia no começo de qualquer run em que o usuário fale de lore, notas, organizar informações, lorebook, ficha, atributos, perícias, habilidades, magias, itens, dano, cura, combate, NPC, monstro, condição, dinheiro, descanso, missão, tempo, teste de dado, lugares, viagem ou mapa.
version: 0.15.0
author: mvircs1
tags: [agent-studio, rpg, lorebook, world-info, map]
---

# Agent Studio: como usar as ferramentas

As ferramentas abaixo estão na sua lista (o nome pode vir com um sufixo como `__2`). **Chame de verdade**: não descreva o que faria nem invente valores de ficha, dados ou lore.

Se uma delas não aparecer para você, avise o usuário: ele precisa ativar o Profile **Agent Studio Writer** (segurar o botão Agent → *Active Profile*) ou liberar as ferramentas em Extensões → Agent Studio.

Depois das ferramentas, escreva a resposta da história no seu arquivo de saída e faça o commit, como sempre.

## Regras de ouro

1. **O bloco `[Estado do jogo]`**, perto do fim do prompt, está sempre certo: hora, Vida/Mana, condições, dinheiro, combate, missões, poder e características de quem está em cena. Use esses números, não os de mensagens antigas, e não chame ferramenta para reler o que já está ali.
2. **A resposta de cada ferramenta já traz o resultado final em texto.** Narre exatamente isso: não refaça contas, não role de novo e não aplique duas vezes.
3. **Atualize na hora** o que a história mudar: dano e cura (`sheet_resource`), ataques e poções (`item_use`), dinheiro (`sheet_money`), itens (`sheet_item`), condições (`sheet_condition`), lugar (`map_move`), tempo (`game_time`), missões (`quest`).
4. **`[🎲 ...]` na mensagem do jogador** é uma rolagem que ele fez: use o resultado. Uma mudança como `Vida de Goblin 5 → 0` **já está na ficha**.
5. Em combate, **um turno por vez**, e `combat {"action": "next"}` depois de cada criatura agir.

## Chamadas que não quebram

Uma chamada com JSON inválido derruba a run inteira. Para evitar:

- **Passe só os parâmetros que precisa**; deixe os outros de fora.
- **Listas vão em texto curto**: `"attributes": "Força 14, Destreza 12"`, `"tags": "Konoha, Genin"`, `"residents": "Mira: taverneira; Bento: guarda"`.
- **Uma ficha por chamada**, com o essencial. O resto entra com `sheet_item` e `sheet_ability`.
- **Grave a história sozinha na chamada**, depois de terminar as ferramentas do jogo. Texto muito longo: a primeira parte e depois `"mode": "append"`.
- **Escreva com os espaços normais** entre as palavras, nos nomes e nos dados: `"Mão principal"`, `"1d6+2"`.

## Mapa rápido

| Quero… | Ferramenta |
|---|---|
| Regras do RPG (uma vez por run, antes de usar fichas) | `system_info` |
| Quem tem ficha, com Vida, Defesa e tags | `sheet_list` |
| Uma ficha completa | `sheet_read` |
| Teste, ataque ou disputa entre dois | `system_roll` |
| Dados livres (dano solto, tabelas, chances) | `roll_dice` |
| Atacar com arma, beber poção | `item_use` |
| Usar magia, poder ou técnica | `ability_use` |
| Dano, cura, gastar Mana | `sheet_resource` |
| Condições (envenenado, atordoado, abençoado) | `sheet_condition` |
| Dinheiro; descanso | `sheet_money`, `sheet_rest` |
| Criar NPC, monstro ou grupo | `sheet_create` (com `threat` e `count`) |
| Mudar ficha: descrição, aparência, tags, características, atributos, papel, poder | `sheet_update` |
| Dar, editar ou tirar habilidade; item | `sheet_ability`, `sheet_item` |
| Presentear, vender, saquear | `sheet_item` com `"action": "transfer"` |
| Transformar, voltar ao normal, liberar forma | `transform` (só existe se o usuário usa transformações) |
| Criaturas prontas do usuário | `bestiary` |
| Apagar ficha de NPC | `sheet_delete` |
| Combate; missões; relógio e clima | `combat`, `quest`, `game_time` |
| Onde o jogador está; achar um lugar | `map_look`, `map_search` |
| Criar lugar; mover alguém (toda vez que mudar de lugar) | `map_create`, `map_move` |
| Ligar, editar ou apagar lugar | `map_connect`, `map_update`, `map_delete` |
| Ver, ler e buscar lorebooks | `lorebook_list`, `lorebook_read`, `lorebook_search` |
| Criar, editar e apagar entradas; lorebook novo | `lorebook_create_entry`, `lorebook_update_entry`, `lorebook_delete_entry`, `lorebook_create_book` |
| Ver, ler e buscar arquivos do estúdio | `studio_list`, `studio_read`, `studio_search` |
| Escrever, editar e organizar arquivos | `studio_write`, `studio_edit`, `studio_make_folder`, `studio_move`, `studio_delete` |

## Onde ler os detalhes

As ferramentas já se explicam. Leia **só** o arquivo do assunto, e só quando tiver dúvida de como usar bem (caminhos relativos a esta Skill):

- `references/rpg.md`: quando e como rolar, ler o resultado, condições, combate, dinheiro e descanso.
- `references/fichas.md`: criar e interpretar NPCs e monstros, tags e características, bestiário, nível de poder e transformações.
- `references/itens.md`: habilidades, armas, armaduras, consumíveis e mochila.
- `references/mundo.md`: missões, relógio do jogo e o mapa (mundo › região › local).
- `references/lorebook-estudio.md`: lorebooks e arquivos do estúdio.

## Erros comuns

- **"not found" / "Unknown …"**: a mensagem lista os nomes válidos. Use um deles.
- **"matches several sheets"**: há mais de um com esse começo (Goblin 1, Goblin 2). Use o nome exato.
- **"old_string not found"**: leia de novo e copie o trecho exato.
- **"region must be inside a world-level place"**: respeite os níveis (mundo › região › local).
