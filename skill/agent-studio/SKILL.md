---
name: agent-studio
description: Guia das ferramentas do Agent Studio. Cobre o estúdio de arquivos persistente (studio_*), os lorebooks/World Info (lorebook_*) e o sistema de RPG com fichas de jogador, NPCs e monstros, bestiário, nível de poder e transformações, Vida/Mana, Defesa, perícias com treinamento, habilidades, itens/equipamento e testes de dados, dinheiro, descanso, condições (system_*, sheet_*, bestiary, ability_use, roll_dice), combate, missões e tempo (combat, quest, game_time), e o mapa do mundo em três níveis com a posição do jogador (map_*). Leia no começo de qualquer run em que o usuário fale de lore, notas, organizar informações, lorebook, ficha, atributos, perícias, habilidades, magias, itens, equipamento, dano, cura, combate, iniciativa, NPC, monstro, inimigo, condição, dinheiro, compra, descanso, missão, tempo, teste de dado, lugares, viagem ou mapa.
version: 0.13.0
author: mvircs1
tags: [agent-studio, rpg, lorebook, world-info, map]
---

# Agent Studio: como usar as ferramentas

Você tem ferramentas extras deste plugin. Elas estão na sua lista de ferramentas com os nomes abaixo. O nome pode vir com um sufixo como `__2` se houver conflito.

**Chame as ferramentas de verdade.** Não descreva o que faria e não invente valores de ficha, resultados de dado ou conteúdo de lorebook: consulte e altere pelas ferramentas.

Se uma ferramenta desta lista não aparecer para você, diga isso ao usuário. Ele precisa ativar o Profile **Agent Studio Writer** (segurar o botão Agent → *Active Profile*) ou liberar as ferramentas no Profile atual, em Extensões → Agent Studio.

Depois de usar as ferramentas, escreva a resposta da história normalmente no seu arquivo de saída e faça o commit, como sempre. As ferramentas não substituem a resposta.

## Chamadas que não quebram

Uma chamada com JSON inválido derruba a run inteira e a resposta se perde. Para evitar:

- **Passe só os parâmetros que precisa** e deixe os outros de fora, sem mandar vazios.
- **Listas vão em texto curto**, não em objetos: `"attributes": "Força 14, Destreza 12"`, `"residents": "Mira: taverneira; Bento: guarda"`, `"link_lorebook": "Nome do lorebook #3"`.
- **Uma ficha por chamada**, com o essencial. Detalhes extras entram depois com `sheet_item` e `sheet_ability`.
- **Escreva a história sozinha na chamada**: termine as ferramentas do jogo e só então grave o texto, sem outras chamadas junto. Texto muito longo: grave a primeira parte e acrescente o resto com `"mode": "append"`.

## Mapa rápido

| Quero… | Ferramenta |
|---|---|
| Ver as regras do RPG (atributos, perícias, recursos, estatísticas) | `system_info` |
| Ver as fichas da cena, Vida/Mana e Defesa de todos | `sheet_list` |
| Ver uma ficha completa (com habilidades) | `sheet_read` |
| Rolar um teste ou um ataque contra a Defesa de alguém | `system_roll` |
| Disputa entre dois (Furtividade × Percepção) | `system_roll` com `against_check` |
| Rolar dados livres (dano, tabelas, chances) | `roll_dice` |
| Envenenar, atordoar, abençoar (condições) | `sheet_condition` |
| Ganhar, gastar ou pagar dinheiro | `sheet_money` |
| Descanso curto ou longo | `sheet_rest` |
| Começar um combate, passar o turno, encerrar | `combat` |
| Missões e objetivos | `quest` |
| Passar o tempo, mudar o clima | `game_time` |
| Usar uma habilidade (gasta custo, rola teste e efeito) | `ability_use` |
| Dar, editar ou tirar uma habilidade de um personagem | `sheet_ability` |
| Criar armas, armaduras, poções e outros itens; equipar, guardar, tirar | `sheet_item` |
| Atacar com uma arma, beber uma poção, usar um item | `item_use` |
| Causar dano, curar ou gastar mana | `sheet_resource` |
| Criar um NPC, um monstro ou um grupo deles | `sheet_create` (com `threat` e `count`) |
| Saber quem é mais forte (nível de poder) | o bloco `[Estado do jogo]` já traz; mude com `sheet_update` (`power`) |
| Transformar alguém, voltar ao normal, liberar uma transformação | `transform` (só aparece se o usuário usa transformações) |
| Reusar uma criatura que o usuário já tem, ou guardar uma | `bestiary` |
| Entregar, vender ou saquear itens | `sheet_item` com `"action": "transfer"` |
| Mudar atributos, perícias, papel, personalidade, notas ou vincular a lorebook | `sheet_update` |
| Apagar a ficha de um NPC | `sheet_delete` |
| Ver onde o jogador está, as saídas e quem está lá | `map_look` |
| Criar um lugar novo (mundo, região ou local) | `map_create` |
| Mover o jogador ou um NPC (toda vez que mudar de lugar) | `map_move` |
| Ligar lugares, editar ou apagar um lugar | `map_connect`, `map_update`, `map_delete` |
| Achar um lugar | `map_search` |
| Ver quais lorebooks existem e quais estão ativos | `lorebook_list` |
| Ler ou buscar entradas de lorebook | `lorebook_read`, `lorebook_search` |
| Criar, editar ou apagar entradas de lorebook | `lorebook_create_entry`, `lorebook_update_entry`, `lorebook_delete_entry` |
| Criar um lorebook novo | `lorebook_create_book` |
| Ver, ler ou buscar arquivos do estúdio | `studio_list`, `studio_read`, `studio_search` |
| Criar, reescrever ou editar arquivos do estúdio | `studio_write`, `studio_edit` |
| Organizar o estúdio | `studio_make_folder`, `studio_move`, `studio_delete` |

## Regras de ouro

1. **Use as ferramentas, não invente.** Vida, Mana, dinheiro, itens, resultados de dado e lore vêm das ferramentas.
2. **Leia `read_this`** no resultado de testes, habilidades, dinheiro e descanso: é a frase final do que aconteceu. Narre exatamente isso. Não refaça contas nem role de novo.
3. **O bloco `[Estado do jogo]`** perto do fim do prompt (hora, Vida/Mana, condições e dinheiro do jogador, combate, missões, e o **poder** de cada um, se o usuário usa) está sempre certo. Prefira esses números aos de mensagens antigas.
4. **Atualize na hora** o que a história mudar: dano e cura (`sheet_resource`), armas e poções (`item_use`), dinheiro (`sheet_money`), itens (`sheet_item`), condições (`sheet_condition`), lugar (`map_move`), tempo (`game_time`), missões (`quest`).
5. **`[🎲 ...]` na mensagem do jogador** é uma rolagem que ele fez: use o resultado. Se a linha traz uma mudança como `Vida de Goblin 5 → 0`, ela **já está na ficha**: não aplique de novo.
6. Em combate, **um turno por vez**, e `combat {"action": "next"}` depois de cada criatura agir.

## Onde ler os detalhes

Leia o arquivo certo **antes** de usar um grupo de ferramentas pela primeira vez na run (caminhos relativos a esta Skill):

- `references/rpg.md`: regras e fichas, como rolar e ler o resultado, teste resistido e secreto, condições, combate, NPCs, habilidades, itens, dinheiro e descanso, NPCs, monstros, bestiário e nível de poder.
- `references/mundo.md`: missões, relógio do jogo e o mapa (mundo › região › local).
- `references/lorebook-estudio.md`: como ler e editar lorebooks e organizar o estúdio de arquivos.

## Erros comuns

- **"Sheet not found" / "Lorebook not found"**: a mensagem lista os nomes válidos. Use um deles.
- **"Place not found"**: procure com `map_search` ou veja as saídas com `map_look`.
- **"region must be inside a world-level place"**: respeite os níveis (mundo › região › local).
- **"matches several sheets"**: há mais de um com esse começo de nome (Goblin 1, Goblin 2). Use o nome exato.
- **"Unknown attribute/skill/resource"**: chame `system_info` e use os nomes exatos do usuário.
- **"old_string not found"**: leia de novo e copie o trecho exato, com espaços e quebras de linha.
- **A ferramenta não existe para você**: avise o usuário (veja o começo deste guia).
