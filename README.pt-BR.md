<p align="center">
  <a href="README.md">English</a> | Português (Brasil)
</p>

<p align="center">
  <img src="public/nubi-icon.svg" width="112" height="112" alt="Mascote nuvem robótica Nubi" />
</p>

<h1 align="center">Nubi</h1>
<p align="center"><strong>Your little team of AI agents.</strong><br/><em>Seu pequeno time de agentes de IA.</em></p>

<p align="center">
  Espaço de trabalho desktop open-source, leve e multiplataforma da <a href="https://alxia.me"><strong>Alxia</strong></a> para conversar, delegar tarefas e automatizar rotinas ao lado de um pequeno time de agentes de IA — construído com <strong>Tauri 2</strong>, <strong>Rust</strong>, <strong>React + TypeScript</strong> e <strong>SQLite</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B76F6.svg" alt="Licença: Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/Status-v1.0.0-8B76F6.svg" alt="Status: v1.0.0" />
  <img src="https://img.shields.io/badge/Tauri-2.x-66B2FF.svg" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-Stable-4BC29F.svg" alt="Rust" />
  <img src="https://img.shields.io/badge/Plataforma-Windows%20%7C%20macOS%20%7C%20Linux-EDE8FF.svg" alt="Plataformas" />
</p>

<p align="center">
  <a href="https://github.com/Junio243/nubi/releases">Baixar instaladores</a> ·
  <a href="https://alxia.me">alxia.me</a> ·
  <a href="mailto:contato@alxia.me">contato@alxia.me</a> ·
  <a href="SECURITY.md">Segurança</a> ·
  <a href="CONTRIBUTING.md">Contribuir</a>
</p>

> **Aviso de lançamento:** A versão publicada é o [Nubi v1.0.0](https://github.com/Junio243/nubi/releases/tag/v1.0.0). Os filhotes de pelúcia abaixo são uma prévia da próxima atualização. **Os instaladores desktop ainda não possuem assinatura digital** — o Windows SmartScreen e o macOS Gatekeeper podem exibir alertas, e os builds de macOS não são notarizados. Sempre verifique os arquivos baixados com o `SHA256SUMS.txt` anexado à release.

---

## Primeiro acesso e autonomia

Uma instalação nova começa completamente vazia — sem agentes fictícios, salas falsas ou automações predefinidas. O **Nubi** se apresenta, pergunta como pode chamar você (opcional) e o que deseja alcançar primeiro, guia a conexão com um provedor de IA e permite revisar seu primeiro companheiro antes de enviar qualquer mensagem.

Na versão em desenvolvimento, **Conversar com Nubi** abre a conversa pessoal após a configuração inicial. Escreva seu pedido, por exemplo *“Todos os dias às 8h, prepare meu relatório”*. Confira a ação e o horário antes de aprovar. A execução depende do aplicativo em funcionamento e de uma conexão de IA disponível. Você também pode negar o pedido.

A aprovação simples vale uma vez. Quando disponível, **Aprovar e permitir rotina** também concede acesso futuro àquela ferramenta dentro da política vigente. Revise e revogue em **Avançado → Governança & Memória**. [Consulte as permissões e limitações](docs/goal-execution.md).

A casa fica na **Central Nubi**. Em **Conversas & Salas** você pode trocar de sala e revisar a memória. Em **Avançado**, o criador de equipes mantém a proposta ao mudar de painel durante a mesma sessão. Se a geração usar uma sugestão local, a tela informa a origem antes da ativação.

### Conheça os filhotes · prévia em desenvolvimento

[Conversa pessoal](docs/screens/chat-pessoal.png) · [Aprovação de uma rotina](docs/screens/chat-aprovacao.png)

Clique no Nubi ou pressione Enter com o retrato em foco. Ele aproxima as patinhas e reage ao carinho. Isso funciona localmente antes de conectar um provedor. As capturas mostram a versão em desenvolvimento. Os moradores da casa foram criados para os testes. Um perfil novo começa vazio.

![Primeiro encontro com o Nubi](docs/screens/first-run-pt.png)

[Carinho no Nubi](docs/screens/greeting.png) · [Veja os modelos 3D](docs/screens/companions.png)

## Casa 3D Viva e Companheiros Colecionáveis

O WebGL 2 renderiza uma casa 3D fechada e aconchegante com piso de madeira, janela em arco com céu dinâmico (nuvens no modo Claro, estrelas e lua no modo Escuro), sombras suaves, mesas com monitores que acendem durante o trabalho, estante, planta, abajur e almofadas — junto de dez espécies colecionáveis articuladas com patinhas e personalidades próprias.

![Nubi comemora uma tarefa concluída ao lado de Lili e Tico](docs/screens/casa.png)

Passe o mouse, clique ou dê duplo clique em um personagem diretamente dentro da casa 3D para selecionar ou abrir o chat. Arraste os retratos abaixo (ou use Alt + Esquerda/Direita) para reorganizar. O **Modo profissional** oferece uma visão minimalista sem o ambiente virtual, e computadores sem WebGL mantêm retratos vetoriais.

[Primeiro acesso](docs/screens/first-run-pt.png) · [Tema escuro](docs/screens/night.png) · [Memória, pesquisa e terminal no mesmo pedido](docs/screens/tools.png)

No teste de uma loja de papelaria, o Nubi propôs a equipe **Papel & Carinho**. A Lili escreveu a descrição de um caderno e pediu ao Tico para conferir os dados e o limite de palavras. [Veja a revisão real no chat](docs/screens/team-handoff.png). Os nomes e o produto são de um perfil de teste. Nada foi publicado na loja.

---

## Criação de Equipes por Linguagem Natural

Descreva um objetivo em português ou inglês — por exemplo, *"Prepare a weekly report for my online store"*. O Nubi propõe um esboço de equipe para revisão com agentes sugeridos, modelo, ferramentas e intervalo opcional. O agendamento é sempre opcional (opt-in). Sem provedor de IA conectado, o Nubi usa o modelo local `smart_template` para gerar a proposta; um provedor conectado é necessário para respostas reais de modelos.

![Revisão de equipe criada por linguagem natural](docs/screens/team.png)

[Abrir a sala da equipe](docs/screens/chat.png) · [Notas de verificação e limitações](docs/BETA.md)

---

## Automações e Workflows No-Code

Construa automações de múltiplas etapas visualmente, com gatilhos manuais, agendados ou por evento, ramificação condicional, retentativas, agente reserva em caso de falha, aprovação de permissões, notificações proativas, histórico de execuções e templates reutilizáveis — ou gere um rascunho de workflow por linguagem natural.

![Construtor visual de automações no-code](docs/screens/workflow.png)

---

## Por que o Nubi?

- **Acolhedor e expressivo:** mascote nuvem robótica animado que reage ao trabalho da equipe e avatares 3D/vetoriais personalizáveis em paleta pastel suave, com temas **Claro** e **Escuro**. Interface bilíngue em `pt-BR` e `en`.
- **Desempenho nativo e leve:** construído em **Tauri 2 + Rust + SQLite (WAL + FTS5)** em vez de Electron. Baixo consumo em repouso e **sem exigir GPU dedicada**.
- **Traga suas próprias contas, assinaturas e modelos locais:** conecta-se via CLIs oficiais, **ACP (Agent Client Protocol)** e APIs REST oficiais — sem assinaturas intermediárias.
- **Segurança e isolamento:** credenciais usam o chaveiro do sistema operacional com fallback criptografado AES-256-GCM (PBKDF2-HMAC-SHA256 com 600.000 iterações em release). Cada agente tem seu workspace confinado. A proteção do terminal varia por plataforma: Landlock no Linux (kernel 5.13+, TCP bloqueado no 6.7+), Seatbelt no macOS e Job Object no Windows (limite de 32 processos / 1 GiB, mantendo as permissões de arquivos e rede da conta Windows). Leia [SECURITY.md](SECURITY.md) antes de conceder ferramentas.

---

## Integrações de IA Suportadas

Uma assinatura de chatbot **não** inclui acesso à API ou à CLI. O Nubi verifica a interface oficial de cada provedor antes de considerá-lo pronto.

| Provedor | Interface oficial | Autenticação suportada |
| :--- | :--- | :--- |
| **OpenAI Codex** | CLI `@openai/codex` (`codex exec`) e OpenAI API | Assinatura ChatGPT (CLI) ou `OPENAI_API_KEY` |
| **Claude Code** | CLI `claude` (`claude -p`) e Anthropic Messages API | Assinatura Claude (CLI) ou `ANTHROPIC_API_KEY` |
| **Google Gemini** | CLI `@google/gemini-cli` (`gemini -p`) e Gemini REST v1beta | Conta Google (CLI) ou `GEMINI_API_KEY` |
| **xAI Grok** | CLI Grok (`grok -p`) e xAI REST API (`https://api.x.ai/v1`) | Login da CLI Grok ou `XAI_API_KEY` |
| **Kimi Code** | CLI Kimi Code (`kimi -p`) e API Moonshot (`https://api.moonshot.ai/v1`) | Login Kimi Code ou chave Moonshot |
| **Google Antigravity** | CLI Antigravity (`agy -p`) | Conta da CLI Antigravity |
| **Hermes Agent** | CLI Nous Research `hermes` e gateway compatível com OpenAI | Perfil Hermes local ou chave de API |
| **OpenCode** | CLI `opencode` (`opencode run`) e daemon HTTP OpenCode | Conta OpenCode CLI ou chave de API |
| **ZCode** | CLI Z.ai `zcode` e GLM REST API | Login ZCode CLI ou chave de API Z.ai |
| **GitHub Copilot** | `gh copilot` / `github-copilot-cli` e GitHub Models API | Conta GitHub (`gh auth`) ou token GitHub |
| **Cursor** | Cursor Agent CLI (`cursor-agent`) | Conta Cursor ou `CURSOR_API_KEY` |
| **Ollama** | API HTTP local do Ollama (`http://127.0.0.1:11434/api/chat`) | Nenhuma |
| **LM Studio** | Servidor local do LM Studio (`http://127.0.0.1:1234/v1`) | Nenhuma |
| **OpenAI-Compatible** | `/v1/chat/completions` padrão (NVIDIA NIM, OpenRouter, DeepSeek, Groq, vLLM, …) | URL base e chave de API customizadas |

---

## Principais Recursos

- **Time de agentes personalizado:** nome, função, personalidade, avatar, provedor, modelo, nível de autonomia e ferramentas permitidas por agente.
- **Conversas ao vivo (1:1 e em equipe):** respostas em streaming; `@NomeDoAgente` direciona a um agente, `@team` chama todos na sala, e qualquer resposta pode ser interrompida preservando o texto já escrito.
- **Tarefas em paralelo:** distribua subtarefas independentes para vários agentes e acompanhe ao vivo.
- **Criador de equipes em linguagem natural e automações no-code:** propostas revisáveis, agendamentos opt-in, etapas condicionais, retentativas e fallback.
- **"Testar conversa":** verificação real de uma linha na tela **Provedores de IA**.
- **Memória cognitiva e identidade (SQLite FTS5 + embeddings semânticos):** memória episódica, semântica e procedural com aprendizado automático entre reinícios, consolidação periódica e exportação de `MEMORY.md`, `USER.md`, `AGENTS.md`, `TOOLS.md`, `SOUL.md` e `HEARTBEAT.md` sem credenciais. Inclui **Heartbeat** proativo e pausa global de privacidade.
- **Protocolos ACP, MCP e WebSocket:** conecte servidores **MCP** (`stdio` ou `http`), agentes via **ACP** e acesse o Nubi remotamente pelo gateway autenticado com barramento de eventos compartilhado.
- **Ferramentas integradas:** gerenciador de arquivos isolado por workspace, terminal interativo **PTY/ConPTY** com sandbox do SO, navegador **Playwright compartilhado ao vivo** (a mesma sessão vista e controlada pelo usuário e pelos agentes, com busca multi-engine, abas, upload/download, capturas e PDF), controle autorizado do computador (desativável), integração com GitHub (issues, PRs e monitor de Actions), catálogo de skills com propostas confirmadas, hooks de plugins, diagnóstico inteligente, uso de tokens, permissões rotineiras revogáveis e log de auditoria append-only.

---

## Início Rápido

### 1. Pré-requisitos

- **Rust** (stable, via [rustup.rs](https://rustup.rs))
- **Node.js** 20+ e `npm`
- Dependências de SO do Tauri 2 ([pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/))

### 2. Executar em modo de desenvolvimento

```bash
npm install
npm run tauri dev
```

### 3. Conectar um provedor de IA

Abra **Provedores de IA**, escolha um adaptador, selecione **Configurar Conta / Chave** e salve uma chave (ou mantenha um runtime local como o Ollama em execução). Depois use **Verificar Conexão** e **Testar conversa**.

### 4. Gerar instaladores de produção

```bash
npm run tauri build
```

Gera instaladores nativos em `src-tauri/target/release/bundle/` (`.msi` / `.exe` no Windows, `.dmg` / `.app` no macOS, `.deb` / `.rpm` / `.AppImage` no Linux).

### 5. Modo daemon headless / acesso remoto

```bash
cargo run --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
```

Para acesso pelo navegador, defina um token aleatório em `NUBI_REMOTE_TOKEN` e a origem exata da UI em `NUBI_ALLOWED_ORIGINS` (ex.: `http://127.0.0.1:1420`). Use HTTPS fora de `127.0.0.1`. Consulte [SECURITY.md](SECURITY.md) antes de expor o gateway remotamente.

---

## Verificação e Testes

```bash
# TypeScript, testes unitários Vitest e bundle de produção
npm run lint
npm test
npm run build

# Testes unitários e de integração Rust (use NUBI_DISABLE_OS_KEYCHAIN=1 em CI headless)
cd src-tauri && cargo test --locked --all-targets

# Testes E2E Playwright contra o daemon real (veja CONTRIBUTING.md)
npm run test:e2e
```

---

## Documentação

- [Arquitetura e Decisões Técnicas](docs/ARCHITECTURE.md)
- [Notas de Verificação da Beta](docs/BETA.md)
- [Guia de Contribuição](CONTRIBUTING.md)
- [Código de Conduta](CODE_OF_CONDUCT.md)
- [Política de Segurança](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Roadmap do Produto](ROADMAP.md)

---

## Sobre a Alxia e Contato

O Nubi é criado e mantido pela **Alxia**.

- **Site oficial:** [https://alxia.me](https://alxia.me)
- **Contato e segurança:** [contato@alxia.me](mailto:contato@alxia.me)
- **Repositório:** [https://github.com/Junio243/nubi](https://github.com/Junio243/nubi)

---

## Licença

O código-fonte e os recursos visuais originais do **Nubi** são licenciados sob a [Licença Apache, Versão 2.0](LICENSE).
