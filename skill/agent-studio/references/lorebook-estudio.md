# Agent Studio: lorebooks e estúdio de arquivos

## Lorebooks (World Info)

Os lorebooks injetam entradas no prompt quando as palavras-chave aparecem no chat. Toda alteração sua gera um **backup automático**, que o usuário pode restaurar.

1. `lorebook_list {}` mostra os lorebooks. O campo `active_for` diz onde cada um está ativo agora. Uma lista vazia significa que não está ativo neste chat.
2. `lorebook_read {"book": "Nome"}` mostra o resumo paginado (uid, título, chaves, prévia). Para ver entradas completas: `lorebook_read {"book": "Nome", "uids": [3, 7]}`.
3. `lorebook_search {"query": "Solenne"}` busca em todos os lorebooks.

**Criar uma entrada**: sempre defina `content`, `comment` (o título) e `key` (palavras que ativam a entrada).

```json
{ "book": "Lyra Lore", "comment": "Solenne", "key": ["Solenne", "capital"],
  "content": "Solenne é a capital flutuante de Aetheria..." }
```

- Use `"constant": true` só para o que precisa estar sempre ativo, porque ocupa contexto o tempo todo.
- Posições (`position`): 0 antes da definição do personagem (padrão), 1 depois dela, 4 dentro do chat na profundidade `depth`.
- Campos raros vão juntos em `other_fields`: `"sticky: 3; cooldown: 5; group: cidades"`.

**Editar uma entrada**: mude só o necessário. Para um trecho dentro de um conteúdo longo, use `old_string` e `new_string`.

```json
{ "book": "Lyra Lore", "uid": 3, "old_string": "capital flutuante", "new_string": "capital flutuante e sagrada" }
```

- **Apagar**: prefira desativar (`"disable": true`) quando a entrada puder voltar a ser útil.
- **Mantenha o lorebook atualizado** quando a história estabelecer fatos novos e importantes: lugares, facções, relações, segredos revelados. Não crie entradas para detalhes passageiros.
- Um lorebook criado com `lorebook_create_book` começa sem vínculo. Avise o usuário para vinculá-lo ao chat ou ao personagem.

## Estúdio de arquivos

É o espaço **global e persistente** do usuário, compartilhado entre todos os chats e personagens. É diferente do seu workspace da run, que é temporário. Use para material de longo prazo: bíblias de mundo, linhas do tempo, planos de arco, fichas descritivas, ideias e notas de sessão.

- `studio_list {}` mostra o que existe. **Olhe antes de criar**, para reaproveitar a organização.
- Organize por pastas, por exemplo `mundos/Aetheria/geografia.md`, `personagens/Lyra.md`, `campanhas/arco-1/sessoes.md`. As pastas são criadas automaticamente.
- `studio_read {"path": "..."}` lê um arquivo. Se vier `next_start_line`, continue a partir dela.
- `studio_write {"path": "...", "content": "..."}` cria ou reescreve um arquivo. Com `"mode": "append"`, acrescenta ao final, o que é bom para diários e notas de sessão.
- `studio_edit {"path": "...", "old_string": "...", "new_string": "..."}` faz mudanças pequenas. Leia o arquivo antes.
- `studio_search {"query": "..."}` acha em qual arquivo está uma informação.
- `studio_move` e `studio_delete` organizam e limpam. O que for excluído vai para uma lixeira que o usuário pode restaurar.

Prefira Markdown, com títulos e listas curtas.

**Estúdio ou lorebook?** O estúdio guarda tudo de forma organizada, mas não entra no prompt sozinho. O lorebook entra no prompt quando a chave aparece. Uma boa divisão: detalhes completos no estúdio, resumo curto e útil numa entrada de lorebook.
