# Agent Studio

Add-on para o **modo Agent do [TauriTavern](https://github.com/Darkatse/TauriTavern)**, que é o SillyTavern compilado em Rust e roda no Android.

O Agent Studio adiciona cinco coisas:

1. **Um estúdio de arquivos próprio.** É um espaço global, compartilhado entre todos os chats e personagens, onde o Agent organiza, cria e edita arquivos: bíblias de mundo, fichas de personagem, rascunhos de lore, planos de arco, linhas do tempo. Você também pode abrir, editar e organizar tudo por um painel visual.
2. **Edição dos lorebooks (World Info) do SillyTavern/TT.** O Agent pode listar, ler e buscar entradas, além de criar, editar e excluir entradas e criar lorebooks novos. **Antes de cada alteração, o plugin guarda um backup** do lorebook, que você pode restaurar pelo painel.
3. **Um sistema de RPG simples, sem nível nem XP.** Tem atributos, perícias e recursos como Vida e Mana, todos editáveis. Há fichas para o jogador e para NPCs, e testes de dado com vários métodos (D&D, Ordem ou personalizado).
4. **Um mapa do mundo** em três níveis (Mundo › Região › Local) que a IA cria e conecta enquanto narra. Só o lugar atual vai para o prompt, o que economiza tokens. Há botões para preencher ou refinar o mapa a partir dos lorebooks, com o modelo que você escolher.
5. **Uma campanha por chat**: relógio do jogo (dia, hora, clima), rastreador de combate (iniciativa, turnos, rodadas) e diário de missões com objetivos. Um bloco curto de **estado do jogo** vai para o prompt, para a IA não esquecer nem inventar Vida, condições e de quem é a vez.

E o que o Agent faz numa resposta acompanha as **swipes**: gerar outra swipe desfaz o que a anterior fez, e voltar para uma swipe antiga refaz o que ela fez.

## Requisitos

- **TauriTavern 2.4.0 ou mais novo**: é a versão em que extensões passaram a poder registrar ferramentas no Agent.
- Uma API do tipo **Chat Completion**, exigida pelo próprio modo Agent.
- O painel do estúdio também abre no SillyTavern comum, com os arquivos guardados no navegador. Lá não existe modo Agent, então as ferramentas não aparecem.

## Instalação

O TauriTavern instala extensões a partir de uma **URL Git pública (https)**. Ele não aceita ZIP.

1. No TauriTavern, abra **Extensões → Instalar extensão**.
2. Cole esta URL:

   ```
   https://github.com/mvircs1/TauriTavern-AgentStudio
   ```

3. Recarregue a página, se ele pedir.

Para receber uma versão nova, use o botão de **atualizar** da extensão em Extensões e recarregue a página.

## Configuração (uma vez)

1. Em **Extensões**, abra a seção **Agent Studio**. O status deve mostrar "41 de 41 ferramentas registradas no Agent".
2. Em **Profile do Agent**, deixe selecionado **Agent Studio Writer (cópia do default-writer)** e toque em **Liberar ferramentas**.
   - O modelo só enxerga as ferramentas que estão liberadas no Profile ativo. O `default-writer` não pode ser editado, por isso o plugin cria uma cópia dele já com as ferramentas.
   - Se você já tem um Profile próprio, escolha ele na lista e libere as ferramentas nele.
   - Quando uma atualização traz ferramentas novas, o **Agent Studio Writer** recebe elas sozinho. Um Profile seu precisa ser liberado de novo.
3. **Segure o botão Agent**, perto do campo de mensagem, e escolha **Agent Studio Writer** em *Active Profile*.
   - A Skill `agent-studio` é instalada sozinha: um `SKILL.md` curto com as regras principais e três arquivos em `references/` (RPG, mundo, lorebook e estúdio) que a IA lê quando precisa. Ela ensina o Agent a usar as ferramentas: quando rolar dados, como atualizar Vida e Mana, como organizar o estúdio e os lorebooks. O arquivo está em [`skill/agent-studio/SKILL.md`](skill/agent-studio/SKILL.md).
   - A seção **Diagnóstico**, nas configurações da extensão, mostra se o Profile tem todas as ferramentas e se a Skill está instalada.
4. Ative o modo Agent e converse normalmente. Alguns pedidos que funcionam:
   - "organize o que sabemos sobre o reino no estúdio"
   - "crie uma entrada no lorebook da Lyra sobre a capital"
   - "faça um teste de Furtividade para mim"
   - "vamos para a taverna do porto" (a IA cria o lugar no mapa e move você)

## Como abrir o estúdio

Há três caminhos:

- o menu de extensões (ícone da varinha) → **Agent Studio**;
- o comando `/studio`;
- o botão **Abrir o estúdio** nas configurações da extensão.

O painel tem sete abas:

- **Arquivos**: árvore de pastas e editor, com visualização em Markdown. Para salvar, use **Ctrl+S** ou o botão. Se o Agent mudar o arquivo que você está editando, o painel avisa.
- **Sistema**: fichas e regras do RPG, explicadas abaixo.
- **Mapa**: mundos, lugares, conexões e onde o jogador está, explicado abaixo.
- **Campanha**: tempo, combate e missões do chat, explicado abaixo.
- **Backups**: cópias dos lorebooks feitas antes de cada alteração do Agent, no máximo uma por lorebook a cada run. Daqui você restaura, exporta em JSON ou faz um backup manual.
- **Atividade**: as últimas chamadas de ferramenta do Agent e o que cada uma fez, incluindo os testes de dado.
- **Lixeira**: arquivos excluídos, por você ou pelo Agent, que ainda podem ser restaurados.

## Sistema de RPG

**Regras** (sub-aba *Regras*):

- **Método de rolagem**, com três modelos prontos:
  - **D&D**: 1d20 + modificador do atributo, (valor − 10) ÷ 2.
  - **Ordem**: o valor do atributo é o número de d20 rolados, e fica o maior (Força 3 = 3d20). Com atributo 0, rola 2d20 e fica o menor.
  - **Direto**: 1d20 + o valor do atributo.

  Você também pode personalizar: quantos dados (fixo ou pelo atributo), tipo de dado (d4 a d100), se fica o maior, o menor ou a soma, como o atributo entra no total, e o valor inicial dos atributos.
- **Atributos**: vêm 5 por padrão (Força, Destreza, Constituição, Inteligência, Carisma). O ✏️ muda nome e descrição, o ➕ cria outro e a 🗑️ exclui.
- **Perícias**: vêm 8 por padrão. Cada uma fica ligada a um atributo, por exemplo Furtividade → Destreza.
- **Níveis de treinamento**: nomes e bônus editáveis. O modelo Ordem usa Treinado +5, Veterano +10 e Especialista +15.
- **Partes do corpo**: onde os itens são equipados. Vêm Cabeça, Torso, Mão principal, Mão secundária, Pernas, Pés e Acessórios, e dá para criar ou tirar.
- **Recursos**: vêm Vida e Mana, cada um com um máximo padrão. Dá para criar outros, como Estamina ou Sanidade.
- **Estatísticas**: valores derivados, calculados como base + modificador de um atributo + bônus da ficha. Vêm três:
  - **Defesa** = 10 + Destreza + bônus. É a CD dos ataques contra o personagem.
  - **Iniciativa** = Destreza + bônus.
  - **Deslocamento** = 9.
  
  Dá para criar outras, como Vontade ou Resistência Mágica, e escolher qual delas é a Defesa.
- **Campos de habilidade**: campos extras que toda habilidade tem, além de custo, teste e efeito. Vêm Alcance, Duração e Recarga.

A IA lê as descrições, então descreva cada item do jeito que você quer que ele seja usado. Há também um botão para restaurar as regras padrão.

**Contas (sem nível):**

- **Perícia** = os dados do método + o atributo (se o método somar) + o bônus do treinamento + um modificador extra livre + os itens equipados. Por exemplo, no Ordem, Destreza 2 com Pontaria Veterano e modificador 3 dá **2d20+13**.
- **Teste** = os dados + o total, contra uma dificuldade (CD): 10 é fácil, 15 é médio e 20 é difícil. Vantagem soma um dado e desvantagem tira um.
- **Ataque** = um teste contra a **Defesa** do alvo.

**Fichas** (sub-aba *Fichas*):

- **Jogador**: uma ficha por personagem (card), compartilhada entre os chats dele. O nome inicial é o da sua persona.
- **NPCs**: ficam no chat em que foram criados. Viajam junto com branches e exportações do chat.
- **NPC vinculado a um lorebook**: quando um personagem recorrente tem entrada num lorebook, a ficha dele pode ser vinculada a essa entrada. Aí ela aparece em todo chat onde esse lorebook estiver ativo. Você pode vincular pela própria ficha, ou a IA pode fazer isso sozinha.
- Na ficha você edita os valores, inclusive os bônus de estatística (armadura na Defesa, por exemplo). Os botões − e + ajustam Vida e Mana, e o 🎲 rola o teste, que aparece numa notificação e na aba Atividade. A IA mexe nas mesmas fichas pelas ferramentas.
- **Habilidades** (magias, golpes, poderes): cada ficha tem a sua lista. Cada habilidade tem:
  - nome e descrição;
  - **custo**, por exemplo 3 Mana;
  - **teste para acertar** (uma perícia ou atributo);
  - **efeito**, que pode ser dados como `2d6+FOR` (rolados no uso) ou texto;
  - os campos extras das Regras.

  O ➕ cria uma habilidade, o ✏️ edita e a 🪄 usa: paga o custo e rola o teste e o efeito. A IA usa as habilidades com `ability_use`, que também pode aplicar o dano ou a cura direto na ficha do alvo.
- **Perícias na ficha**: cada linha tem o seletor de treinamento, uma caixa de modificador extra e a rolagem pronta, por exemplo `[DES] Pontaria — Veterano — [3] — 2d20+13`.
- **Equipamento e mochila**:
  - Cada parte do corpo mostra o que está equipado. O resto fica na mochila.
  - Um item tem nome, quantidade, descrição e um bônus opcional numa estatística ou perícia, por exemplo colete +2 Defesa. O bônus só vale enquanto o item está equipado.
  - O ➕ cria um item, o ✏️ edita ou muda de lugar, e os botões − e + gastam ou somam a quantidade.

## Testes de dados: o que a IA recebe

Toda rolagem volta para a IA já resolvida, com uma frase pronta para ela seguir, por exemplo:

```
Aria — Pontaria: SUCCESS (total 27 vs DC 20, margin +7). This result is final: narrate exactly this outcome.
```

e a conta completa, com a origem de cada número:

```
2d20 (maior) [14, 7] → fica 14 + 10 (treino Veterano) + 3 (modificador extra) = 27
```

O resultado é sempre um de `SUCCESS`, `FAILURE`, `CRITICAL SUCCESS` (20 natural) ou `CRITICAL FAILURE` (1 natural), com a margem. Itens equipados e condições já entram na conta. Assim a IA não precisa somar nada nem adivinhar qual dado vale, que era onde ela se confundia. As habilidades (`ability_use`) também voltam com um resumo: acertou ou errou, quanto custou, quanto o efeito rolou e como ficou a Vida do alvo.

## Armas, armaduras e consumíveis

Cada item tem um **tipo** e um **valor** (preço na sua moeda):

- **Arma**: teste de ataque (uma perícia ou atributo, como Luta ou Pontaria), **dano** em dados (`1d8+FOR`, `3d6`), tipo de dano (corte, fogo…) e alcance.
- **Armadura**: use o bônus quando equipado (ex.: +3 Defesa).
- **Consumível** (poção, bomba, comida): um **efeito** em dados (`2d4+2`) que recupera ou tira de um recurso (Vida por padrão). Usar gasta um.
- **Ferramenta** e **Outro**: só descrição, bônus e valor.

Na ficha, o botão ⚔ da arma rola o ataque e o dano, e o 🧪 do consumível usa o item em você. Os dois resultados vão para a caixa de mensagem.

A IA usa `item_use`:
- com uma arma, rola o ataque contra a Defesa do alvo e, se acertar, rola o dano e tira da Vida dele. Um **crítico dobra os dados do dano**;
- com um consumível, aplica o efeito em quem usa (ou num alvo) e gasta um.

## Dinheiro, descanso e outras coisas da ficha

- **Dinheiro**: cada ficha tem dinheiro, ao lado do nome. O nome da moeda é seu (aba Regras, "Nome da moeda"; vem "Moedas"). A IA usa `sheet_money` para ganhar, gastar ou pagar de uma ficha para outra, e não deixa gastar mais do que tem. O dinheiro do jogador vai no bloco de estado do prompt.
- **Disposição dos NPCs**: hostil, desconfiado, neutro, amigável, aliado (ou um texto seu). Fica na ficha do NPC e a IA atualiza quando a relação muda.
- **Descanso**: o botão **Descansar** da ficha faz um descanso longo. A IA tem `sheet_rest`: longo (tudo ao máximo e as condições com duração acabam) ou curto (recupera metade de cada recurso), para uma ficha ou para todos.
- **Rolador livre**: na ficha, escreva `2d6+3` ou `1d8+FOR` e toque no 🎲. A IA tem `roll_dice` para dano sem habilidade, chances e tabelas (`1d100`).
- **Teste resistido**: dois personagens disputam (Furtividade contra Percepção, Atletismo contra Atletismo). Os dois rolam, o maior vence e o empate fica com o alvo.
- **Rolagem secreta**: a IA pode rolar sem contar os números (perceber uma armadilha, notar uma mentira) e mostrar só o que o personagem percebe.

## Suas rolagens vão para o chat

Quando você rola pelo painel (teste ou dados livres), o resultado entra na **caixa de mensagem**, como `[🎲 Furtividade de Aria: 1d20: 14 + 2 (Destreza) = 16 vs CD 15 → SUCESSO (margem +1)]`. Você escreve o resto da ação e manda; a IA vê a rolagem e usa o resultado, sem rolar de novo.

Também dá para rolar sem abrir o painel:

- `/teste Furtividade 15` (perícia e CD), `/teste Atletismo vantagem`;
- `/dado 2d6+3`, `/dado 1d8+FOR`.

Dá para desligar nas configurações ("Minhas rolagens vão para a caixa de mensagem").

## Condições

Envenenado, Atordoado, Caído, Abençoado… Cada ficha tem uma lista de condições (aba Sistema, ou a IA com `sheet_condition`):

- um **modificador** opcional em todos os testes, ou numa perícia, atributo ou estatística (Caído: −2 Defesa);
- uma **duração** opcional em rodadas de combate. Ela diminui sozinha a cada rodada e a condição acaba quando chega a 0.

O botão **Descansar** da ficha põe todos os recursos no máximo e encerra as condições com duração.

## Campanha

Aba **Campanha**, uma por chat:

- **Tempo**: dia, hora (manhã, tarde, noite, madrugada), clima e uma nota (lua cheia, festival). Botões +10 min, +1 h, +8 h e +1 dia. A IA avança o relógio com `game_time` quando o tempo passa na história.
- **Combate**: marque quem luta e escreva outros participantes (`Lobo 1, Lobo 2=14`, onde `=14` fixa a iniciativa). As fichas rolam a iniciativa sozinhas. A lista mostra a ordem, de quem é a vez e a Vida/condições de cada um. **Próximo turno** passa a vez e, a cada rodada nova, as condições perdem uma rodada. A IA faz o mesmo com `combat`.
- **Missões**: título, descrição, objetivos com caixinhas, quem pediu, recompensa e um segredo só do narrador. Concluir, falhar, reabrir, editar e excluir. A IA usa `quest`.

**Estado do jogo no prompt.** Antes de cada geração vai um bloco curto, por exemplo:

```
[Estado do jogo]
Tempo: Dia 3, 14:30 (tarde) · chuva fina
Aria: Vida 6/10, Mana 10/10 · Defesa 10 · condições: Envenenado (-2 todos os testes, 3 rodadas)
COMBATE, rodada 1. Ordem: ▶Aria (13), Goblin (8). Vez de: Aria.
  Goblin: Vida 10/10, Mana 10/10 · Defesa 10
Missões ativas: Resgatar Mira (falta: Achar o porão)
```

Dá para desligar o bloco, ou só as missões, nas configurações.

## Swipes: o que a IA fez acompanha a resposta

O TauriTavern deixa gerar outra resposta (swipe) sem apagar a antiga. O Agent Studio guarda, para cada resposta do Agent, o que ela mudou (estúdio, lorebooks, fichas, mapa e campanha):

- **Gerar uma swipe nova**: o que a resposta na tela fez é desfeito antes de gerar.
- **Voltar para uma swipe antiga**: o que a outra fez é desfeito e o que a antiga fez é **refeito**. Uma notificação diz o que mudou.
- **Apagar a swipe da tela**: o que ela fez some, e a swipe que fica na tela volta a valer.
- **Regenerar**: desfaz o que todas as swipes daquela mensagem fizeram.

Vale para a última mensagem do chat (onde as swipes ficam). Respostas geradas antes da v0.8 só podem ser desfeitas, não refeitas.

## Mapa

Um mapa do mundo em três níveis, que a IA constrói enquanto narra:

- **Mundo**: continentes, reinos, planos.
- **Região**: cidades, florestas, bairros (dentro de um lugar do nível Mundo).
- **Local**: taverna, loja, quarto (dentro de uma Região ou de outro Local).

O mapa começa vazio e **não há local inicial**: a IA cria os lugares quando a história chega neles, com as conexões entre eles (portas, ruas, estradas, fronteiras). Cada vez que o jogador muda de lugar, ela move a posição com `map_move`.

**Economia de tokens.** Só o **local atual** vai para o prompt, num bloco curto: caminho (Mundo › Região › Local), resumo, lugares dentro, saídas e quem está ali. O resto do mapa fica de fora; a IA consulta com `map_look` e `map_search` quando precisa.

- **Moradores sem ficha** (taverneira, guarda) moram num lugar e só aparecem no prompt quando o jogador está lá. NPCs **com ficha** também têm posição, por chat.
- **Lorebook por local**: vincule entradas de lorebook a um lugar. Elas são ativadas só enquanto o jogador está nele ou dentro dele. Deixe essas entradas sem palavra-chave para não aparecerem em outros lugares.
- **Um mapa por mundo.** O chat escolhe o mundo, e o padrão é o último usado com o mesmo personagem. A posição do jogador e dos NPCs é de cada chat.
- Ao regenerar ou trocar de swipe, os lugares, conexões e movimentos acompanham a resposta, como o resto.

**Aba Mapa** (no painel):

- seletor de mundo (criar, renomear, excluir) e "Você está em…", com um seletor para mudar a posição;
- árvore Mundo › Região › Local, com filtro. Lugares em itálico ainda não foram visitados neste chat e 🚶 marca onde o jogador está;
- editor do lugar: nome, tipo, "dentro de", resumo (vai para o prompt), detalhes, segredo (só o narrador sabe), moradores (um por linha, `Nome — papel`), conexões, NPCs com ficha presentes e entradas de lorebook vinculadas.

**Auto-preencher e Refinar.** Para não começar do zero:

1. Toque em **Auto-preencher** (cria os lugares que faltam) ou **Refinar** (melhora o que existe e completa o que falta).
2. Escolha os **lorebooks de contexto** (vêm marcados os ativos no chat). A cena do chat **não** é enviada.
3. Escolha o **modelo**: a conexão atual do narrador ou qualquer **Perfil de Conexão** (Chat Completion) que você tenha criado. Assim dá para usar uma API diferente da do narrador.
4. Escreva um **prompt auxiliar**, se quiser, por exemplo "foque na capital e crie três tavernas".
5. **Gerar** mostra uma prévia (lugares novos, atualizados, conexões e avisos). **Aplicar** grava. O botão **Desfazer** na aba volta o mapa ao que era antes do último preenchimento.

## Ferramentas que o Agent recebe

| Ferramenta | O que faz |
|---|---|
| `studio_list` | Lista pastas e arquivos do estúdio |
| `studio_read` | Lê um arquivo, paginando se for longo |
| `studio_write` | Cria ou reescreve um arquivo, ou acrescenta ao final dele |
| `studio_edit` | Troca um trecho exato do texto |
| `studio_search` | Busca em nomes e conteúdo |
| `studio_make_folder` | Cria uma pasta |
| `studio_move` | Move ou renomeia um arquivo ou pasta |
| `studio_delete` | Manda para a lixeira |
| `lorebook_list` | Lista os lorebooks e onde cada um está ativo (global, personagem, chat, persona) |
| `lorebook_read` | Mostra o resumo das entradas, indicando quais têm ficha, ou entradas completas |
| `lorebook_search` | Busca em títulos, chaves e conteúdo |
| `lorebook_create_entry` | Cria uma entrada, com backup antes |
| `lorebook_update_entry` | Edita campos de uma entrada ou um trecho do conteúdo, com backup antes |
| `lorebook_delete_entry` | Exclui uma entrada, com backup antes |
| `lorebook_create_book` | Cria um lorebook vazio |
| `system_info` | Mostra as regras: atributos, perícias, recursos, estatísticas, campos de habilidade e como funcionam |
| `sheet_list` | Lista as fichas disponíveis no chat, com Vida, Mana, Defesa e habilidades |
| `sheet_read` | Lê uma ficha completa, com modificadores, totais e habilidades |
| `sheet_create` | Cria a ficha de um NPC, que pode já nascer com habilidades e vinculada a um lorebook |
| `sheet_update` | Muda valores, bônus de estatística, notas e nome, ou vincula e desvincula a ficha de um lorebook |
| `sheet_resource` | Dano, cura ou gasto de Vida, Mana etc. |
| `sheet_ability` | Cria, edita ou remove uma habilidade de uma ficha |
| `sheet_item` | Cria itens (arma com ataque e dano, armadura, consumível com efeito, valor), equipa, guarda na mochila, consome ou remove |
| `ability_use` | Usa uma habilidade: paga o custo, rola o teste contra a Defesa do alvo e rola o efeito, podendo aplicar dano ou cura |
| `sheet_delete` | Exclui a ficha de um NPC |
| `system_roll` | Teste com o método de dados do usuário contra uma CD ou contra a Defesa de outra ficha, com vantagem ou desvantagem. Volta com o resultado pronto (SUCCESS/FAILURE, margem) e a conta. Também faz teste resistido (`against_check`) e rolagem secreta (`secret`) |
| `sheet_condition` | Põe, muda ou tira condições (modificador e duração em rodadas) |
| `sheet_money` | Ganha, gasta ou paga dinheiro de uma ficha para outra |
| `sheet_rest` | Descanso longo ou curto de uma, várias ou todas as fichas |
| `roll_dice` | Rola uma expressão livre (`2d6+3`, `1d100`, `1d8+FOR`) |
| `item_use` | Ataca com uma arma (ataque + dano no alvo, crítico dobra os dados) ou usa um consumível (efeito + gasta 1) |
| `map_look` | Mostra onde o jogador está (ou outro lugar): caminho, resumo, detalhes, segredo, saídas e quem está lá |
| `map_create` | Cria um lugar (mundo, região ou local), já com moradores, conexões e entradas de lorebook |
| `map_update` | Muda um lugar: textos, pai, moradores, entradas de lorebook vinculadas, conhecido ou não |
| `map_connect` | Liga dois lugares (porta, rua, estrada), com trancada, escondida ou mão única; ou remove a ligação |
| `map_move` | Move o jogador ou um NPC (com ou sem ficha) para um lugar |
| `map_search` | Busca lugares por nome, tipo, texto ou morador |
| `map_delete` | Apaga um lugar (e, com `recursive`, o que tem dentro) |
| `combat` | Começa um combate (rola a iniciativa), passa o turno, adiciona ou tira participantes, encerra |
| `quest` | Cria, atualiza, conclui ou falha missões e objetivos |
| `game_time` | Avança ou acerta o relógio do jogo e o clima |

As configurações da extensão têm interruptores para o estúdio, a leitura de lorebooks, a edição de lorebooks, o sistema, o mapa e a campanha. O mapa tem mais dois: colocar o local atual no prompt e ativar as entradas de lorebook do local. A campanha tem mais dois: colocar o estado do jogo no prompt e incluir as missões nele.

## Onde ficam os dados

- **No TauriTavern**, o estúdio, as regras, a ficha do jogador, as fichas vinculadas a lorebooks e os backups ficam na pasta de dados do app, em `_tauritavern/extension-store/agent_studio/`. Tudo isso entra no backup do próprio TT.
- **No SillyTavern pelo navegador**, os mesmos dados ficam no IndexedDB do navegador.
- **Os mapas** ficam no mesmo lugar, um por mundo. A posição do jogador e dos NPCs e o mundo escolhido ficam no próprio chat.
- **Fichas de NPC do chat** e a **campanha** (tempo, combate, missões) ficam dentro do próprio chat (`chat_metadata`), então acompanham branches e exportações.

Os lorebooks continuam sendo os arquivos normais do SillyTavern. O plugin só usa as funções oficiais de leitura e gravação.

## Limitações conhecidas

- Um lorebook criado pelo Agent não é vinculado automaticamente a chat nem a personagem. O vínculo é feito no painel de World Info.
- O Agent "vê" os lorebooks ativados no começo da run. Entradas que ele cria ou edita passam a valer nas próximas mensagens.
- O estúdio e as fichas não entram no prompt sozinhos: o Agent consulta pelas ferramentas quando precisa. Do mapa, só o local atual entra.
- O bloco do local atual é atualizado antes de cada geração. Se a IA mover o jogador no meio de uma run, o prompt muda na próxima mensagem.
- Auto-preencher com outro modelo precisa de um Perfil de Conexão do tipo Chat Completion.
- Ainda não há histórico de versões dos arquivos do estúdio. Só existe a lixeira.
- Ao regenerar ou trocar de swipe, o que o Agent mudou naquela resposta (arquivos, lorebooks, fichas, mapa, campanha) é desfeito ou refeito automaticamente. Runs com erro ou canceladas são desfeitas. Dá para desligar nas configurações. Se você editar à mão algo que uma swipe também mudou e depois trocar de swipe, a troca vale mais que a sua edição.
- O que você muda pelo painel não entra no desfazer: só o que o Agent faz.
- A IA não edita as regras do sistema (atributos, perícias, recursos). Isso fica com você, na aba Sistema.

## Desenvolvimento

- `node --test dev/core.test.mjs dev/system.test.mjs dev/skill.test.mjs dev/robust-undo.test.mjs dev/abilities.test.mjs dev/dice-items.test.mjs dev/map.test.mjs dev/swipes.test.mjs dev/campaign.test.mjs dev/basics.test.mjs dev/items.test.mjs` (ou `node --test "dev/*.test.mjs"`) roda os testes da lógica: estúdio, lorebooks, backups, registro das ferramentas, sistema de RPG, condições, mapa, campanha, swipes e Skill. Eles usam simulações do SillyTavern e da API do TauriTavern 2.4.0.
- Ao mudar ferramentas, atualize o `skill/agent-studio/SKILL.md` e a `version` dele. O teste da Skill falha se alguma ferramenta não estiver citada lá.
- `dev/harness.html` é uma página de teste da interface fora do app. Para usar, sirva a pasta do projeto (por exemplo `python -m http.server`) e abra `/dev/harness.html`.
- `docs/` guarda as anotações da pesquisa sobre o TauriTavern e o modo Agent.
- No console do app, `AgentStudio` expõe os serviços para depuração, por exemplo `AgentStudio.bridge.registeredIds()` e `AgentStudio.system.readSheet()`.
