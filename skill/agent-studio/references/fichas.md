# Fichas: NPCs, monstros, características e poder

## Criar

**Não invente números**: `threat` preenche atributos, Vida, Defesa e um ataque equilibrados. `weak` (cai num golpe), `common` (pessoa comum), `strong`, `elite`, `boss` (luta para o grupo todo). O que você passar junto vale mais.

```json
{ "name": "Capitão Voss", "role": "enemy", "threat": "strong", "type": "mercenário",
  "description": "Ex-soldado que vende a espada a quem paga.", "personality": "Frio; respeita coragem.",
  "goal": "Receber e ir embora.", "secret": "Foi contratado pelo próprio prefeito.",
  "body": "Cabelo: grisalho, raspado; Marcas: cicatriz no queixo", "tags": "Porto Cinza, Mercenários", "attitude": "hostil", "money": 40 }
```

- `role`: `npc` (neutro), `ally` (aparece no estado do jogo e descansa com o grupo), `enemy`, `monster`, `boss`.
- **Grupo**: `{"name": "Goblin", "role": "monster", "threat": "weak", "count": 3}` cria Goblin 1, 2 e 3.
- **Bestiário** antes de criar um tipo comum: `{"action": "list", "query": "goblin"}` e `{"action": "spawn", "creature": "Goblin", "count": 3}`. Guarde com `"save"` uma criatura marcante que possa reaparecer.
- **Personagem recorrente com entrada em lorebook**: `"link_lorebook": "Nome do lorebook #3"` (ache o uid com `lorebook_search`). A ficha passa a valer em todo chat com esse lorebook.
- Figurantes sem importância não precisam de ficha: ponha em `residents` do lugar.

## Interpretar

Fale e aja como a descrição, a personalidade e o objetivo mandam. `Secret` é só seu: dê pistas, nunca conte direto. Mude `role` e `attitude` com `sheet_update` quando a relação mudar (hostil, desconfiado, neutro, amigável, aliado). Passar `threat` no `sheet_update` **refaz os números**.

## Aparência

Em partes, com `body`: `"Cabelo: azul, 50 cm; Olhos: verdes; Roupa: capa de viagem gasta"`. Vale qualquer parte. Só as citadas mudam: `"Cabelo: curto, chamuscado"` troca os detalhes, `"Cabelo: +preso"` acrescenta e `"Barba: none"` tira.

- **Descreva as pessoas como a ficha diz.** A linha `Aparência` do `[Estado do jogo]` traz quem está em cena. Mostre os detalhes aos poucos, na ação, sem recitar a lista.
- **Atualize quando a história mudar o corpo ou a roupa**: corte de cabelo, cicatriz, braço perdido, disfarce.
- Ao criar alguém que vai reaparecer, dê 2 a 5 partes marcantes.

## Tags e características

- **Tags**: marcas curtas, como vila, facção, posto ou estado: `"tags": "Konoha, Genin"`. Uma lista troca todas; `"+Chunin, -Genin"` acrescenta e tira.
- **Características**: nome e valores: `"traits": "Afinidades: Elétrico, Vento; Clã: Uchiha"`. As outras ficam como estão. `"Afinidades: +Fogo"` acrescenta e `"Clã: none"` apaga. Use os nomes que `system_info` lista em `Characteristics`; crie outros só quando fizer sentido.

Elas não mudam os dados sozinhas, mas **pesam na história**: quem tem afinidade com Vento aprende técnicas de vento mais fácil, um guarda de Suna desconfia de alguém de Konoha. Atualize quando algo mudar de verdade (promoção, exílio, dom despertado). `sheet_list {"tag": "Konoha"}` acha quem tem.

## Nível de poder (opcional)

Se o usuário usa, o `[Estado do jogo]` traz todos em ordem, do mais forte ao mais fraco.

- **É a força real.** Compare antes de narrar uma luta: quem tem muito mais poder domina, mesmo que o dado do outro seja bom.
- **Os personagens não veem os números**, a não ser que a história permita. Mostre pela pressão, velocidade e estrago.
- Defina o de quem importa, coerente com os outros: `"power": "18000"` ou `"Ninjutsu 4, Taijutsu 3.5"`, sem ponto de milhar. Em treino e superação, `"+500"`, `"+10%"` ou `"Ninjutsu +1"`.
- `power_shown` é o que a pessoa **aparenta** ter quando esconde o poder: os outros reagem a isso (`"none"` para de esconder).

**Transformações** (`transform`): aplica poder, bônus, custo e duração. **Não multiplique nada à mão.**

```json
{ "sheet": "Aria", "form": "Kaioken", "effect": "x3" }
{ "sheet": "Aria", "form": "base" }
```

- `effect` só para uma forma `variável`, ou para uma que ainda não existe: ela fica guardada como só daquele personagem. Faça isso apenas em momentos marcantes.
- Recusou (sem recurso, não liberada, poder baixo)? A tentativa falhou: narre assim. `"action": "unlock"` libera.
- Se `system_info` mostrar `power_in_rolls`, a diferença de poder **já entra** nos testes e no dano.
