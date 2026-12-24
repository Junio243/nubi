# Nubi Cloud (opcional)

O Nubi continua **local-first**. O aplicativo desktop e o daemon local seguem funcionando sem nuvem.

Quando você quiser manter o executor ativo com o desktop fechado, hospede o binário `nubi-daemon` em um servidor próprio, VPS ou Docker.

## Requisitos

- Dados persistentes em um volume (`NUBI_DATA_DIR`)
- Token remoto já suportado pelo gateway autenticado
- HTTPS na frente do daemon (Caddy, nginx ou equivalente)
- `remote_allowed_origins` explícito se um navegador for usado
- Bind padrão `127.0.0.1`; só abra a interface se o proxy autenticar o tráfego

## Docker

```bash
docker build -t nubi-daemon .
docker run --rm -p 127.0.0.1:1425:1425 -v nubi-data:/data nubi-daemon
```

O daemon escuta o gateway em `NUBI_PORT` (padrão 1425). Defina `NUBI_REMOTE_TOKEN` apenas se precisar fixar o token; caso contrário ele é gerado e guardado no cofre.

A imagem base inclui o daemon e o gateway autenticado. Navegador Playwright, Node.js e Chromium precisam ser instalados no host se as automações de página forem usadas no servidor.

## Continuidade

Tarefas, checkpoints, agenda e heartbeat já persistem no SQLite. Depois de um reinício, objetivos que estavam `running` voltam para `paused` ou `review` e podem ser retomados. O desktop não precisa permanecer aberto para o daemon continuar o agendador.

## Segurança

- Não publique o gateway sem token
- Não armazene chaves de API na imagem
- Uma assinatura de chatbot **não** concede acesso à API ou CLI do provedor
- Instalações de CLI continuam exigindo confirmação e allowlist
