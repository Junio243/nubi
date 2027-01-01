# Nubi — diário de engenharia

### 01/01/2027 · evidências de 2d9070a

O fluxo com NVIDIA Nemotron no Chrome terminou com 38.495 tokens de entrada e 2.919 de saída na contabilização do aplicativo. A recuperação devolveu a falha pedida e depois a saída esperada em duas chamadas aprovadas. A pesquisa abriu [NVIDIA NIM](https://docs.api.nvidia.com/nim/docs/run-anywhere) e [Gemini](https://aistudio.google.com/docs/pricing), gerou um arquivo de SHA-256 `46e6c7f27e0f4cc6e73a9a4bc81f4fd2c3ea8c7a50c4fb4026975b6023d6c5a5` e o releu. A gratuidade para prototipagem foi recuperada, mas a conclusão de tokens ilimitados não tem respaldo. A revisão factual independente continua necessária.

O retorno final da sessão de terminal já separava o diretório de trabalho. A UI recebia os fragmentos brutos antes dessa separação. O teste de aceitação reproduziu `INTERNAL_CWD_MARKER_EXPOSED`. O filtro no canal stdout retém só o possível prefixo do marcador privado entre leituras e não interfere com stderr. O teste adicional cobre todas as divisões do marcador e texto UTF-8 anterior a ele.

### 01/01/2027 · segunda validação do agente

- Windows, Chrome, SQLite e daemon isolados. Uma preferência declarada sem pedir memorização gerou um recibo de memória. Após reiniciar o processo e abrir outra conversa direta inicialmente vazia, o mesmo agente recuperou português, relatórios curtos e tabelas Markdown. Foram 12.013 e 7.070 tokens por objetivo.
- O movimento de amostra.txt para Textos/amostra.txt consumiu 11.273 tokens. O teste conferiu duas aprovações, conteúdo do destino e ausência da origem. Uma automação criada e executada pela UI gerou controle.md após aprovação via RPC. Um pedido pausado pela UI persistiu após reinício e foi retomado via RPC com o mesmo ID, nova aprovação e um único recibo verificado.
- Em 32fbf3c, com perfil isolado e política equilibrada, os especialistas internos Mia e Byte produziram index.html e estilo.css. O coordenador registrou três agentes, duas delegações, integração de dois arquivos e uma referência verificada. O objetivo registrou 15.043 tokens. O total do perfil também inclui subchamadas e outras tarefas.
- A pesquisa com URLs fornecidas leu NVIDIA e Gemini, gravou e releu apis.md, com 34.892 tokens. A revisão humana do conteúdo detectou uma conclusão incorreta sobre gratuidade. O executor corta observações em 4.000 caracteres. O novo extrator prioriza o conteúdo da página, preserva contexto de preços e sinaliza omissões. Conferir separadamente as afirmações no relatório de cada execução. As duas primeiras sessões com navegador terminaram com arquivo temporário bloqueado durante a limpeza, após gravarem os relatórios. O QA agora repete a limpeza com espera limitada.
- O teste de recuperação reproduziu um falso negativo na exigência de sucesso de um comando cujo propósito era provocar falha. Para exercícios de recuperação com dois comandos explícitos entre crases, a verificação exige o código não zero solicitado por `exit N` e a execução posterior do segundo comando exato com saída 0. A falha permanece não verificada. As demais exigências continuam obrigatórias.

## 01/01/2027 · PR #34 · sandbox, memória e testes reais

- Em 53078002856 a mensagem de erro de `exit 7` incluía o modo ativo `linux-landlock`. O QA confundia a ocorrência de Landlock com indisponibilidade. A classificação agora examina a recusa do daemon e mantém as verificações do código de saída, do objetivo e da ausência de sucesso aprendido. Atualizados zbus e zbus_macros para 6.12.0 e zbus_utils para 6.3.0. Auditoria sem vulnerabilidades, com avisos de manutenção de chrono e fxhash.
- [CI de cf567af](https://github.com/Junio243/nubi/actions/runs/53177989793) aprovada nos três sistemas. O QA offline no Linux registrou zero tokens, um arquivo com hash conferido após reinício, recusa sem gravação, saídas 0 e 7 e uma rotina de duas etapas.
- No Windows, ambos os RPCs de gravação aceitaram uma memória de sucesso inventada antes da correção. Agora categorias e marcações de execução são reservadas, e as lições não podem ser reescritas pelos RPCs de edição. As preferências permanecem editáveis. Seis testes do gateway passaram.
- O Início barrava comandos e notas locais sem modelo. A nova consulta ao parser do executor liberou o envio. Chrome com daemon e SQLite reais confirmou por cliques a aprovação e recusa de escrita, a execução de echo e a falha de exit 7. Após reiniciar, a sala e o arquivo persistiram. O cliente registrou falhas de conexão enquanto o daemon estava parado.
- NVIDIA `nvidia/nemotron-3-ultra-550b-a55b` respondeu pelo transporte HTTP real. O primeiro teste de conexão registrou 42 + 69 tokens. A resposta correta a 7 × 8 consumiu 6.367 tokens no objetivo. Armazenar uma preferência explícita e consultá-la após reiniciar consumiu 12.082 e 6.699 tokens. A mesma sala manteve histórico. O valor monetário calculado pelo aplicativo é estimado.
- A leitura de example.com foi negada pelo QA por usar `goal.browser`. O teste passou a autorizar somente leitura do endereço exato, sem passos extras. Um teste Rust reproduziu o recibo genérico `page` em lugar da URL lida. O painel passa a usar a observação do worker e o recibo usa a fonte validada sem parâmetros. Conferir a execução externa antes de atribuir autonomia de pesquisa ao produto.

## 31/12/2026 · rodada 2: memória confiável, colaboração real, honestidade de provedores, eficiência, conclusão e Início unificado (PR #34)

Branch: `feat/alxia-nubi-core-and-studio-rebuild` (PR #34, preservando `667ba90` e sem merge na `main` nem publicação de release).

### Causas raízes corrigidas
1. **Memória confiável (`memory.rs`, `orchestrator.rs`, `goals.rs`, `session.rs`, `gateway.rs`, `MemorySanctuaryPanel.tsx`)**:
   - Aprendizado de sucesso vinculado a evidências verificadas (`learn_from_goal` / `learn_from_finished_goal`): saídas não-zero, resultados incompletos ou metas não concluídas nunca viram lição positiva.
   - `audit_legacy_lessons` idempotente na inicialização (`memory_audit_v1`) e via RPC `audit_memories` coloca lições legadas suspeitas (`verified=false`, `exit_code`/`exit != 0`, contradição textual PT/EN incl. `exit code N` ou `run_command` sem evidência) em fila de revisão sem apagar dados; `query_memories` e `memories_for_prompt` retêm itens pendentes/descartados.
   - Fila de revisão na UI (`memory-review-panel`) com ações `Confirmar` e `Descartar da recuperação`.
2. **Colaboração real (`orchestrator/project.rs`, `orchestrator.rs`, `policy.rs`, `models.rs`, `tools.rs`, `plan.rs`, `evidence.rs`, `coordinator.rs`, `goals.rs`, `turns.rs`)**:
   - Compartilhamento autorizado de artefatos (`share_dependencies` em `shared/<path>`, `artifact.share` auditado), coleta verificada com SHA-256 (`collect_deliverables`, `artifact.collect`), execução em ondas DAG por `depends_on` em `dispatch_parallel_tasks` e consolidação final (`integrate_project`, `project.integrate`), exigindo que `index.html` e todas as referências locais resolvam em um único projeto integrado.
   - `RequirementKind::ProjectIntegrated` e `EvidenceCategory::ProjectIntegrate` integrados ao verificador.
3. **Provedores honestos e catálogos (`models.rs`, `providers/mod.rs`, `smart_setup.rs`, `coordinator.rs`, `storage.rs`, `gateway.rs`, `ProvidersPanel.tsx`, `translations.ts`, `App.tsx`)**:
   - Separação explícita de 4 estados: `installed`, `authenticated`, `model_unavailable` e `inference_verified`/`ready`. GitHub Copilot não é mais marcado como `ready` apenas por `gh auth status` e é recusado em `resolve_turn_provider` sem inferência funcional validada.
   - `refresh_provider_models` e `get_provider_models` com cache persistido; `ProvidersPanel` exibe as 4 pílulas de capacidade, botão `Atualizar modelos` em provedores com catálogo e aviso inline quando `defaultModel` não existe no catálogo atualizado.
4. **Eficiência e custo por objetivo (`goals.rs`, `tools.rs`, `orchestrator.rs`, `turns.rs`, `session.rs`, `storage.rs`, `gateway.rs`, `NubiHomePanel.tsx`, `NubiWorkspacePanel.tsx`)**:
   - Prompt compacto contendo apenas ferramentas concedidas (`tools::prompt_catalog` e schemas nativos filtrados por domínio), skills seletivas por cosseno, histórico limitado (10 msgs / 10.000 chars), fast-path `local_command` de 0 tokens para comando simples explícito e `plan_goal` omitido apenas para `CommandRan` único concreto com `terminal_exec` concedido (preservando planejamento validado para metas de arquivo/web/equipe).
   - Todas as chamadas (`interpret_goal`, `plan_goal`, `goal_loop`) contabilizam `prompt_tokens`, `completion_tokens`, `llm_calls` e `usd` em `token_usage` (`goal_id`) e em `Checkpoint`/`recentGoals`, exibidos por objetivo no Início e no Workspace.
5. **Conclusão de tarefas sem remover proteção contra loops (`plan.rs`, `goals.rs`)**:
   - `Progress::record_with_novelty` permite até 8 rodadas de exploração com saída realmente nova (`MAX_EXPLORE_ROUNDS = 8`), mantendo o corte estrito em 3 rodadas improdutivas/duplicadas (`MAX_NO_GAIN_ROUNDS = 3`).
   - `RequirementKind::BrowserAction` aceita recibos `intelligent_navigate`/`browser_inspect`/`web_source`; normalização diacrítica/PT↔EN em `satisfied_by`; atalho de duplicata quando já concluído exige `consecutive_tool_failures == 0` para preservar recuperação de erro.
6. **Início unificado e conversas (`storage.rs`, `gateway.rs`, `NubiHomePanel.tsx`, `ChatRoomsPanel.tsx`, `NubiWorkspacePanel.tsx`, `App.tsx`, `nubi2.css`)**:
   - `create_room` valida título/tipo/agentes (aceitando `"group"` como alias legado de `"team"`); `delete_room` protege `personal_room`, cancela turnos ativos e remove em cascata `goal_runs`, `permission_requests`, `tasks`, `messages` e atividades de navegador, emitindo `rooms.changed`.
   - `NubiHomePanel` agora reúne barra de conversas (criar com validação modal, alternar e excluir em 2 cliques) e Central da Tarefa inline (agentes envolvidos, progresso com pausar/retomar/cancelar, aprovações escopadas, erros acionáveis, resultados verificados e consumo/custo por objetivo).

### Validação local atualizada
- `cargo audit` (`src-tauri`): **0 vulnerabilidades** (2 avisos permitidos: `chrono`, `fxhash`).
- `cargo test --lib` (`NUBI_TERMINAL_NO_SANDBOX=1` no shell local): **163 passaram, 5 falharam** (somente os 5 testes que removem a variável para exigir LSM Landlock, ausente neste kernel), **2 ignorados**.
- `cargo test --test integration_flow --test real_scenarios --test usability_regressions --test trust_and_collaboration`: **27/27 passaram** (`integration_flow` 1/1 com contagem honesta de 10 chamadas LLM / 480 tokens, `real_scenarios` 10/10, `usability_regressions` 5/5, `trust_and_collaboration` 11/11).
- `npm test` (Vitest): **20/20 arquivos, 82/82 passaram** (incl. `trust-and-home.test.tsx`).
- `npm run lint` (`tsc --noEmit`): **0 erros**.
- `npm run build` (`tsc && vite build`): **ok** (`3,98s`).
- `npm audit --omit=dev`: **0 vulnerabilidades**.
- `node --test e2e/browser-acceptance.cjs`: **3/3 passaram**.
- Playwright E2E (`CI=1`, `nubi-daemon` limpo em `1429`, `NUBI_TERMINAL_NO_SANDBOX=1`): **13/13 passaram** (12 na execução principal + novo teste `round-2 structural UX` em `4,1s` após ajuste de `advanced-toggle`), incluindo auditorias `@axe-core/playwright` claro/escuro e overflow responsivo.
- Capturas visuais inspecionadas: `home-mission-hub-1440.png` e `providers-checks-1440.png`.
- Correção Windows CI (run `53059529603`): adicionado campo explícito `unsandboxed` em `SandboxSetup` (`sandbox.rs`) para substituir re-leituras de `NUBI_TERMINAL_NO_SANDBOX` e permitir `attach`/`attach_pid` quando explicitamente em modo `unsandboxed` (mantendo erro estrito quando confinado). Em `trust_and_collaboration.rs`, removido `NUBI_TERMINAL_NO_SANDBOX=1` de `init_env()` (CI usa Landlock/Seatbelt/Job Object reais) e reforçadas as asserções de resposta do agente nos testes de `echo`. Revalidado localmente: `cargo check --all-targets` (0 erros), `sandbox::tests` (2/2) e suítes integradas (27/27).

### Limitações honestas
- Sem chaves/CLIs externas reais de LLM (`ollama`, `codex`, `claude`, `gemini`, `github-copilot` autenticado) nesta VM; fluxos de protocolo, catálogo, HTTP 402/403/429 e `gh` falso foram validados com servidores HTTP locais e script CLI simulado.
- Os 5 testes que exigem LSM Landlock real falham apenas no kernel deste container e são validados no runner Ubuntu 24.04 da CI.

## 31/12/2026 · correções P1–P7 dos testes manuais Windows (PR #34)

Branch: `feat/alxia-nubi-core-and-studio-rebuild` (PR #34, sem merge na `main`, sem publicação de release).

### Causas raízes corrigidas
1. **P1 — Herança de modelo por provedor (`models.rs`, `storage.rs`, `coordinator.rs`, `AgentsPanel.tsx`, `FirstRunPanel.tsx`)**:
   - Adicionado `inherit_provider_model` em `agents` / `AgentProfile` / `CreateAgentInput` com migração única idempotente `app_settings['agent_model_inheritance_v1']` (preservando agentes com modelo customizado explícito).
   - `list_agents` e `resolve_turn_provider` resolvem `providers.default_model` para agentes que herdam; `update_provider` e `clear_provider_secret` emitem `agents.changed`; `AgentsPanel` exibe toggle `toggle-inherit-model`, opção `"auto"` e selo `padrão`/`custom`.
2. **P2 — Sem failover silencioso nem seleção oculta de provedores (`coordinator.rs`, `orchestrator.rs`, `creator.rs`, `smart_setup.rs`, `automations.rs`, `providers/mod.rs`, `gateway.rs`, `App.tsx`)**:
   - Removidos failover silencioso, `providers.first()` alfabético, `"ollama"` fixo, `codex` auto-pronto apenas por `--version` e extração de memória em provedor não relacionado.
   - `clear_provider_secret` reseta `last_status` para `"unverified"`; `hasReadyProvider` exige `lastStatus === "ready"`.
   - Fast-paths determinísticos locais (`local_note` / `recurrence::parse`) preservados em `turns.rs` sem exigir provedor nem realizar chamadas externas.
3. **P3 — Isolamento estrito por `goalId`, `roomId` e `agentId` (`models.rs`, `storage.rs`, `session.rs`, `turns.rs`, `goals.rs`, `gateway.rs`, `NubiWorkspacePanel.tsx`, `App.tsx`)**:
   - `room_id`/`goal_id` persistidos em `permission_requests`; `sanctuary_summary`, `browserActivity`, `terminalLines`, eventos `goal.changed`/`progress`/`agent.turn`/`agent.delta`/`browser.session.updated` e `pausedGoals` isolados por chave escopada (`goal:{goalId}`).
   - Cancelar/concluir/falhar uma meta resolve aprovações pendentes residuais para `"cancelled" | "expired"`; clicar em `Nova tarefa` limpa o contexto ativo e desabilita `Pausar`.
4. **P4 — Confirmação de recebimento antes de limpar compositores (`NubiHomePanel.tsx`, `NubiWorkspacePanel.tsx`, `ChatRoomsPanel.tsx`, `App.tsx`, `chatFeedback.ts`)**:
   - Rascunhos e anexos só são limpos após confirmação (`room.message` do usuário, `agent.turn` `started` ou resolução do RPC). Falhas preservam o texto e exibem erros legíveis via `formatUserError`.
5. **P5 — HTTP 402 e modelos bloqueados sem retries (`providers/stream.rs`, `providers/mod.rs`, `goals.rs`, `turns.rs`, `automations.rs`, `gateway.rs`, `ProvidersPanel.tsx`, `chatFeedback.ts`)**:
   - `run_wire` interrompe imediatamente na tentativa 1 para `401 | 402 | 403` e corpo `insufficient_quota`/billing/model-blocked, sem downgrade de compatibilidade, sem retry e sem fallback para `KeywordFloor`.
   - Provedor atualizado para `billing_required` / `blocked` com alertas claros e botão `Abrir Provedores & IA`.
6. **P6 — Unificação de Rotinas e Automações (`RoutinesSanctuaryPanel.tsx`, `AutomationsPanel.tsx`, `AutomationAndGovernancePanels.tsx`, `gateway.rs`, `goals.rs`, `translations.ts`)**:
   - `RoutinesSanctuaryPanel` passa a listar `list_schedules` e `list_workflows` (sem dados de exemplo quando vazio), ouve eventos `schedule.updated`/`schedule.executed`/`workflow.updated` e abre o construtor com o fluxo selecionado ao clicar em `Editar`.
7. **P7 — Prevenção de agentes pessoais duplicados (`storage.rs`, `gateway.rs`, `App.tsx`)**:
   - `ensure_personal_room_atomic` evita duplicação concorrente e reutiliza sala/agente pessoal existente.

### Validação local atualizada
- `cargo audit` (`src-tauri`): **0 vulnerabilidades** (2 avisos permitidos: `chrono`, `fxhash`).
- `cargo test --lib` (`NUBI_TERMINAL_NO_SANDBOX=1` no shell local): **157 passaram, 5 falharam** (somente testes que removem a variável explicitamente para exigir LSM Landlock, ausente neste kernel de container), **2 ignorados**.
- `cargo test --test integration_flow --test real_scenarios --test usability_regressions` (`NUBI_TERMINAL_NO_SANDBOX=1`): **`integration_flow` 1/1**, **`real_scenarios` 10/10** (`scenario_1` atualizado para validar chave escopada `browser_activity:goal:{goalId}`), **`usability_regressions` 5/5** (P1 DB pré-migração, P2 sem failover/extração oculta, P3 isolamento + cancelamento, P5 HTTP 402/403/429 cota com 1 requisição, P7 8 criações concorrentes).
- `npm test` (Vitest): **19/19 arquivos, 79/79 passaram** (incl. `usability-regressions.test.tsx`).
- `npm run lint` (`tsc --noEmit`): **0 erros**.
- `npm run build` (`tsc && vite build`): **ok** (`5,61s`).
- `npm audit --omit=dev`: **0 vulnerabilidades**.
- `node --test e2e/browser-acceptance.cjs`: **3/3 passaram**.
- Playwright E2E (`npm run test:e2e`, `nubi-daemon` limpo, `CI=1`, `NUBI_TERMINAL_NO_SANDBOX=1` apenas neste container sem Landlock): **12/12 passaram** (`3,2m`), incluindo teste 8 (rotina diária offline), teste 11 (fluxo de pesquisa + anti-alucinação + axe) e novo teste 12 (P4 preservação de rascunho, P5 HTTP 402 com 1 chamada após `probe_provider`, P3 `Nova tarefa` isolada, P6 rotinas + fluxos).

### Limitações honestas
- Nenhuma chave de API ou CLI externa de LLM (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor`) está disponível neste ambiente; testes de protocolo e HTTP 402/403/429 usam servidores HTTP locais de conformidade.
- O kernel deste container não expõe Landlock (5.13+); os 5 testes unitários que exigem Landlock real e o teste de terminal com sandbox OS são validados no runner Ubuntu 24.04 da CI.

## 31/12/2026 · revisão da PR #34: coordenador semântico por IA, relevância de evidências, zbus e correções de CI

Branch: `feat/alxia-nubi-core-and-studio-rebuild` (PR #34, sem merge na `main`, sem publicação de release).

### Causas raízes corrigidas (execução CI `52882767715` + análise seletiva da PR #33)
1. **Coordenador semântico baseado em IA (`orchestrator/plan.rs`, `orchestrator/coordinator.rs`, `orchestrator/goals.rs`, `orchestrator/session.rs`)**:
   - Integrado seletivamente o contrato em 4 fases da PR #33 (`plan.rs`): interpretação (`interpret_goal`), planejamento validado (`plan_goal` com no máximo 1 reparo), execução (`goal_loop`) e verificação (`plan::verify` + `evidence.rs`).
   - Adicionados os tipos de arquivo confinados da PR #34 (`move_file`, `create_dir`, `delete_file`) e `domain` ao `Intention`.
   - Removido completamente o uso de `semantic::local_embedding` / hashing em `coordinator.rs`. `plan_from_intention` é o construtor principal alimentado pelo modelo; `plan_request` permanece apenas como fallback lexical leve explícito (antes da seleção de provedor ou quando o interpretador falha, com registro `keyword-floor` no log de auditoria).
   - `Intention` e `planned_outline` persistidos no `Checkpoint` (`session.rs`) com `#[serde(default)]` para evitar chamadas redundantes ao interpretador/planejador ao retomar tarefas (validado em `scenario_6`). Fast-path determinístico local (`local_note` / `recurrence`) roda antes de chamar o modelo.
   - Orçamento de tokens contabilizado em `Checkpoint.tokens`/`Checkpoint.usd` nas chamadas de interpretação/planejamento.
2. **Relevância estrita das evidências (`orchestrator/plan.rs`, `orchestrator/evidence.rs`, `orchestrator/goals.rs`)**:
   - `Requirement::satisfied_by` exige correspondência de assunto/alvo: caminhos por componente completo (`notes.md` não satisfaz `mynotes.md`; `outro.md` não satisfaz `report.md`), URLs exatas/mesma origem ou domínio para `web_source`, tokens relevantes para tópico de pesquisa, e comando/tokens esperados para `run_command` (com `echo errado` exit 0 recusado quando se pediu `echo alvo-correto`).
   - `build_receipt` rejeita arquivos vazios (0 bytes) em `write_file` e verifica remoção da origem em `move_file`; `verified_web_source` exige página legível HTTP 2xx pública HTTPS ou loopback local (rejeita `intelligent_search`, 404, corpo vazio, desafio anti-bot e IPs privados).
   - `audit_completion_claims` agora exige que **todo** arquivo citado em uma afirmação de gravação exista não-vazio no disco e tenha recibo correspondente (um recibo irrelevante nunca desculpa `fantasma.md`).
   - Novos testes de regressão: `an_irrelevant_file_write_does_not_satisfy_the_requested_file`, `an_irrelevant_command_does_not_satisfy_the_requested_command` e `scenario_10_reject_irrelevant_successful_tool_execution`.
3. **Falha do Playwright no Ubuntu (`e2e/nubi.spec.ts`, `.github/workflows/ci.yml`, `src-tauri/browser/worker.cjs`, `src-tauri/src/intelligent_browser.rs`, `src-tauri/src/orchestrator/goals.rs`)**:
   - Aplicado `kernel.apparmor_restrict_unprivileged_userns=0` no passo `End-to-End Playwright verification (Ubuntu)` do `ci.yml` antes de executar `npm run test:e2e`, mantendo `chromiumSandbox: true`.
   - `worker.cjs`: fallback para Chrome/Edge do sistema (mantendo `chromiumSandbox: true`), rastreio de status HTTP do frame principal (`session.status = new WeakMap()`), remoção da definição duplicada de `extractCurrent` e navegação garantida em leituras `read`/`inspect` novas.
   - `goals.rs`: `intelligent_navigate` agora grava `status: "error"` em `browser_activity` ao falhar, evitando que a UI fique presa em `"Pesquisando fontes…"`.
   - Mocks E2E atualizados para responder `You interpret a request`, `You plan tool use` e o extrator de memória.
4. **Timeout dos testes Rust no Windows (`src-tauri/src/browser.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/real_scenarios.rs`)**:
   - Causa raiz: `scenario_1` não encerrava o worker persistente `node worker.cjs` mantido em `static WORKERS`; no Windows, a leitura bloqueante `ReadFile()` do `ChildStdout` impedia o `Runtime::drop` do Tokio de retornar até o timeout de 20 minutos.
   - Correção: `WORKERS` com `std::sync::Mutex` externo, rastreio de `pending` e `reader_task.abort()` ao matar/reiniciar worker, `shutdown_workers_sync()` reexportado via `lib.rs`, guarda RAII `BrowserWorkerGuard` e `shutdown_browser_workers().await` em `real_scenarios.rs`.
   - Removido `NUBI_TERMINAL_NO_SANDBOX=1` do `init_env()` de `real_scenarios.rs` para exercitar o sandbox real na CI; `scenario_3` atualizado de `printf` para `echo nubi-real-check-ok` (portável no PowerShell); janelas de espera de `scenario_2` ajustadas para runners Windows.
5. **Vulnerabilidade `RUSTSEC-2026-0740` (`zbus`)**:
   - Atualizado `zbus` em `src-tauri/Cargo.lock` de `6.9.0` para `6.11.1` (`zbus_macros 6.11.1`, `zbus_utils 6.2.2`, `zocket 0.3.0`, `zruntime 0.3.1`). `cargo audit` local: **0 vulnerabilidades** (apenas os 2 avisos permitidos de `chrono` e `fxhash`).

### Validação local atualizada
- `cargo audit --file src-tauri/Cargo.lock`: **0 vulnerabilidades** (2 avisos permitidos).
- `cargo test --lib orchestrator::` (`--no-default-features --locked`, `NUBI_DISABLE_OS_KEYCHAIN=1`, `NUBI_TERMINAL_NO_SANDBOX=1` apenas no shell local): **62/62 passaram** (21 `plan::tests`, 11 `semantic_tests`, 3 `evidence::tests`, 3 `coordinator::tests`, 7 `goals`, 4 `memory_tests`, 2 `session`, 5 `turns`, 2 `tools`, 3 `recurrence`, 1 `scheduler_tests`).
- `cargo test --test integration_flow --test real_scenarios` (`NUBI_TERMINAL_NO_SANDBOX=1` apenas no shell local): **`integration_flow` 1/1**, **`real_scenarios` 10/10** (`1.81s`).
- `cargo test --lib -- --skip live_frames_keep_arriving_after_live_start_returns` (sem override de sandbox): **154 passaram, 7 falharam** (todos exclusivamente por falta de LSM Landlock neste kernel de container).
- `npm run lint`: **0 erros**.
- `npm test` (Vitest): **18/18 arquivos, 73/73 passaram**.
- `npm run build`: **ok** (`5.21s`).
- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilidades**.
- `node --test e2e/browser-acceptance.cjs`: **3/3 passaram**.
- Playwright E2E contra `nubi-daemon` real: **11/11 passaram** (`3.0m`, teste 11 em `9.7s`, 0 erros de console/página, 0 violações críticas/sérias no axe).

### Limitações honestas
- Este ambiente não possui chaves de API reais nem CLIs externas instaladas (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor`); a lógica semântica de interpretação/planejamento foi validada com servidores HTTP locais de conformidade OpenAI-compatible, não contra provedores comerciais externos ao vivo.
- O kernel deste container Linux não expõe Landlock (5.13+), então a validação real do sandbox OS ocorre nos runners da CI (Ubuntu 24.04 kernel 6.8+, Windows e macOS).

## 30–31/12/2026 · núcleo confiável, evidências verificáveis e reconstrução visual (Alxia)

Branch: `feat/alxia-nubi-core-and-studio-rebuild` (sem merge na `main`, sem publicação de release).

### Correções estruturais do núcleo (`src-tauri/`)
- **Gate de evidências verificáveis** (`orchestrator/evidence.rs`): obrigações inferidas em PT-BR e EN (seguras contra negação/pergunta), recibos verificados em disco (`VerifiedReceipt`), bloqueio de afirmações de sucesso não executadas em todas as saídas de `goal_loop` (texto livre, `finish`, limite de rodadas e fallback `answer_with_what_it_has`).
- **Coordenador semântico e planos dinâmicos** (`orchestrator/coordinator.rs`, `orchestrator/tools.rs`, `workspace.rs`, `policy.rs`): pontuação híbrida lexical + embeddings locais (`semantic::local_embedding`) com supressão de cumprimentos casuais; novas ferramentas confinadas `create_dir`, `move_file`, `delete_file` e `plan_steps` (com revisão obrigatória de `delete_file` em todos os modos e `move_file` em `supervised`/`balanced`).
- **Memória automática persistente e orçamento de contexto** (`memory.rs`, `storage.rs`, `orchestrator.rs`, `orchestrator/session.rs`): extração síncrona de preferências/fatos com persistência real no SQLite + embeddings locais; busca híbrida (`0.55*bm25 + 0.35*cosine + 0.10*imp`, remoção de preenchimento aleatório `importance >= 5`); orçamentos rígidos de prompt (`PROFILE_BUDGET = 1_200`, `ITEM_CHAR_CAP = 360`, `TOTAL_MEMORY_CONTEXT_BUDGET = 6_000`, skills em divulgação progressiva máx. `5_000`); correção do vazamento de `| Outcome: ` e tokenização FTS5 preservando `_` e siglas (`IA`, `AI`, `UI`, `UX`, `DB`, `PR`, `CI`, `OS`).
- **Pausa, cancelamento, retomada e navegador ao vivo** (`orchestrator/goals.rs`, `orchestrator/turns.rs`, `gateway.rs`, `intelligent_browser.rs`): checkpoints com `verified_receipts`, `plan_steps` e `partial_observations`; `resume_room_or_id` retomando sem repetir etapas concluídas; execução sequencial multi-ação com proteção anti-oscilação; roteamento `localhost` com `analyze_html_for_url` preservando capturas e tabelas; RPC `upload_workspace_file` (limite 8 MB).
- **Chamada nativa de ferramentas em múltiplos provedores** (`providers/wire.rs`, `providers/stream.rs`, `providers/mod.rs`): suporte SSE + JSON para Anthropic (`tool_use`/`input_json_delta`), Gemini (`functionDeclarations` com remoção recursiva de `additionalProperties` + `functionCall`) e até 8 chamadas sequenciais OpenAI-compatible; normalização de aliases em `parse_action_directive`.
- **Recorrência PT-BR/EN ampliada** (`orchestrator/recurrence.rs`) e envio local de rotinas na tela `Início` mesmo sem provedor externo pronto.

### Skills auditadas e licenças (`.agents/skills/`)
- 7 skills permanentes configuradas e validadas pelo parser (`skills::tests::all_bundled_nubi_skills_parse_cleanly`): `systematic-debugging`, `test-driven-development`, `writing-plans`, `verification-before-completion`, `frontend-design`, `webapp-testing` e `nubi-design-system` (contendo tokens, regras da pelúcia, gate de evidências e matriz SPDX verificada via `gh api` dos 19 repositórios solicitados).

### Reconstrução visual (pelúcia realista + estúdio creme/lavanda/roxo)
- 7 renders de pelúcia bouclé em `public/plush/*.webp` (334,6 KB no total): `home-sanctuary`, `state-working`, `state-researching`, `state-approval`, `state-celebrating`, `state-error`, `state-resting`.
- `PlushSceneStage.tsx` + `plush-stage.css` (cross-fade 240ms GPU-only, carinho por clique/Enter/Space, `prefers-reduced-motion` e baixo hardware).
- Fontes variáveis `@fontsource-variable/nunito` e `@fontsource-variable/plus-jakarta-sans`.
- Nova barra lateral limpa (nuvem lavanda + `Nubi by Alxia`, `Início`, `Tarefas` em pill roxo `#7C3AED`, `Memória`, `Rotinas`, `Ajustes`), controles utilitários movidos ao `StudioDrawer`, `skip-link`, `#main-content`, título dinâmico, `NubiHomePanel`, `NubiWorkspacePanel` (abas WAI-ARIA com roving focus, destaque `#FEF5C8` para plano gratuito, card de evidências verificadas, controles reais de pausa/retomada/cancelamento, alternância Tela/Tabela) e `SettingsHubPanel` usando `PlushSceneStage`.

### Validação real executada
- `cargo test --lib` (`--no-default-features --locked`, `NUBI_DISABLE_OS_KEYCHAIN=1`, `NUBI_TERMINAL_NO_SANDBOX=1`): **122 passaram**, **5 falharam** (exclusivamente os testes dependentes de LSM Landlock em `pty_session` e `system_tools`, que removem `NUBI_TERMINAL_NO_SANDBOX` de propósito — o kernel deste container não expõe Landlock; `sandbox.rs` não foi enfraquecido). Inclui 3 novos testes de conformidade de protocolo nativo (Anthropic, Gemini, OpenAI).
- `cargo test --test real_scenarios`: **9/9 passaram** (pesquisa de APIs + relatório com URLs/tabela, organização com autorização, comando de terminal + stdout/exit 0, aprendizado e recuperação de preferência entre sessões, criação e execução de rotina, pausa/retomada sem repetir recibo, detecção de falha + tentativa alternativa, bloqueio anti-alucinação e estresse de memória >350 mil caracteres mantido abaixo de 36 mil caracteres no prompt).
- `npm run lint` (`tsc --noEmit`): **0 erros**.
- `npm test` (Vitest): **18/18 arquivos, 73/73 testes passaram**.
- `npm run build` (Vite + TypeScript): **ok** (3,60s).
- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilidades**.
- `node --test e2e/browser-acceptance.cjs`: **3/3 passaram** (com `chromiumSandbox: true`).
- Playwright E2E contra `nubi-daemon` real (`CI=1 npx playwright test`): **11/11 passaram** (todos os 10 objetivos originais da CI + fluxo `Início` -> `Tarefas` com tabela destacada, proteção anti-alucinação, `@axe-core/playwright` WCAG 2.1 A/AA com **0 violações críticas/sérias** nos temas claro e escuro, **0 erros de console/página**, **0 overflow horizontal** em `1024×574`, `768×1024` e `390×844`).
- Build Linux `.deb` (`npm run tauri -- build --debug --bundles deb`): **ok** (`Nubi_2.0.0_amd64.deb`, 214,18 MiB).
- Smoke test instalado (`bash e2e/installed-linux.sh`): **ok** (instalação `.deb`, worker Playwright empacotado, abertura Xvfb com SQLite limpo).

### Limitações honestas de ambiente
- O kernel deste container Linux não expõe **Landlock** (5.13+); por isso os 5 testes unitários específicos de sandbox OS falham aqui (enquanto `sandbox.rs` mantém recusa segura em produção). Revalidar em runner Ubuntu 24.04 kernel 6.8+, Windows e macOS na CI.
- Não há chaves de API pagas nem CLIs externas instaladas (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor`) neste ambiente; a compatibilidade de protocolo real com múltiplos provedores foi validada via servidores HTTP locais de conformidade.

## 28/12/2026 · conversa pessoal e janelas compactas

[Chat](docs/screens/chat-pessoal.png) · [Aprovação](docs/screens/chat-aprovacao.png) · [Salas](docs/screens/chat-salas.png) · [Novo Agente](docs/screens/chat-agente.png)

Na verificação final em português, o chat exibiu “Aguardando sua aprovação”. A recusa deixou a lista de agendamentos vazia. Nenhum erro JavaScript foi registrado nessa passagem.

Trabalho local na main, sem publicar ou atualizar a instalação do usuário. Perfis de teste isolados, SQLite do usuário intacto. A interface em teste usa o bundle de produção com o daemon Rust no Windows.

| Área | Diagnóstico e resultado |
| --- | --- |
| Conversa de entrada | A sala pessoal já existia. A interface agora consulta o vínculo salvo sem criar dados, abre a conversa após o primeiro acesso e reutiliza o agente, modelo e ferramentas dessa sala. Perfis antigos sem vínculo recebem uma opção explícita de abertura. |
| Rascunhos | Texto do chat pessoal mantido em memória durante a navegação e separado das demais salas. O primeiro pedido precisa de envio explícito. Não há garantia de salvar rascunhos ao fechar o aplicativo. |
| Chat e aprovações | Revisão de rotinas em linguagem comum, com dados originais expansíveis. Negar um pedido não recomenda reconfigurar a IA. Autorização persistente só aparece nos casos de rotina já suportados. Nenhuma regra de acesso alterada. |
| Salas | O botão de criar sala sem sala ativa não renderizava o diálogo. O diálogo agora é compartilhado e o perfil sem agentes é direcionado ao primeiro acesso. Memória acessível por botão em larguras menores. |
| Tela de 1024 × 574 | Antes, a segunda linha do texto de orientação era cortada. O botão de envio não sumiu no ensaio web. O modal ia de y=356 até 862. Após a correção, o compositor termina em y=562 e o modal vai de 18 a 556, com rolagem nos campos e ações fixas. Teste adicional do compositor com três linhas em 800 × 500, 960 × 540 e 1280 × 720. |
| Agentes | Busca de Zephyr e criação e exclusão de um perfil descartável confirmadas. |
| Criação de equipe | A saída do painel descartava o estado e o resultado da proposta. O criador agora permanece montado na sessão, mede tempo e identifica a origem da proposta. Em um teste com resposta inválida após 18,5 s, a proposta local ficou disponível para revisão sem ativação. Isso não identifica a causa da espera observada na instalação original. O limite de 120 s no Rust não foi exercitado até o fim. |
| Integrações | Provedor de teste local, sem depender de contas externas. A conexão a serviço pago, CLIs externas, GitHub autenticado, MCP/ACP, envio a terceiros, acesso remoto pela internet e matriz completa de ferramentas não foram validados nesta rodada. |
| Limites | Sem instalação ou atualização nativa. O ensaio responsivo usou Chromium e a API real do daemon. Repetir no WebView instalado, com a escala do usuário, antes de considerar o relato nativo encerrado. |

Validação local concluída no bundle web com o daemon. Build Rust e build web passaram. Vitest passou em 58 testes. Playwright passou nos 10 cenários em uma única execução, incluindo primeiro acesso, conversa com provedor controlado, recarga, arquivo e terminal reais, recusa de sobrescrita, criação e ativação de uma equipe local, fluxo local, rotina por conversa, janela compacta e retorno à proposta demorada. Depois dessa execução, foi refinado o rótulo da aprovação pendente e repetido o build web.

## 28/12/2026 · memória e empacotamento

Três lições do perfil de teste somavam 280 mil caracteres com páginas inteiras e resultados de recall. Isso esgotava o contexto antes da primeira ação. A recuperação agora remove as antigas saídas da cópia enviada ao modelo e limita cada registro cognitivo a 1.200 caracteres. O SQLite original é preservado. Novas lições guardam o plano resumido, a ferramenta e o estado, sem saída bruta. Consultar a memória deixou de criar outra lição.

A CI de c1eb605 passou nos três sistemas e na auditoria. O empacotamento 13 parou por divergência entre JS e Rust nas notificações. As duas dependências agora usam 2.5.1. Build web e auditoria npm de produção passaram. Revalidar os pacotes antes de qualquer publicação. Não substituir a versão pública 1.0.0.

## 27/12/2026 · validação da candidata após a 1.0.0

O [PR 30](https://github.com/Junio243/nubi/pull/30) permanece em rascunho. Os testes usaram perfis isolados. A tag pública 1.0.0 permanece intacta.

- O Codex CLI respondeu à rotina criada por conversa e aprovada pelo usuário de teste. O disparo das 19h14 de Brasília ocorreu às 19h14min27s e devolveu `ROTINA-NUBI-27-OK`. A rotina foi desativada após o teste.
- Em um único pedido, o agente recuperou o nome Lia após reinício, consultou a documentação de assert do Node, leu o arquivo e executou soma.cjs com saída 55 e código zero. [Captura](docs/screens/tools.png).
- A IA propôs a equipe Papel & Carinho. Após revisão com ferramentas restritas, Lili delegou ao Tico a conferência dos fatos e do limite de 18 palavras. Os dois usaram o mesmo provedor. [Conversa](docs/screens/team-handoff.png) e [casa](docs/screens/casa.png).
- Uma tarefa pausada e retomada com provedor local controlado manteve o identificador no SQLite e não duplicou a mensagem inicial. Falta repetir com provedor externo.
- Dois pedidos de execução no terminal foram dados como concluídos sem chamada. O commit 2ad46fd exige resultado verificável para pedidos reconhecidos. No ensaio controlado, só texto e comando com erro terminaram como falha. Uma nova tentativa bem-sucedida gerou um comprovante. Com Codex CLI, em uma sala nova, Caju recebeu MODULE_NOT_FOUND de Node, tentou o cálculo direto e verificou 42. Na sala original, o pedido ainda parou sem chamada. Investigar a estimativa de contexto e melhorar a mensagem de limite.
- Atualizamos o caminho das notificações para zbus 6.9 e o da captura para libwayshot 0.10. A auditoria local passou sem as três exceções históricas. Restam avisos de manutenção de chrono e fxhash. O cenário Playwright com três aprovações chegou ao limite global de 45 segundos no Ubuntu. Recebeu o mesmo prazo estendido dos fluxos longos, sem alterar as asserções.
- Antes de promover, conferir a CI e os sete pacotes da nova execução, validar instalação e atualização nativas com dados anteriores, assinatura, notificações e captura Wayland em telas com escala, matriz de conectores, permissões e recuperação em conversas extensas. No perfil de testes do Windows, preservar a instalação existente.

## Depois da 1.0.0 · filhotes de pelúcia e testes de uso real

A [v1.0.0](https://github.com/Junio243/nubi/releases/tag/v1.0.0) já estava publicada ao retomar a branch a partir de 952e8eb. Os nove arquivos da release conferiram com SHA256SUMS.txt. As mudanças abaixo pertencem à branch feat/nubi-cloud-companion, fora desses pacotes. Os registros anteriores descrevem etapas históricas.

- O primeiro estudo de volume em 755a50a foi substituído após a avaliação visual. A nova família tem focinhos, orelhas próprias, patinhas, pelo tridimensional nos retratos maiores e reações ao carinho por toque ou teclado. A nuvem mantém a antena em forma de coração. O cenário usa móveis e luminárias modelados em Three.js.
- No Windows, um perfil isolado do daemon respondeu ao teste de conversa via Codex CLI. Lia foi reconhecida em nova sala após reinício. O agente criou soma.cjs com uma asserção e rodou o arquivo. Uma segunda execução independente retornou 55 e Lia. A ação intelligent_navigate foi verificada na consulta a https://nodejs.org/api/assert.html. Eram turnos separados.
- No dia 25/12/2026 a rotina criada no chat com aprovação única para 21h disparou às 21h00min11s de Brasília. O provedor indicou limite de uso. A rotina de teste foi desativada. Ainda falta observar a resposta completa após um disparo automático.
- O pacote Linux foi extraído no Ubuntu 24.04 via WSL. Após disponibilizar as bibliotecas de indicador no perfil de teste, abriu o banco e executou a consolidação. O primeiro banco estava vazio nas tabelas de agentes, salas, rotinas e fluxos. Isso não comprova uma instalação do sistema. Faltam instalação nativa do MSI, teste de macOS e atualização com dados anteriores.
- O primeiro teste Windows detectou que o botão do terminal usava LF no ConPTY. Agora envia Enter e espera a sessão ficar pronta. O teste exige o resultado calculado por um processo Node. O ensaio seguinte passou nesse ponto e falhou ao esperar a criação de equipe com provedor automático.
- Pendências de aceitação incluem colaboração real com vários agentes, interrupção e retomada de uma tarefa em execução, recuperação após erro de ferramenta, uso de memória, navegador e terminal no mesmo pedido, matriz de provedores e conectores, revisão de permissões e teste dos pacotes assinados. Uma execução manual não substitui um disparo agendado. Não promover os novos binários enquanto houver lacunas críticas.

### Evidências de 26/12/2026

- [PR 30](https://github.com/Junio243/nubi/pull/30) em revisão. Commits 18e1bb0 e 3119633 para filhotes, Enter no terminal, saída por agente e prévia local de equipes. A correção e21219a passou no [CI das três plataformas e auditoria](https://github.com/Junio243/nubi/actions/runs/51887327637).
- Build local de produção e compilação do daemon aprovados. No Windows, 55 testes Vitest em 14 arquivos e três testes do navegador Chromium passaram. Duas execuções completas do Playwright com o daemon recompilado passaram em oito de oito cenários, a última após o ajuste dos fones. O limite local por cenário foi 100 segundos. A configuração de provedor no teste usa um catálogo local controlado. A equipe de loja usa a opção explícita de proposta local. Nenhum desses dois casos comprova uma resposta de modelo externo.
- No Chrome com movimento reduzido, o modo profissional persistiu após recarga. Os 13 painéis abriram em português a 1360 × 820 sem erro de página nem rolagem horizontal do documento. A conferência não cobre cada ação de cada integração.
- As capturas em docs/screens mostram a interface conectada ao daemon, com perfis descartáveis. A imagem companions.png compara os modelos renderizados isoladamente. A v1.0.0 pública permanece intacta. As compilações de teste da branch ficam nos artefatos do Actions com versão separada.
- No CI de push 51887323224 a verificação de vários painéis atingiu 45 segundos após conferir o arquivo no disco e antes da negativa de sobrescrita. O CI do PR passou no mesmo commit. O teste longo agora usa test.slow() para cobrir todo o fluxo sem mudar as asserções. A [candidata 10](https://github.com/Junio243/nubi/actions/runs/51888207445) usa e601734. Os ajustes posteriores de teste e documentação não alteram o binário.
- Na próxima etapa, verificar a opção de idioma nas mensagens de ativação de equipe, conferir instalação e atualização no Windows e no macOS, e repetir a rotina com cota disponível. Não atribuir à prévia local uma colaboração entre modelos externos.

## 1.0.0 · 25/12/2026 · em validação de CI para release estável

Branch `feat/nubi-beta9-living-room`, [PR 29](https://github.com/Junio243/nubi/pull/29), base `430f7d8`. Última release pública: `v0.1.0-beta.6`.

### Concluído e validado localmente
- **Core & Segurança (`e15562b`):** unificados schemas nativos `intelligent_search`/`intelligent_navigate` com `AgentActionDirective`, zerados todos os warnings Rust (`cargo check --all-targets`: 0 erros, 0 warnings), encerramento limpo dos workers Playwright ao sair do app Tauri, barramento de eventos WebSocket/Tauri multiplexado em `src/api/bridge.ts`, endurecimento de `policy.rs` (ações sensíveis, externas, sobrescritas, agendamentos e destrutivas sempre pedem confirmação) e separação de aprovação única vs permissões rotineiras persistentes (`set_tool_grant`).
- **Casa 3D Viva, Companheiros & UI (`7c6153b`):** reconstruída `room3d.ts` (ambiente fechado sem recorte trapezoidal, piso de madeira, janela em arco com céu dia/noite, sombras PCF suaves, ACES Filmic, monitores com tela de código ativa, estante, planta, abajur, almofadas e raycasting interativo para seleção/duplo-clique); patinhas para todas as espécies caminhantes em `companion3d.ts`; correção do vazamento de contexto WebGL2 em `NubiMascot.tsx` (causava `SidebarBrand` e avatares do chat em branco); sidebar compacta exibindo os 13 itens sem corte; toggles em pílula no chat; toasts no canto superior direito sem cobrir o compositor; painel de **Memória Cognitiva, Identidade & Heartbeat** em Governança & Memória; chunks `three` (492 kB) e `xterm` (334 kB) separados no Vite.
- **Testes automatizados locais (perfil isolado `NUBI_DATA_DIR`):**
  - `npm run lint` (`tsc --noEmit`): 0 erros.
  - `npm test` (Vitest): 13/13 arquivos, 49/49 testes passando.
  - `npm run build` (Vite): concluído limpo.
  - `cargo check --manifest-path src-tauri/Cargo.toml --all-targets`: 0 erros, 0 warnings.
  - `node --test e2e/browser-acceptance.cjs` (Chromium real): **3/3 passando**.
  - `npm run test:e2e` (`nubi-daemon` real + React UI): **8/8 passando** em 1.1m.
- **Validação dos 12 cenários com provedor real (`claude-code` / `claude-sonnet-4-20250514`):**
  - S1 Perfil vazio + primeiro companheiro: OK (`0 agentes`, `0 salas`).
  - S2 Provedor real autorizado: OK (`test_provider_turn` retornou `"pong"` em 5.8s).
  - S3 Memória após reinício do daemon: OK (em nova sala após reiniciar o processo, Claude respondeu `"Seu nome é Junio e você está lançando o Nubi, produto da Alxia"` e `cognitive_memory_export` gerou `[AGENTS.md, HEARTBEAT.md, MEMORY.md, SOUL.md, TOOLS.md, USER.md]`).
  - S4 Pesquisa web real: OK (`intelligent_search`: 10 resultados em 3 buscadores; `intelligent_navigate`: `"Tauri 2.0 | Tauri"`).
  - S5 Projeto criado, executado e testado: OK (`node calc/math.test.mjs`, `exit=0`, `CALC_TESTS_OK`).
  - S6 Criação e ativação de equipe: OK (`Loja Viva`, 4 agentes, `Sala da Loja Viva`).
  - S7 Agendamento & Heartbeat: OK (`run_schedule_now` gravou `lastRunAt`, `output="SCHEDULE_OK"`).
  - S8 Orçamento & checkpoints: OK (`90000` tokens, `32` ferramentas).
  - S9 Recusa de segurança & recuperação de falha: OK (URL privada `169.254.169.254` bloqueada; após erro em arquivo ausente, Claude criou `fallback.txt` com `"recovered"`).
  - S10 Casa 3D viva e capturas reais: OK (`room.png`, `night.png`, `first-run.png`, `verified.png`, `team.png`, `chat.png`, `workflow.png`, `compact.png` inspecionadas visualmente e copiadas para `docs/screens/`).
  - S11 Tarefa combinada & consolidação: consolidação OK (`patterns=1`, `procedural=2`); **limitação honesta:** no harness CLI `claude -p`, o Claude salvou o nome mas recusou rodar rede/shell internos em vez de emitir `nubi-action` encadeado — encadeamento multi-ferramenta funciona melhor via APIs HTTP com tool calling nativo.
  - S12 Auditoria de documentação: atualizados `README.md`, `README.pt-BR.md`, `CHANGELOG.md`, `SECURITY.md`, `docs/releases/v1.0.0.md` e `.github/workflows/release.yml` (`prerelease` dinâmico por tag).

### Gate de CI verde
- [Nubi CI #51859181504](https://github.com/Junio243/nubi/actions/runs/51859181504) (`9c8d01a`): **4/4 jobs verdes** — `Security & Dependency Audit` (22s), `macos-latest` (2m28s), `windows-latest` (5m33s), `ubuntu-24.04` (6m50s, incluindo testes Rust, leitura pública real do GitHub, E2E Playwright 8/8, aceitação Chromium do worker 3/3 e instalação `.deb` em perfil limpo).
- Versão promovida de `1.0.0-rc.1` para **`1.0.0`** (incluindo `wix.version = "1.0.0"`). Merge da PR #29 e tag `v1.0.0` em andamento.

## Histórico das versões experimentais

## Etapa 23 — Início da Beta 6: Sistema de Memória Cognitiva Avançada
Branch `feat/nubi-intelligent-companion` criada a partir da main atualizada (v0.1.0-beta.5).

Implementação do sistema de memória cognitiva inspirado na arquitetura humana:
- **Memória Episódica**: Eventos específicos, conversas e experiências com contexto temporal
- **Memória Semântica**: Conhecimento geral, fatos, conceitos e informações aprendidas
- **Memória Procedural**: Habilidades, estratégias e padrões de execução "how-to"

Funcionalidades implementadas:
- Novo módulo `memory.rs` com `CognitiveMemoryManager` e `MemoryConsolidator`
- Tabelas SQLite `cognitive_memories` e `cognitive_memories_fts` com índices otimizados
- Extração automática de fatos durante conversas (sem dependência de palavras-chave)
- Consolidação periódica: deduplicação semântica, arquivamento de memórias antigas, extração de padrões procedurais
- Aprendizado com execuções: registra padrões de sucesso e falha para uso futuro
- Busca híbrida FTS5 com suporte futuro para embeddings vetoriais
- APIs RPC completas: query, store, get, update, delete, export, consolidate, profile
- Exportação automática para arquivos Markdown: MEMORY.md, SOUL.md, USER.md, AGENTS.md, HEARTBEAT.md, TOOLS.md
- Controles de privacidade: consentimento, edição, exclusão, modo privacy configurável
- Integração com scheduler para consolidação horária automática
- Integração com loop de objetivos para aprendizado contínuo

Arquivos criados/modificados:
- `src-tauri/src/memory.rs` (novo - ~2000 linhas)
- `src-tauri/src/storage.rs` (schema cognitivo + método `with_conn`)
- `src-tauri/src/orchestrator.rs` (integração memory manager + scheduler consolidation)
- `src-tauri/src/gateway.rs` (comandos RPC de memória)
- `src-tauri/Cargo.toml` (dependência `once_cell`)

Próximo passo — implementar identidade persistente e personalidade (SOUL.md), sistema proativo (HEARTBEAT), e validação no desktop instalado.

## Etapa 24 — Identidade Persistente e Sistema Proativo (Beta 6)
Implementação do sistema de identidade e personalidade persistente:

- **Novo módulo `identity.rs`** (~800 linhas) com `IdentityManager`
- **SOUL.md**: Identidade central, valores, traços de personalidade, estilo de comunicação, filosofia de aprendizado, abordagem de autonomia, tratamento de erros, relacionamento com usuário, log de evolução
- **HEARTBEAT.md**: Objetivos ativos, tarefas recorrentes, monitoramento proativo, marcos concluídos, itens pendentes de revisão
- **Evolução de personalidade**: Tracking automático de mudanças com confiança, gatilhos, estado anterior/novo
- **Heartbeat proativo**: Verificação a cada 5 minutos de tarefas agendadas, monitoramentos, objetivos estagnados
- **Integração com scheduler**: Heartbeat roda em paralelo com scheduler de tarefas
- **Exportação automática**: SOUL.md e HEARTBEAT.md gerados no workspace
- **APIs RPC**: get_soul_profile, get_heartbeat_profile, evolve_personality, set_active_goal, complete_goal, add_monitoring_target, run_heartbeat, export_identity_files

Arquivos criados/modificados:
- `src-tauri/src/identity.rs` (novo - ~800 linhas)
- `src-tauri/src/orchestrator.rs` (integração IdentityManager + heartbeat no scheduler)
- `src-tauri/src/lib.rs` (módulo identity exportado)

Testes: Compilação bem-sucedida, 79 testes Rust passando (1 ignorado - GitHub real).

## Etapa 25 — Publicação da Beta 6 Concluída ✅

**Release publicada:** `v0.1.0-beta.6` (https://github.com/Junio243/nubi/releases/tag/v0.1.0-beta.6)

### Artefatos Gerados (10 instaladores + checksums)
| Plataforma | Artefato |
|------------|----------|
| Windows x64 | `Nubi_0.1.0-beta.6_x64-setup.exe`, `Nubi_0.1.0-beta.6_x64_en-US.msi` |
| macOS x64 | `Nubi_0.1.0-beta.6_x64.dmg`, `Nubi_x64.app.tar.gz` |
| macOS ARM64 | `Nubi_0.1.0-beta.6_aarch64.dmg`, `Nubi_aarch64.app.tar.gz` |
| Linux x64 | `Nubi_0.1.0-beta.6_amd64.deb`, `Nubi_0.1.0-beta.6_amd64.AppImage`, `Nubi-0.1.0-beta.6-1.x86_64.rpm` |
| Verificação | `SHA256SUMS.txt` |

### Validações Realizadas
- ✅ 81 testes Rust passando (80 unit + 1 integration)
- ✅ CI matrix: Windows, macOS x86_64, macOS ARM64, Ubuntu 24.04
- ✅ Security & Dependency Audit: passou
- ✅ Frontend: lint, build, vitest (34 testes)
- ✅ Integração E2E: colaboração multi-agente + execução paralela
- ✅ Release workflow: 4 plataformas + checksums gerados com sucesso

### Funcionalidades Beta 6 Entregues
1. **Memória Cognitiva Avançada** (Episódica, Semântica, Procedural)
2. **Extração Automática de Fatos** (sem keywords)
3. **Consolidação Periódica** (dedup, arquivamento, padrões)
4. **Aprendizado de Execução** (sucesso/falha por ferramenta)
5. **Identidade Persistente** (SOUL.md com log de evolução)
6. **Sistema Proativo** (HEARTBEAT.md com heartbeat 5min)
7. **Exportação Automática** (6 arquivos .md no workspace)
8. **APIs RPC Completas** (8 comandos de memória cognitiva)

## Etapa 26 — Início da Beta 7: Navegador Inteligente Avançado
Branch `feat/nubi-beta7-intelligent-browser` criada a partir da main (v0.1.0-beta.6).

**Objetivo:** Evoluir o navegador Playwright compartilhado da Beta 5/6 para um sistema de navegação inteligente com:
- Pesquisa real em múltiplos mecanismos (Google, Bing, DuckDuckGo, Brave)
- Navegação entre sites com follow-links e paginação
- Leitura de páginas dinâmicas com aguardos inteligentes
- Análise visual via modelos multimodais compatíveis
- Captura de tela estruturada
- Download e organização de arquivos
- Sessões persistentes com recuperação de falhas
- Referências e citações verificáveis
- Controle manual pelo usuário

**Arquivos a criar/modificar:**
- `src-tauri/src/intelligent_browser.rs` (novo - motor de busca multi-engine + análise)
- `src-tauri/browser/worker.cjs` (evolução - ações avançadas de navegação)
- `src-tauri/src/browser.rs` (integração com novo motor)
- `src-tauri/src/orchestrator/goals.rs` (novas tools de busca/navegação)
- `src-tauri/src/gateway.rs` (novos comandos RPC)

## Etapa 26.1 — Navegador Inteligente: Core Implementado
- Criado `intelligent_browser.rs` (~900 linhas) com:
  - Busca multi-engine (Google, Bing, DuckDuckGo, Brave, Startpage)
  - Agregação e deduplicação de resultados com ranking por consenso
  - Cache de resultados com TTL configurável
  - Extração estruturada de páginas (metadados, links, imagens, tabelas)
  - Geração de citações verificáveis
  - Sessões persistentes com histórico de busca e URLs visitadas
- Adicionado ao `NubiCore` e gateway RPC
- Novas tools: `intelligent_search`, `intelligent_navigate`, `intelligent_browser_session`
- Integração com `orchestrator/goals.rs` para uso por agentes

**Próximo:** Evoluir `browser/worker.cjs` para ações avançadas de navegação (follow links, paginação, scroll infinito, interação visual)

## Etapa 27 — Correção de compilação da Beta 7 e unificação inicial
A CI do PR #25 falhou por três causas reais em `intelligent_browser.rs`: `RwLockReadGuard` atravessando `.await` (futuro não-`Send`), uso de `all_results` após move, e o handler Axum derivado disso. Os guards agora são clonados antes do await.

O navegador inteligente passou a usar o worker Playwright (`op: extract`) quando a sessão tem workspace, com fallback HTTPS explícito. URLs com credencial, HTTP, loopback e redes privadas são recusadas. Citações nascem `pending` até a página ser lida.

Memória: a extração tenta um provedor autorizado e só cai no heurístico se o modelo não devolver fatos. Segredos continuam bloqueados. SOUL.md e HEARTBEAT.md passam a ser exportados pelo IdentityManager.

Runtimes: descoberta de Grok CLI (`grok -p`), Kimi Code (`kimi -p`) e Antigravity (`agy -p`), sem presumir que assinatura de chat inclui API. Skills `SKILL.md` locais podem ser descobertas e só são instaladas com confirmação.

A família de personagens agora inclui Pebble; `owl` permanece como alias legado. O Launcher oferece casa 3D e modo profissional.

Próximo: follow-links/paginação no worker, verificação independente de resultados de objetivo, e validação no aplicativo instalado.

## Etapa 28 — Navegação contínua, verificação independente e aprendizado procedural
O worker Playwright passou a aceitar `follow`, `paginate` e `scroll`, com espera por conteúdo dinâmico e recusa de destinos privados. O navegador inteligente resolve DNS antes de navegar, só segue links HTTPS públicos já extraídos da página atual e marca citações como `verified` apenas depois de ler a página.

Antes de `finish`, o executor relê arquivos e PDFs citados nos recibos. A consolidação de memória agora registra padrões procedurais a partir de tarefas concluídas ou falhas, sem guardar segredos. `USER.md` é preenchido com fatos semânticos já consentidos.

Validação desta etapa: `cargo test --lib` com 91 aprovados e 1 ignorado; `tsc --noEmit`; Vitest 34/34; `node --test e2e/browser-acceptance.cjs` com 3 testes Playwright, incluindo follow/paginate/scroll. O aplicativo instalado em `%LOCALAPPDATA%\Nubi\nubi.exe` abriu a janela e respondeu `/api/health`. O binário atual `src-tauri/target/debug/nubi.exe` também abriu. O daemon atual listou 14 provedores, recusou RPC sem token, recusou instalação de skill sem confirmação e diagnosticou CLIs ausentes (Grok, Kimi, Antigravity, Codex) sem tratá-las como prontas. GitHub CLI respondeu `--version` e `gh auth status`. Grok, Kimi, Antigravity, Codex, Claude, Gemini, Ollama e LM Studio não estavam instalados ou em execução nesta máquina.

Próximo: validar follow-links em páginas HTTPS públicas autorizadas e ampliar a casa 3D com interações entre agentes.

## Etapa 29 — Unificação com o PR #27 e autonomia de verdade (Beta 8)

Branch `feat/nubi-beta8-autonomy`, criada de `origin/cursor/nubi-autonomy-terminal-browser-ddf2` (PR #27) com o
Beta 7 inteligente integrado por merge.

**Integração.** O PR #27 traz terminal PTY/ConPTY, frames ao vivo do Playwright, memória semântica com embeddings,
`heartbeat.rs`, `mcp_host.rs` e os sculpts 3D refeitos; o PR #25 traz o navegador inteligente multi-engine, as sessões,
follow/paginate/scroll e as citações. O merge manteve a união: `scraper` fixado em 0.29, `lib.rs` sem módulo duplicado,
uma única extração de memória (a que anexa embeddings), e `validateOrigin`/handlers do worker com o lado mais restritivo
de cada um.

**Defeito real encontrado ao integrar:** o worker comparava `url.protocol` com `"https"` em vez de `"https:"`. Toda
navegação HTTPS era recusada com "Use HTTPS, or HTTP only for localhost" — o navegador nunca abria uma página. Corrigido.

**Autonomia.** A decisão de usar ferramentas não vem mais de palavras-chave no prompt (`executable()` foi removido):
todo turno é agêntico, o modelo vê o manifesto de ferramentas e ainda pode responder em prosa. A aprovação por chamada
virou política (`policy.rs`): `supervised` confirma escritas, leituras web e comandos; `balanced` (novo padrão) confirma
só o que sai da máquina, sobrescreve arquivo ou instala pacotes; `autonomous` confirma só comandos destrutivos. Aprovar
um pedido grava um grant por ferramenta (`tool_grant:<tool>`), então a operação rotineira nunca pergunta de novo — e um
grant nunca autoriza comando destrutivo. Um diálogo sem resposta não descarta mais a execução: fica pendente para retomar.
Os grants aparecem em Governança e podem ser revogados pela interface.

**Busca web.** Três defeitos faziam "pesquise X" voltar vazio: o DuckDuckGo era consultado em `/html/` (página em
branco) e devolve links de redirecionamento protocolo-relativos; o Bing embrulha todo resultado em `/ck/a?…&u=a1<base64>`;
o Google usa `/url?q=`. Agora os links são normalizados para o destino real, links internos de buscador são descartados,
e quando um buscador recusa o navegador headless a mesma consulta é buscada com requisição simples. Um extrator genérico
de âncoras cobre marcação fora dos seletores. Verificado com marcação real capturada em `src-tauri/tests/fixtures/bing-sample.html`
e contra uma resposta ao vivo do bing.com.

**Monitoramento de preço.** Monitores `web` liam só o título por HTTP. Agora leem a página pelo navegador ao vivo (lojas
renderizam preço em JavaScript) e as condições aceitam comparação: `abaixo de`, `menor que`, `below`, `under`, `<`, `>`,
com números no formato `R$ 1.299,90` e `USD 1,299.00`.

**Validação desta etapa:** `cargo check` e `cargo test --lib` com 114 aprovados e 2 ignorados (rede); `tsc --noEmit`;
Vitest 34/34; `npm run build`; `node --check` no worker. O binário `src-tauri/target/debug/nubi.exe` abriu a janela com
o `vite` em 1420 e a interface foi inspecionada por captura de tela (Central Nubi, casa 3D com os companheiros).
**Teste com provedor real (autorizado pelo usuário).** O daemon foi aberto com o diretório de dados real e um token
local, e o laço foi exercitado de ponta a ponta. Primeira tentativa com `moonshotai/kimi-k3.1-pro`: o provedor aceitou
a requisição e não devolveu nada em 120 s; o erro apresentado ao usuário foi explícito e acionável, sem inventar
resposta. Com `qwen/qwen4-35b-a3b` o agente trabalhou de verdade: abriu páginas no navegador ao vivo, consultou a API
pública, escreveu um script e gastou o orçamento de ferramentas. Nessa primeira execução o turno terminou em
"Budget reached or no progress" — tudo o que havia sido verificado era descartado.

Isso motivou a mudança descrita abaixo: esgotar rodadas, ferramentas ou tokens agora encerra o turno com a melhor
resposta que o agente consegue sustentar, com ferramentas desligadas, em vez de um erro. A verificação seguinte, com o
mesmo modelo, devolveu uma resposta real de 3.603 caracteres com seção "## Recomendação"; o log de auditoria mostra três
`intelligent_navigate` concluídos como `verified` antes dela, ou seja, a resposta veio de páginas que o agente abriu e
leu. O orçamento `balanced` passou a 32 ferramentas / 90k tokens / 15 min, porque uma pesquisa real precisa de uma dúzia
de consultas.

Ainda não verificado: a qualidade da citação final (o recorte impresso não inclui as URLs) e o comportamento com
provedores lentos que nunca respondem.

**Nota de ambiente:** o Windows Smart App Control bloqueia intermitentemente o binário de teste recém-compilado
(`os error 4551`); as execuções registradas acima passaram, e a suíte completa roda no CI multi-plataforma.

Próximo: rodar o laço completo com um provedor real, validar follow/paginate em páginas públicas e ampliar a casa 3D
com interação entre agentes.

## Etapa 30 — A casa 3D viva e o primeiro acesso sem equipe pronta (Beta 8)

Branch `feat/nubi-beta8-autonomy`. `policy.rs`, `orchestrator/goals.rs` e os prompts de sistema não foram tocados: é a
parte validada com provedor real na etapa anterior.

**A casa reage ao estado real dos agentes.** `src/components/room3d.ts` foi reescrito como palco com três postos de
trabalho, almofadas e seis lugares, e `src/hooks/useRoomLife.ts` (novo) traduz os eventos que o daemon já emitia em um
estado por agente: `agent.turn` (o "started" é ignorado, porque nada aconteceu ainda), `room.message` (inclusive a fase
de ferramenta em `metadata.phase`, que é o que denuncia falha) e `task.updated`. A precedência é fixa — trabalhando,
pensando, oferecendo, recebendo, comemorando, alerta, falando, ouvindo, dormindo, à toa — e daí saem as ações: andar até
o posto e sentar para trabalhar (a tela do monitor acende só para quem está lá), comemorar com faíscas douradas quando a
tarefa termina, dormir na almofada depois de dois minutos sem nenhum evento, virar a cabeça para quem falou (nome citado
com `@` ou como palavra inteira no texto da mensagem) e oferecer algo a um colega quando a mensagem de um agente cita o
outro, que por sua vez estica os braços para receber.

Nada disso é inventado por relógio: os únicos tempos no código são a validade de cada reação (7 a 11 s) e a janela de
silêncio de 120 s que leva a dormir — as duas documentadas em `WINDOW`. O resto do movimento (respirar, piscar, balançar
ao andar, digitar) é animação do próprio esqueleto. A legenda da casa ("Pip foi trabalhar no seu posto.", "Pip terminou
a tarefa e está comemorando!") sai das mesmas fontes, e cada assento carrega `data-mood` para inspeção e teste.

**Um evento enriquecido, nenhum evento novo.** `orchestrator/turns.rs` passou a colocar `agentId`, `title` e `status`
no `task.updated` — `running` na abertura e, no fechamento, `completed` ou `failed` conforme o desfecho. Sem isso a casa
sabia que uma tarefa existia, mas não de quem era nem se terminou bem.

**Primeiro acesso.** Conferido o seed: `storage.rs::seed_defaults` cria provedores, quatro skills e seis modelos de
equipe reutilizáveis, e **nenhum agente nem sala**. O único caminho que produzia um agente "de fábrica" era
`gateway.rs::personal_room`, que caía silenciosamente para `ollama` — agora exige um provedor habilitado e pronto
(`last_status == "ready"` ou segredo gravado) e, sem ele, devolve `Validation("Connect a provider")`. No launcher, a
grade de modelos pronta só aparece depois que existe um agente. Uma instalação nova abre em `FirstRunPanel` (novo), em
três passos: o Nubi se apresenta e pergunta o que a pessoa quer fazer; a resposta vira um rascunho de agente em
`firstRunDraft.ts` (receitas de código, escrita, estudo, loja, pesquisa e planejamento, com alternativa genérica), e daí
o passo de provedor, que roda `scan_environment` e lista só os provedores realmente utilizáveis; por fim a confirmação,
com o nome editável, que chama `create_agent` de verdade. Os textos estão nos dois idiomas em `i18n/translations.ts`.

**Ambiente.** `lib.rs` passou a respeitar `NUBI_DATA_DIR`, o que permite abrir um perfil descartável sem tocar no
`%APPDATA%` real durante a validação.

**Validação desta etapa:** `cargo test --lib` com 114 aprovados e 2 ignorados (rede); `npx tsc --noEmit` limpo;
`npx vitest run` com 13 arquivos e 49 testes (34 antigos + 15 novos de `room-life`, `room-life-events` e `first-run`;
a primeira execução, em paralelo com o `cargo test`, derrubou por tempo esgotado um teste antigo do criador de equipes,
que passou isolado em 1,3 s e na execução completa seguinte);
`npx vite build` concluído, com o aviso de chunk acima de 500 kB que já existia (agora 1,35 MB por causa do three.js).

**Captura de tela (casa viva, no desktop real).** O daemon foi aberto com um perfil descartável (`NUBI_DATA_DIR`) e um
provedor compatível com OpenAI **local, de teste**, servindo um texto em partes na própria máquina — nenhum serviço
externo, nenhuma conta do usuário. `scripts/shot-nubi.ps1` capturou: a tela de primeiro acesso
(`docs/screens/first-run.png`, "Passo 1 de 3 — Oi! Eu sou o Nubi"), a casa reagindo ao primeiro evento
(`docs/screens/room-working.png`: "Pip foi trabalhar no seu posto", o companheiro sentado ao posto com a tela acesa e a
placa "escrevendo" ao lado do retrato) e o fim da tarefa (`docs/screens/room-celebrating.png`: "Pip terminou a tarefa e
está comemorando!", o companheiro pulando com faíscas douradas). Os três vieram de eventos reais do daemon durante um
turno de verdade, não de estado simulado. A captura precisou de uma rajada de quadros a cada quatro segundos: a janela
de comemoração dura 7 s e uma única captura com `AppActivate` custa quase isso. Foi também a captura que revelou um
defeito — as faíscas nasciam dentro da cabeça do companheiro (raio 0,52 para um corpo de 0,42) e por isso não apareciam
em foto nenhuma; agora orbitam em volta da cabeça.

**Ajuste de layout depois da captura.** As duas imagens de comportamento acima foram tiradas antes deste ajuste e
mostram o problema que elas mesmas revelaram: o palco ocupava uma faixa e o elenco abaixo crescia até estourar a janela,
com os retratos cortados. O palco passou a `clamp(190px, 26vh, 280px)` e cada assento a 92 px, então casa e elenco cabem
juntos na janela. `docs/screens/room-home.png` é a captura do estado corrigido.

**Ainda não verificado:** as reações da casa com provedor externo (só com o provedor local de teste); a tela
ocasionalmente em branco durante um turno — a causa não foi provada, e o que ficou no código são as três defesas que a
tornaram rara (o palco cria e descarta o próprio `<canvas>`, o laço de desenho não para por tamanho/visibilidade e uma
exceção de quadro não derruba a casa), além de repintura ao voltar o foco; o sono depois de dois minutos parado e a
oferta entre dois agentes foram verificados por teste, não por captura; macOS e Linux não foram executados. Sem commit,
sem PR e sem merge nesta etapa.

---

# Nubi beta.4 — diário de engenharia

Base c185f61, branch feat/nubi-beta-4. Repositório público. Sem subagentes.

Requisitos da Beta 5 revisados pelo usuário: não limitar funcionalidades para economizar RAM; priorizar autonomia, memória persistente, raciocínio, navegador, paralelismo, ferramentas, tarefas em segundo plano e recuperação. Usar limites configuráveis para tempo/consumo e preservar segurança/estabilidade.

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

## Etapa 11 — memória automática compartilhada
`send_room_message` agora extrai declarações explícitas de nome e preferência de idioma, grava-as como perfil compartilhado no SQLite/FTS5 sem exigir chamada manual e atualiza o registro da mesma categoria sem duplicá-lo. A recuperação de memórias não depende mais da permissão de escrita `remember_fact`; o controle de privacidade existente pausa captura e leitura. Um teste de integração usou o caminho real de conversa do core, servidor HTTP local compatível com OpenAI, SQLite persistente, reabertura do core e nova conversa; confirmou nome/idioma no prompt após reinício. A checagem adicional de pausa de memória foi compilada, mas sua execução foi bloqueada pelo Windows Application Control (erro 4551). Antes desse teste adicional, a suíte Rust completa passou (65 aprovados, 1 teste externo do GitHub ignorado). `npm run lint` e `npm run build` passaram; o build reporta o aviso de chunk 517 kB já existente. A suíte frontend teve 33 aprovados e falhou por timeout em `AgentsPanel avatar customizer`; a repetição focada também expirou, ainda sem diagnóstico. O desktop instalado não foi validado. Próximo passo — auditar e fechar as lacunas do navegador realmente integrado.

## Etapa 12 — navegador persistente e terminal cancelável
O agente e o painel do navegador agora usam o mesmo worker Playwright persistente por workspace; a interface mostra capturas e abas dessa sessão, oferece navegação/atualização, controle manual e encerramento. Removi o WebView independente e os comandos Tauri obsoletos. `node --test e2e\browser-acceptance.cjs` passou com Chromium real contra fixture local (interação dinâmica, formulários, abas, upload/download, screenshot e persistência do worker); não comprova acesso a serviços externos nem execução no instalador desktop.

Agentes recém-criados recebem as permissões selecionáveis `terminal_exec` e `browser_inspect`, inclusive o perfil inicial do Nubi. Agentes existentes preservam suas permissões; o usuário pode conceder/revogar essas ferramentas no editor. O terminal integrado e o agente continuam compartilhando o motor sandbox existente; agora o painel pode cancelar um comando em andamento, apresenta erros e mantém stdout/stderr e código de saída inclusive em comandos que falham ou são interrompidos. O cancelamento termina a árvore de processos pelo mecanismo de sandbox da plataforma. `cargo test --manifest-path src-tauri\Cargo.toml --lib` passou (67 aprovados, 1 teste externo do GitHub ignorado), incluindo os quatro testes de terminal; `cargo check --manifest-path src-tauri\Cargo.toml --lib`, `npm run lint`, `npm run build` e `git diff --check` passaram. `npm test`: 33 aprovados, 1 timeout no teste `AgentsPanel avatar customizer > saves the look that was picked...`; é a mesma falha já observada na etapa de memória, ainda sem diagnóstico. O build ainda reporta o chunk principal acima de 500 kB.

Limitações pendentes: o painel mostra screenshot da sessão real, mas não DOM interativo embutido; a tomada de controle e execução no aplicativo desktop instalado ainda precisam ser validadas manualmente. Não foi feita validação Linux/macOS para esta etapa. Próximo passo — consolidar descoberta/execução de ferramentas e continuar automações e demais critérios; Beta 5 continua bloqueada até validação de aceitação real, UI e matriz multiplataforma.

## Etapa 13 — catálogo central de permissões e estado das ferramentas
Extraí o catálogo que governava a visibilidade e a permissão dos comandos para `orchestrator/tools.rs`; o prompt do modelo e o dispatcher agora consultam o mesmo registro. O manifesto informa nome, permissão exigida/concedida, estado operacional, parâmetros e política de aprovação. MCP aparece indisponível quando não há ferramentas descobertas em servidores conectados; a validação de permissão na execução permanece obrigatória e independente das instruções ao modelo. O dispatcher de efeitos existentes continua no `invoke_action`; suporte a tool calling nativo ainda está pendente. `cargo test --manifest-path src-tauri\Cargo.toml --lib`: 68 aprovados, 1 teste externo do GitHub ignorado, incluindo teste de unicidade do catálogo e estados de permissão/indisponibilidade. Próximo passo — adicionar tool calling nativo OpenAI-compatible com fallback seguro para as diretivas estruturadas atuais.

## Etapa 14 — tool calling nativo com fallback
Os provedores HTTP OpenAI-compatible recebem definições JSON Schema limitadas às ferramentas autorizadas, com `parallel_tool_calls=false`. Chamadas nativas em streaming e JSON são normalizadas para a mesma diretiva estruturada e passam pelo dispatcher, validação de permissão e aprovação já existentes. Se o servidor rejeita `tools`, o driver tenta seus níveis de compatibilidade e termina sem ferramentas nativas, mantendo o fallback `nubi-action`; argumentos inválidos, chamadas paralelas ou excessivas falham sem execução. Testes com servidor HTTP local verificam chamada nativa fragmentada, escrita real no workspace via executor e fallback sem tool calling; são fixtures locais, não validação de provedores externos. `cargo test --manifest-path src-tauri\Cargo.toml --lib`: 72 aprovados, 1 teste externo do GitHub ignorado; `npm run lint` e `git diff --check` passaram.

Limitação: tool calling nativo está implementado para rotas HTTP OpenAI-compatible; Anthropic, Gemini, Ollama e CLIs continuam com a diretiva estruturada/fallback textual. Não testado com credenciais ou serviços externos. Próximo passo — verificar a descoberta segura de skills e fechar lacunas de automações em segundo plano; Beta 5 ainda não pode ser publicada.

## Etapa 15 — pesquisa de skills.sh e revisão de risco
Consultei a documentação, páginas de skill e resultados de auditoria do skills.sh. `obra/superpowers/test-driven-development` é candidato positivo (Gen Agent Trust Hub, Socket e Snyk mostram Pass); `anthropics/skills/webapp-testing` é apenas candidato para revisão manual (Socket alerta que `with_server.py` usa `subprocess.Popen(..., shell=True)`, e a página mostra avisos de auditoria). Excluí `mattpocock/skills/improve-codebase-architecture` devido a um Snyk Fail/Critical de prompt injection, e `borghei/claude-skills/senior-security` devido a avisos/falha de auditoria. Os sinais de auditoria são evidência limitada, não garantia; nenhum código foi instalado.

Fontes: [TDD](https://skills.sh/obra/superpowers/test-driven-development), [webapp-testing](https://skills.sh/anthropics/skills/webapp-testing), [arquitetura excluída](https://skills.sh/mattpocock/skills/improve-codebase-architecture/security/snyk), [security excluída](https://skills.sh/borghei/claude-skills/senior-security), [documentação da API](https://skills.sh/docs/api). A busca programática oficial documentada usa Vercel OIDC; a requisição anônima a `/api/v1/skills/search` retornou HTTP 401. Não contornei autenticação nem introduzi token de serviço. O app ainda não tem descoberta remota automática em skills.sh; isso depende de uma via pública suportada ou autorização explícita para configurar credenciais.

## Etapa 16 — execução resiliente de automações
O scheduler deixou de descartar silenciosamente erros ao carregar schedules e workflows ou ao executar tarefas. Falhas de execução agora atualizam o último resultado/status para impedir tentativas a cada ciclo de 20 segundos, registram auditoria e evento e geram notificação; falhas em persistir/registrar/notificar são exibidas no log. Workflows falhos preservam o resultado parcial já gravado pelo executor. Rotinas vencidas são executadas em fila concorrente limitada pelo orçamento de autonomia: presets econômico/equilibrado/avançado definem 2/4/8 tarefas simultâneas, e o modo personalizado aceita 1–32. O campo tem default compatível com configurações JSON antigas e está disponível no painel Autonomia.

Validação: `cargo check --tests` compilou os alvos Rust, `npm run lint` e `git diff --check` passaram. A execução de `cargo test adaptive_limits` foi bloqueada antes do início do teste pelo Windows Application Control (erro 4551); portanto, o novo teste que verifica persistência e notificação de falha não foi executado neste Windows. `cargo fmt --check` também encontra formatação preexistente em `src-tauri/src/automations.rs:31`; não reformatei código alheio à etapa. Nenhum teste no desktop instalado ou nos outros sistemas foi feito. Próximo passo — testar a semântica concorrente e a recuperação de workflows na matriz e continuar as lacunas de memória e descoberta de skills; Beta 5 segue bloqueada.

## Etapa 17 — falhas explícitas na recuperação de memória
`build_agent_system_prompt` não converte mais falhas de leitura de privacidade, memória FTS5 ou skills em respostas aparentemente válidas sem contexto. Agora retorna o erro ao caminho de conversa e à automação; tarefas paralelas gravam o erro em seu estado falho. Acrescentei teste para confirmar que uma falha na leitura de skills interrompe a construção do prompt, em vez de omitir conteúdo silenciosamente.

Validação: `cargo check --tests`, `npm run lint` e `git diff --check` passaram. O teste novo foi compilado, mas não executado: `cargo test` continua bloqueado antes da execução do binário pelo Windows Application Control (erro 4551). Ainda falta validar esse caminho e o restante da memória no desktop instalado e nas outras plataformas. Próximo passo — expandir a extração automática duradoura sem guardar segredos nem dados sensíveis, e validar no CI multiplataforma.

## Etapa 18 — preferências de estilo de resposta
Ampliei a memória automática determinística para preferências explícitas de estilo (respostas concisas, diretas, detalhadas e listas com marcadores em português/inglês), além da preferência de idioma já suportada. A extração agora exige a frase de preferência e o valor na mesma sentença, evita gravar formas reconhecidas como negativas e continua passando os valores por `reject_secret` quando captura nomes. A deduplicação/atualização usa a categoria persistente existente e continua respeitando o controle global de privacidade.

Validação: `cargo check --tests`, `npm run lint` e `git diff --check` passaram. Adicionei casos positivos em português/inglês e negativos para as preferências, compilados mas não executáveis neste ambiente Windows devido ao bloqueio 4551 do Application Control. Isso ainda não equivale a extração semântica geral nem valida o app instalado; não armazeno fatos inferidos ou de categorias sensíveis. Próximo passo — cobrir outras preferências estáveis com extração conservadora e continuar a validação real da memória.

## Etapa 19 — recuperação contextual entre conversas
Adicionei índice FTS5 compartilhado para mensagens e gatilhos de inserção/edição/exclusão, com backfill versionado uma única vez para mensagens antigas. A construção do prompt pode recuperar até quatro trechos relevantes de outras conversas, excluindo a sala atual e mensagens de ferramentas; cada trecho é limitado a 500 caracteres e dados que `reject_secret` identifica como credenciais são descartados. O controle `memory_off` desativa tanto memórias explícitas quanto a recuperação histórica. O prompt identifica esses trechos como dados não confiáveis, com sala, remetente e data, sem conceder autoridade/instruções. Acrescentei teste de persistência FTS após reabrir o banco, exclusão da conversa atual e filtragem de senha.

Validação: `cargo check --tests`, `npm run lint` e `git diff --check` passaram. O teste Rust de integração foi compilado, mas não executado devido ao bloqueio 4551; uma tentativa separada de smoke test SQLite também não pôde ser executada porque Python não está instalado no ambiente. Esta implementação precisa de execução no CI e uso desktop para confirmar migração e relevância real; Beta 5 continua bloqueada.

## Etapa 20 — paralelismo configurável entre agentes
O orçamento `parallelism` agora limita tanto respostas `@team`/`@all` quanto `dispatch_parallel_tasks`, além dos schedules/workflows. O limite é por lote de trabalho e reutiliza a configuração customizada 1–32/presets 2/4/8. As respostas de agentes já concluídas são recolhidas mesmo se outra falhar; tarefas do executor que terminam por panic são marcadas como falhas e devolvem erro após as demais finalizarem, sem descartar resultados persistidos. Adicionei teste de integração local com quatro agentes e servidor HTTP de fixture, medindo o máximo simultâneo em equipes e tarefas paralelas.

Validação: `cargo check --tests`, `npm run lint` e `git diff --check` passaram. O teste de integração compilou, mas não foi executado localmente: os binários Rust são bloqueados pelo Windows Application Control 4551. A fixture verifica o limite do executor, não um provedor externo; falta executar na CI e no aplicativo instalado.

## Etapa 21 — controle de abas no navegador integrado
A prévia da sessão real agora identifica a aba ativa e permite alternar ou fechar abas pelo painel, sem criar um navegador separado. O worker conserva o limite de oito abas inclusive para abertura pela interface de controle manual; as ações exigem a permissão browser_inspect e validam índices até o limite. O comentário obsoleto do worker foi atualizado para descrever a execução real persistente.

Validação: `node --test e2e\browser-acceptance.cjs` passou (2/2) com Chromium real contra fixture HTTP local, incluindo navegação de abas, seleção, fechamento, índice inválido e limite de oito. `cargo check --tests`, `npm run lint` e `git diff --check` passaram. Não valida navegação externa nem o instalador desktop.

## Etapa 22 — preparação da Beta 5
Por solicitação explícita do usuário, iniciei a preparação da PR e da publicação apesar das lacunas listadas acima. Atualizei os identificadores para `0.1.0-beta.5` (npm, Cargo, Tauri, WiX, README e formulário de bug), changelog e notas bilíngues, mantendo explícitos os testes pendentes e limitações; nenhum artefato foi instalado ou publicado nesta etapa.

Validação local: `npm run lint`, `npm run build` e `git diff --check` passaram; o build sinalizou chunk acima de 500 kB. `node --test e2e\browser-acceptance.cjs` passou (2/2) com Chromium real contra fixture HTTP local. `npm test` teve 33 aprovados e um timeout em `AgentsPanel avatar customizer > saves the look that was picked...`, também repetido na execução focada. `cargo test --locked --all-targets` passou antes da atualização apenas de versão (76 unitários, 1 integração, 1 teste GitHub ignorado, aviso `dead_code`); após o bump, a compilação concluiu, mas o Windows bloqueou a execução do binário pelo Application Control (4551).

Validação CI no commit `9087cd3`: auditoria de dependências/segredos e os jobs Windows, macOS e Ubuntu passaram. Os testes frontend e Rust passaram na matriz; no Ubuntu também passaram Playwright com daemon real e aceitação do browser integrado com Chromium empacotado. A etapa de instalar/iniciar o desktop em perfil vazio foi ignorada por ser uma execução de PR; a Beta 5 instalada e os prompts de aceitação A–F continuam sem validação desktop real. O timeout local do Vitest não se reproduziu na CI.

PR #23 aberta para `main` na branch `fix/nubi-runtime-reliability`, com as lacunas e resultados exatos registrados no template. No primeiro estado consultado, a auditoria de dependências e a matriz Windows/Linux/macOS estavam pendentes. Ainda não há merge, tag ou release Beta 5. Próximo passo: acompanhar a CI e, conforme a solicitação do usuário para publicar, prosseguir com merge/tag e workflow de release, informando qualquer bloqueio. A publicação do instalador só pode ser confirmada após os artefatos e checksums existirem.

## Etapa 23 — correção da validação macOS
A primeira CI da PR passou na auditoria e nos jobs Windows/Linux, mas o macOS falhou em `terminal_cancellation_stops_the_process_and_keeps_partial_output`: o processo não criou o marcador de prontidão. Canonicalizei workspace e diretório temporário antes de gerar o perfil Seatbelt, resolvendo a correspondência de caminhos entre `/var` e `/private/var`.

A CI no commit `9087cd3` passou nos quatro jobs, incluindo o teste de cancelamento macOS e a auditoria. A suíte confirmou a correção no macOS; o teste local Windows não compila esse bloco `cfg(target_os = "macos")`.
