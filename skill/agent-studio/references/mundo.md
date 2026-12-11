# Agent Studio: missões, tempo e mapa

### Missões

`quest` é o diário do jogador: trabalhos, promessas, mistérios. Crie quando ele aceitar ou descobrir um objetivo; `secret` guarda a verdade que só você sabe.

```json
{ "action": "create", "title": "Resgatar Mira", "objectives": ["Achar o porão", "Falar com o guarda"], "giver": "Bento", "secret": "O guarda é cúmplice." }
```

- Objetivo cumprido: `{"action": "update", "quest": "Mira", "complete_objectives": ["1"]}` (número ou texto). Novos: `add_objectives`.
- `"action": "complete"` ou `"fail"` quando a história resolver.

### Tempo

`game_time` guarda o dia, a hora e o clima. Avance quando o tempo passar na história (viagem, descanso, espera): `{"advance_hours": 8}`, `{"set_time": "dusk"}`, `{"weather": "neblina"}`. Uma hora que já passou hoje vai para o dia seguinte. Leve a hora em conta (lojas fechadas à noite, guardas trocando de turno).

## Mapa (mundo › região › local)

Um mapa por **mundo** (o usuário escolhe o mundo do chat; o padrão é o último usado com o personagem). Três níveis:

- **world**: continentes, reinos, planos. Sem pai.
- **region**: cidades, florestas, bairros. Dentro de um lugar `world`.
- **local**: taverna, loja, quarto, clareira. Dentro de uma `region` ou de outro `local` (quarto dentro da taverna).

**Só o local atual entra no prompt**, como um bloco `[Localização atual: …]` com resumo, lugares dentro, saídas e quem está lá. O resto do mapa fica fora para economizar tokens: consulte com `map_look` e `map_search` quando precisar. As entradas de lorebook vinculadas a um lugar só são ativadas enquanto o jogador está nele (ou dentro dele).

O mapa pode começar vazio. **Crie os lugares conforme a história chega neles**, sem inventar o mundo inteiro de uma vez.

1. `map_look {}` mostra onde o jogador está: caminho, resumo, detalhes, `secret` (só para você), saídas e quem está lá. Com `{"place": "Nome"}`, outro lugar.
2. `map_create` cria um lugar. Sem `parent`, uma região vai para o mundo atual e um local para a região atual.

```json
{ "name": "Taverna do Corvo", "level": "local", "parent": "Solenne", "type": "taverna",
  "summary": "Barulhenta, cheira a cerveja e fumaça.", "secret": "O dono esconde um mapa no porão.",
  "residents": [{ "name": "Mira", "description": "taverneira" }],
  "connect_to": [{ "place": "Rua do Mercado", "description": "porta da frente" }],
  "move_player_here": true }
```

3. **`map_move {"to": "Nome"}` toda vez que o jogador mudar de lugar na história.** Sem isso o prompt mostra o lugar errado. Para um NPC: `{"who": "Voss", "to": "Porão"}`; `"to": "none"` tira um NPC do mapa.
4. `map_connect {"from": "A", "to": "B", "description": "estrada (2 dias ao norte)"}` liga lugares. Use `"locked": true` para portas trancadas, `"hidden": true` para passagens secretas (ficam fora do prompt até serem descobertas; depois mude para `false`), `"two_way": false` para mão única e `"remove": true` para desfazer.
5. `map_update` muda um lugar: textos, `parent`, `add_residents` / `remove_residents`, `link_lorebook` / `unlink_lorebook` (`[{"book": "…", "uid": 3}]`) e `known` (o jogador conhece ou não).
6. `map_search {"query": "ferreiro"}` acha lugares por nome, tipo, texto ou morador. `map_delete` apaga um lugar destruído (com coisas dentro, `"recursive": true`).

- **Moradores sem ficha** (`residents`) são figurantes do lugar: taverneira, guarda, mendigo. Personagens importantes ganham ficha (`sheet_create`) e se movem com `map_move {"who": …}`.
- `summary` é curto (vai para o prompt). Descrição longa vai em `details`.
- Os nomes ignoram acentos e maiúsculas (`"porao"` acha "Porão").
