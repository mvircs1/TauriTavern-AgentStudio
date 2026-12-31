# Habilidades e itens

## Habilidades (magias, poderes, técnicas)

Custo, um teste para acertar (sem ele, sempre funciona), um efeito (dados ou texto) e os campos extras do usuário.

```json
{ "sheet": "Aria", "name": "Flecha Arcana", "description": "Uma flecha de energia que persegue o alvo.",
  "cost": 2, "cost_resource": "Mana", "check": "Destreza", "effect": "1d8+DES", "effect_mode": "damage", "fields": "Alcance: 30 m" }
```

- Crie quando o personagem aprender algo na história ou o usuário pedir. Custo coerente com a força.
- Editar: `"action": "update"` com o nome atual em `ability`. Tirar: `"action": "remove"`.
- **Usar**: `ability_use {"sheet": "Aria", "ability": "Flecha Arcana", "target": "Goblin"}` cobra, rola contra a Defesa e já aplica o dano ou a cura. Sem `target`, a cura vai para quem usou. Sem recurso, a ferramenta recusa: narre a falta de energia.

## Itens

O bônus de um item **só vale equipado** numa parte do corpo (`slot`); o resto fica na `"mochila"`.

```json
{ "name": "Espada Longa", "kind": "weapon", "attack": "Luta", "damage": "1d8+FOR", "damage_type": "corte", "slot": "Mão principal", "value": 15 }
{ "name": "Cota de Malha", "kind": "armor", "slot": "Torso", "bonus_target": "Defesa", "bonus_value": 3 }
{ "name": "Poção de Cura", "kind": "consumable", "effect": "2d4+2", "quantity": 3, "value": 25 }
```

- **Consumível**: `effect_mode` `heal` (padrão), `damage` (bomba, veneno) ou `none`; muda `effect_resource` (padrão Vida).
- **Garras e presas**: arma com `"slot": "natural"`. Não dá para saquear.
- **Usar** (`item_use`): `{"item": "Espada Longa", "target": "Goblin"}` rola o ataque e aplica o dano (o crítico já entra na conta). `{"item": "Poção de Cura"}` bebe e gasta 1. Alvo sem ficha: passe `dc`.
- **Equipar ou guardar**: `{"action": "update", "item": "Espada Longa", "slot": "mochila"}`.
- **Gastar** sem usar o efeito: `{"action": "update", "item": "Flecha", "quantity_delta": -1}`. Em 0, some.
- **Dar, vender, saquear**: `{"action": "transfer", "sheet": "Capitão Voss", "to": "Aria", "item": "all"}` passa os itens e o dinheiro de um caído. Com o nome de um item, só ele.
