# Nubi beta.4 — diário de engenharia

Base c185f61, branch feat/nubi-beta-4. Repositório público. Sem subagentes.

## Diagnóstico
Li a arquitetura, segurança, executor, gateway e ferramentas. O PR #21 já cobre aprovações por chamada, memória FTS5, tarefas, terminal, MCP e conectores limitados. Há seis rodadas fixas e nenhum checkpoint. O navegador do agente lê HTML estático. O Windows local bloqueou binários não assinados na etapa anterior. Manter Smart App Control e validar os binários no CI.

Próximo passo — integrar orçamento, recuperação e interpretação ao executor existente. Depois validar navegador, conectores e aceitação antes da publicação. As evidências abaixo distinguem servidores de teste de serviços reais.

## Etapa 1
Orçamento adaptativo, custos estimados, compactação, pausa e checkpoints em orchestrator/session.rs, goals.rs, turns.rs, storage.rs, providers/mod.rs e gateway.rs. Entrada pessoal sob demanda em App, LauncherPanel, ChatRoomsPanel e GoalControls. O E2E agora usa frases em português e inglês para gravar e negar uma sobrescrita.
O Windows recusou o build script de cargo check (4551). Validar no GitHub Actions. Próximo passo — navegador Playwright, PDF e testes de recuperação.
