# Nubi beta.4 — diário de engenharia

Base c185f61, branch feat/nubi-beta-4. Repositório público. Sem subagentes.

## Diagnóstico
Li a arquitetura, segurança, executor, gateway e ferramentas. O PR #21 já cobre aprovações por chamada, memória FTS5, tarefas, terminal, MCP e conectores limitados. Há seis rodadas fixas e nenhum checkpoint. O navegador do agente lê HTML estático. O Windows local bloqueou binários não assinados na etapa anterior. Manter Smart App Control e validar os binários no CI.

Próximo passo — integrar orçamento, recuperação e interpretação ao executor existente. Depois validar navegador, conectores e aceitação antes da publicação. As evidências abaixo distinguem servidores de teste de serviços reais.

## Etapa 1
Orçamento adaptativo, custos estimados, compactação, pausa e checkpoints em orchestrator/session.rs, goals.rs, turns.rs, storage.rs, providers/mod.rs e gateway.rs. Entrada pessoal sob demanda em App, LauncherPanel, ChatRoomsPanel e GoalControls. O E2E agora usa frases em português e inglês para gravar e negar uma sobrescrita.
O Windows recusou o build script de cargo check (4551). Validar no GitHub Actions. Próximo passo — navegador Playwright, PDF e testes de recuperação.

## Etapa 2
Adicionei worker Playwright (src-tauri/browser/worker.cjs, browser.rs), recurso de empacotamento, tela de aprovação e download PDF. Node e Chrome/Chromium são dependências em tempo de uso. Sessão isolada por roteiro com ações explícitas, mesma origem e aba manual.
node --test e2e/browser-acceptance.cjs passou localmente com Chrome real e site de teste local (formulário, DOM dinâmico, abas, seletor, download, PNG e PDF). Não valida serviços externos. Na CI inicial do PR #22 o teste de integração respondia apenas texto a duas verificações. A fixture HTTP agora solicita leitura de WORKSPACE.md e só finaliza com evidência. Adicionei casos de oito gravações reais e reabertura de banco. Próximo passo — validar na matriz, conectar APIs e reforçar a privacidade.

## Etapa 3
actions.rs e google.rs implementam operações limitadas de Gmail, Calendar, Drive, GitHub, Telegram e Discord. O painel de arquivos recebe a configuração OAuth Desktop e o servidor Rust verifica state e PKCE no loopback, com renovação no cofre. Permissões de API distintas das antigas consultas de identidade. Sem contas externas para verificar Google ou bots. Validação autorizada — integração HTTP local para esses provedores e teste público de leitura GitHub no push do Ubuntu. Próximo passo — resolver qualquer regressão da matriz e testar agendamentos e memória.

## Etapa 4
Agendamento diário local, pausa, retomada e exclusão por nome no chat. Alterações em orchestrator/recurrence.rs, goals.rs, gateway.rs, storage.rs e ChatRoomsPanel. Conversa temporária HTTP sem histórico local, controle de memória e edição com FTS. Bandeja Tauri com comandos de exibição, ocultação e saída. Teste novo de terminal com aprovação, stdout e exit 7. TypeScript passou. A execução anterior 51187243112 aprovou a recuperação, as oito ações, o fluxo de integração corrigido e a gravação sem comandos. Próximo passo — testar o coordenador, tray e agendamentos no CI e verificar os instaladores.

## Etapa 5
Acrescentei o monitor autorizado do Actions por repositório (polling de cinco minutos dos últimos cinco runs), relatórios a cada sete dias e deduplicação de alertas em orchestrator.rs, goals.rs, gateway.rs e recurrence.rs. Exigi recibos específicos para pedidos explícitos de envio e criação. No worker.cjs, bloqueei busca em senha e verificação anterior à interação. O teste local e2e/browser-acceptance.cjs passou novamente. Inspecionei verified.png de 51188368800 com gravação e releitura de delivery.md. A CI 51188363797 passou nos três sistemas. Próximo passo — verificar a embalagem, os números de versão e a execução em perfil vazio.

## Etapa 6
Versões de npm, Cargo, Tauri, WiX, README e formulário de bug atualizadas. Em ci.yml e release.yml, e2e/installed-linux.sh instala o pacote no runner Ubuntu, carrega o worker do pacote, inicia a aplicação com perfil XDG limpo e verifica quatro tabelas do SQLite. O PR anterior passou também em 51188368800. Próximo passo — conferir a execução desse teste na branch e corrigir qualquer falha antes da integração.

## Etapa 7
CI 51189446301 detectou a ordem incorreta dos recibos de branch e PR no novo teste. Corrigi a ordem e ampliei o exemplo em inglês. Persisti o instante inicial de intervalos no SQLite e derivei o resumo semanal de contagens reais de tarefas do agente. O chat mostra a origem e os arquivos do navegador. A pausa de memória é global e a permissão individual também bloqueia a busca automática. Testes locais de frontend 34/34 e build Vite passaram, com alerta de tamanho de chunk. Próximo passo — nova matriz e validação do .deb.

## Etapa 8
Retomada por outro executor. Árvore limpa em 31c07ee, sem alterações locais pendentes. O push 51189880498 aprovou os treze passos: 62 testes Rust nos três sistemas, leitura pública do GitHub em produção, Playwright E2E e .deb instalado no Ubuntu com perfil XDG vazio, quatro tabelas vazias e worker empacotado carregado. Conferi a correção dos recibos: a mudança ficou em obligations() (branch antes de pr), o teste permaneceu intacto e o uso em goals.rs:530 é por pertinência a conjunto. Lacunas encontradas — e2e/browser-acceptance.cjs não era coletado pela CI (só teste local), faltavam docs/releases/v0.1.0-beta.4.md e a seção do CHANGELOG. Ações — passo novo na CI do Ubuntu para o navegador do agente com Chromium empacotado e página local (AppArmor de userns relaxado somente no runner, chromiumSandbox mantido), notas de release bilíngues com tabela de evidências e seção 0.1.0-beta.4 do CHANGELOG. A matriz de 61a0d5c aprovou o push e o PR; o passo novo executou o teste real do navegador do agente (TAP ok 1, tests 1, fail 0) com o AppArmor de userns relaxado apenas no runner. Revisei as doze funcionalidades com evidências: recuperação sem duplicação em session.rs:199, tray com agendador vivo em lib.rs:133, laço de 20 s com intervalo persistido em orchestrator.rs:330, dezoito pontos de PermissionDenied. Esclareci em docs/goal-execution.md que os conectores de leitura são distintos das ações de API com envio e renovação. Próximo passo — integração na main, tag e release oficial.

## Etapa 9
A matriz de 6826c49 aprovou o push e o PR. O PR #22 foi marcado como pronto e integrado por merge commit (7433dae), seguindo a convenção do repositório. A CI da main aprovou os quatro jobs. Criei a tag anotada v0.1.0-beta.4 no merge commit; o workflow de release concluiu com sucesso em macOS aarch64 e x86_64, Ubuntu e Windows, e o job de checksums gerou o SHA256SUMS.txt. A release traz os dez artefatos esperados; o hash do instalador Nubi_0.1.0-beta.4_x64-setup.exe confere com o manifesto (b949e91d…). Publicada como pre-release com as notas bilíngues de docs/releases/v0.1.0-beta.4.md. Beta 4 concluída.

## Etapa 10 — recuperação do executor
Na branch `fix/nubi-runtime-reliability`, corrigi duas falhas do laço de objetivos: uma diretiva idêntica não encerra mais imediatamente a tarefa nem repete efeitos; o modelo recebe uma observação para usar o resultado anterior ou escolher outra estratégia. Falhas posteriores preservam evidências verificadas de etapas anteriores. O novo teste exercita duas gravações reais no workspace isolado, um caminho recusado, repetição bloqueada e conclusão por resposta HTTP local de teste — não é um teste de provedor externo nem do instalador desktop. `cargo test --manifest-path src-tauri\Cargo.toml --no-default-features --lib`: 62 passaram, 1 teste real do GitHub ignorado. Próximo passo — validar a execução pelo aplicativo instalado e seguir com os demais pontos de confiabilidade antes da publicação.
