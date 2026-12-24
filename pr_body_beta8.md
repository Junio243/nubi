## O que este PR faz

Une o trabalho do PR #27 (terminal PTY, navegador ao vivo, memória semântica, heartbeat, MCP, sculpts 3D) com o Beta 7
do PR #25 (navegador inteligente multi-engine, sessões, follow/paginate/scroll, citações) e corrige as causas reais de
"Nubi parece um chatbot".

Branch base: `cursor/nubi-autonomy-terminal-browser-ddf2` (PR #27), com `feat/nubi-beta7-intelligent-browser` integrado.

## Correções de causa raiz

**1. O navegador nunca abria uma página.** O worker comparava `url.protocol` com `"https"` em vez de `"https:"`. Toda
navegação HTTPS era recusada com "Use HTTPS, or HTTP only for localhost".

**2. "Pesquise X" voltava vazio.** Três defeitos somados:
- DuckDuckGo era consultado em `/html/`, que devolve página em branco (o host correto é `html.duckduckgo.com`), e seus
  resultados são links protocolo-relativos de redirecionamento (`//duckduckgo.com/l/?uddg=…`) que o teste
  `starts_with("http")` descartava;
- Bing embrulha todo resultado orgânico em `/ck/a?…&u=a1<base64>`;
- Google redireciona por `/url?q=`.

Agora todo link é normalizado para o destino real, links internos de buscador são descartados, e quando o buscador recusa
o navegador headless a mesma consulta é buscada por requisição simples. Um extrator genérico de âncoras cobre marcação
fora dos seletores.

**3. Cada ferramenta pedia aprovação.** A decisão de usar ferramentas vinha de palavras-chave no prompt (`executable()`)
e toda chamada relevante abria um diálogo de 120 s que, ao expirar, descartava a execução.

## Autonomia

- `executable()` removido: todo turno é agêntico, o modelo vê o manifesto de ferramentas e ainda pode responder em prosa
  (o streaming filtra o bloco de ação para o JSON não vazar no balão do chat).
- Novo `policy.rs`: `supervised` confirma escritas, leituras web e comandos; `balanced` (novo padrão) confirma só o que
  sai da máquina, sobrescreve arquivo ou instala pacotes; `autonomous` confirma só comandos destrutivos.
- Aprovar grava um grant por ferramenta (`tool_grant:<tool>`): a operação rotineira nunca pergunta de novo. Um grant nunca
  autoriza comando destrutivo (`rm -rf`, `git reset --hard`, `cargo publish`, `reg delete`, …).
- Diálogo sem resposta não descarta mais a execução: fica pendente para retomar.
- Grants visíveis e revogáveis em Governança.
- Blueprint de equipe passa a nascer em `balanced` em vez de `supervised`.

## Memória e proatividade

- Uma única extração de memória, com embeddings (`semantic.rs`), executada depois dos turnos para não competir com o
  paralelismo configurado.
- Monitores de preço leem a página pelo navegador ao vivo (lojas renderizam preço em JavaScript) e comparam números:
  `abaixo de`, `menor que`, `below`, `under`, `<`, `>`, com `R$ 1.299,90` e `USD 1,299.00`.

## Validação

- `cargo test --lib`: **114 aprovados, 0 falhas, 2 ignorados** (rede).
- Teste com marcação real capturada do Bing (`src-tauri/tests/fixtures/bing-sample.html`) e teste ao vivo (ignorado) contra
  `bing.com`.
- `tsc --noEmit`, Vitest 34/34, `npm run build`, `node --check` no worker.
- `src-tauri/target/debug/nubi.exe` compilado e aberto; interface inspecionada por captura de tela.

## Teste com provedor real

Com autorização do usuário, o daemon rodou sobre o diretório de dados real e o laço foi exercitado de ponta a ponta.

- `moonshotai/kimi-k3.1-pro`: o provedor aceitou a requisição e não respondeu em 120 s. Nubi parou e explicou o motivo
  em vez de inventar resposta.
- `qwen/qwen4-35b-a3b`: o agente abriu páginas no navegador ao vivo, consultou a API pública, escreveu um script e
  esgotou o orçamento de ferramentas. O turno terminava em "Budget reached or no progress" e descartava tudo o que havia
  sido verificado.
- Com a correção deste PR, a mesma execução devolveu uma resposta de 3.603 caracteres com seção "## Recomendação"; o log
  de auditoria mostra três `intelligent_navigate` concluídos como `verified` antes dela.

## O que NÃO foi verificado

- A qualidade das URLs citadas no texto final (o recorte inspecionado não incluía os links).
- Comportamento com provedores que nunca respondem (só o caso de 120 s foi observado).
- Smart App Control do Windows bloqueia intermitentemente binários recém-compilados nesta máquina (o daemon recém-
  compilado chegou a ficar inexecutável); a suíte completa roda no CI.
- A casa 3D e os companheiros continuam como estavam no PR #27; nenhuma interação nova entre agentes foi adicionada.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
