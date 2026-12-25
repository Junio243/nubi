## O que este PR faz

Duas partes: a casa 3D passa a reagir ao estado real dos agentes, e a instalação nova deixa de nascer com equipe pronta.

## A casa reage ao que realmente acontece

`room3d.ts` virou um palco com três postos de trabalho, almofadas e seis lugares. `useRoomLife.ts` (novo) traduz os
eventos que o daemon **já emitia** em um estado por agente: `agent.turn`, `room.message` — inclusive a fase de
ferramenta em `metadata.phase`, que é o que denuncia falha — e `task.updated`. Daí saem as ações:

- andar até o posto e sentar para trabalhar (a tela do monitor só acende para quem está lá);
- comemorar com faíscas douradas quando a tarefa termina;
- dormir na almofada depois de dois minutos sem nenhum evento;
- virar a cabeça para quem citou o nome (`@nome` ou palavra inteira no texto);
- oferecer algo ao colega que a mensagem mencionou — o colega estica os braços para receber.

Nada é inventado por relógio. Os únicos tempos no código são a validade de cada reação (7 a 11 s) e a janela de
silêncio de 120 s que leva a dormir; o resto do movimento (respirar, piscar, balançar ao andar, digitar) é animação do
esqueleto. A legenda da casa sai das mesmas fontes, e cada assento carrega `data-mood` para inspeção e teste.

**Um evento enriquecido, nenhum evento novo:** `orchestrator/turns.rs` passou a colocar `agentId`, `title` e `status` no
`task.updated` (`running` na abertura, `completed`/`failed` no fechamento). Sem isso a casa sabia que existia uma
tarefa, mas não de quem era nem se terminou bem.

## Primeiro acesso sem equipe pronta

Conferi o seed: `storage.rs::seed_defaults` cria provedores, quatro skills e modelos de equipe reutilizáveis, e
**nenhum agente nem sala**. O único caminho que produzia agente "de fábrica" era `gateway.rs::personal_room`, que caía
em silêncio para `ollama`; agora exige provedor utilizável e devolve `Validation("Connect a provider")`.

Uma instalação nova abre em `FirstRunPanel`: o Nubi se apresenta e pergunta o que a pessoa quer fazer, a resposta vira
um rascunho de agente (`firstRunDraft.ts`, com receitas de código, escrita, estudo, loja, pesquisa e planejamento), o
passo de provedor roda `scan_environment` e lista só o que é realmente utilizável, e a confirmação chama `create_agent`
de verdade. A grade de modelos pronta só aparece depois do primeiro agente. Textos nos dois idiomas em `translations.ts`.

## Layout

O palco estava limitado a uma faixa e o elenco abaixo crescia até estourar a janela, com os retratos cortados no meio do
corpo. O palco passou a `clamp(190px, 26vh, 280px)` e cada assento a 92 px: casa e elenco cabem juntos na janela.
`docs/screens/room-home.png` é a captura do estado corrigido.

## Validação

- `cargo test --lib`: **114 aprovados, 2 ignorados** (rede).
- `npx tsc --noEmit` limpo; `npx vitest run`: **13 arquivos, 49 testes** (34 antigos + 15 novos de `room-life`,
  `room-life-events` e `first-run`); `npx vite build` ok.
- Desktop real aberto com perfil descartável (`NUBI_DATA_DIR`) contra um provedor compatível com OpenAI **local de
  teste** — nenhum serviço externo, nenhuma conta do usuário — e capturas com `scripts/shot-nubi.ps1` em
  `docs/screens/`: `first-run.png`, `room-working.png`, `room-celebrating.png` e `room-home.png`.
- A captura revelou dois defeitos reais, ambos corrigidos: as faíscas da comemoração nasciam dentro da cabeça do
  companheiro (raio 0,52 para um corpo de 0,42) e o elenco estourava a altura da janela.

## O que NÃO foi verificado

- As reações da casa com provedor externo: só rodaram com o provedor local de teste.
- A tela ocasionalmente em branco durante um turno — a causa não foi provada. Ficaram as três defesas que a tornaram
  rara (canvas próprio por montagem, laço de desenho que não para por tamanho/visibilidade, e um quadro com exceção não
  derruba a casa).
- O sono após dois minutos e a oferta entre dois agentes são cobertos por teste, não por captura.
- macOS e Linux não foram executados nesta etapa.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
