# Execução de objetivos

Estas alterações são posteriores à beta.3. As capturas com equipes configuradas exemplificam um espaço em uso.

## Primeiro objetivo

1. Na tela inicial descreva o trabalho e revise a equipe sugerida. A criação funciona também com modelos de equipe locais. Configure um provedor para usar a IA.
2. Em Agentes, habilite somente as ferramentas necessárias. Em uma sala use **Executar** ou **/goal** para exigir uso de ferramenta. A detecção automática de verbos em português e inglês é heurística.
3. Para salvar uma nota sem modelo, envie a mensagem abaixo com Shift+Enter entre as linhas. O agente precisa de `write_file`.

```text
/note entrega.md
Primeira entrega da semana
```

4. Confira o caminho e os bytes na conversa e abra o arquivo no espaço do agente. No modo supervisionado ou ao sobrescrever um arquivo, revise o conteúdo antes de autorizar. Recusar ou parar não desfaz efeitos anteriores.

## Contrato do executor

O modelo recebe as operações permitidas. Para cada passo responde com um único bloco fechado. O campo plan é uma descrição pública e curta. Exemplo de resposta do provedor:

```nubi-action
{"action":"write_file","plan":"Gravar a entrega","path":"entrega.md","content":"Revisado"}
```

Após receber a observação, o modelo pode corrigir os argumentos ou solicitar `finish` com um campo `content`. Até seis rodadas, com a última reservada para entrega. Ações inválidas, repetidas ou sem permissão podem interromper o ciclo. A verificação cobre a operação (releitura, status HTTP, código de saída ou recibo persistido). A correspondência semântica completa com objetivos compostos ainda exige revisão humana. Uma conversa normal pode responder só em texto.

- Arquivos e memória usam o espaço do agente e o SQLite. O provedor recebe até 4.000 caracteres da observação. Evite dados confidenciais. A sala, o histórico de permissões e as notificações locais podem incluir argumentos.
- Terminal, leitura HTTPS sem redirecionamento, listagem GitHub, MCP descoberto e delegação pedem confirmação por chamada. Verifique destino, comandos e argumentos. O prazo é de dois minutos. A inspeção HTTP extrai texto de páginas estáticas. O isolamento do terminal varia conforme o sistema operacional.
- `create_team` prepara uma equipe supervisionada pelo catálogo local com o provedor do agente e sem agendamentos. `automation` permite listar fluxos e horários próprios, propor um fluxo desativado e criar um agendamento após revisão. A primeira execução de um agendamento novo conta o intervalo desde a primeira observação pelo processo ativo. Mantenha o Nubi em execução.
- Skills habilitadas entram no contexto. Plugins continuam pelos eventos configurados e ACP via adaptador Gemini. Não há instalação arbitrária de plugins pelo modelo.

## Conexões opcionais

Em Workspace, abra as conexões de leitura. Guarde a credencial, teste a consulta e conceda a permissão homônima ao agente. O teste faz uma leitura e descarta os dados. A execução envia o resultado ao modelo após aprovação. Desconectar remove a credencial local. Revogue também no provedor se necessário.

| Permissão | Credencial | Consulta |
| --- | --- | --- |
| gmail_labels | Token OAuth com gmail.labels | Nomes de marcadores |
| calendar_next | Token OAuth com calendar.events.readonly | Até cinco eventos do calendário principal |
| telegram_identity | Token do bot | Nome de usuário do bot |
| discord_identity | Token do bot | Nome de usuário do bot |

Não há fluxo de renovação OAuth nem envio de mensagens por esses conectores de leitura. Tokens expirados precisam ser substituídos. As ações revisadas de API (`gmail_api`, `calendar_api`, `drive_api`, `github_write`, `telegram_api`, `discord_api`) são permissões distintas: o Google usa o fluxo de app instalado com PKCE e renovação no cofre, e todo envio exige pedido explícito e recibo específico. O cofre e o gateway autenticado existentes protegem o acesso. Use apenas clientes de confiança.

## Validação

Execute `npm test`, `npm run build` e `cargo test --manifest-path src-tauri/Cargo.toml --locked --all-targets`. A suíte Rust usa um servidor HTTP de teste para o protocolo de modelo e grava arquivos reais. O Playwright usa o daemon Rust com banco inicialmente vazio. Consulte [.github/workflows/ci.yml](../.github/workflows/ci.yml) para os parâmetros e execute a suíte inteira em ordem com dados descartáveis. Os testes não exigem contas de terceiros.
