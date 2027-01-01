/** Summarise only known payloads. Unknown operations must keep the full target. */
export function actionSummary(tool: string | undefined, raw: string, pt: boolean) {
  if (!raw.startsWith("[")) return raw;
  try {
    const payload: unknown = JSON.parse(raw);
    if (!Array.isArray(payload) || typeof payload[0] !== "string") return raw;
    const [target, content, args] = payload;
    if (payload.length === 2 && typeof content === "string") {
      if (tool === "write_file" || tool === "create_pdf") {
        return [target, content].join("\n\n");
      }
      if (tool === "delegate_task") return [target, content].join("\n");
    }
    if (payload.length !== 3 || !args || typeof args !== "object") return raw;
    if (tool === "manage_schedule" && Object.keys(args).length === 1 && content == null) {
      const label = new Map([
        ["pause", pt ? "Pausar" : "Pause"],
        ["resume", pt ? "Retomar" : "Resume"],
        ["delete", pt ? "Excluir" : "Delete"],
      ]).get(args.op);
      if (label) return label + " · " + target;
    }
    if (tool === "create_schedule" && args.interval_seconds === 86400 &&
        typeof args.local_time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(args.local_time) &&
        typeof content === "string" && Object.keys(args).length === 2) {
      const when = (pt ? "Todos os dias às " : "Every day at ") + args.local_time;
      return [when, target, content !== target ? content : ""].filter(Boolean).join("\n");
    }
  } catch {
    // Some historical targets are free text.
  }
  return raw;
}

export function chatError(raw: string, pt: boolean) {
  if (/^Permission denied:/i.test(raw)) return pt
    ? "A ação não foi autorizada. Você pode alterar o pedido ou deixá-lo como está."
    : "This action wasn’t approved. You can change the request or leave it as is.";
  if (/Stopped before verifying|Generation exceeded budget|Time budget exhausted/i.test(raw)) return pt
    ? "A tarefa parou sem confirmação do resultado. Confira as etapas antes de tentar novamente."
    : "The task stopped without a confirmed result. Check the steps before trying again.";
  if (/^Provider error:/i.test(raw)) return pt
    ? "Não consegui obter uma resposta da IA. Verifique a conexão e o modelo configurado."
    : "Your AI provider didn’t respond successfully. Check the connection and model.";
  return raw;
}

export function isProviderIssue(errorCode?: string | null, raw?: unknown): boolean {
  if (
    errorCode === "billing_required" ||
    errorCode === "model_blocked" ||
    errorCode === "auth_invalid" ||
    errorCode === "model_unavailable" ||
    errorCode === "provider_unavailable"
  ) {
    return true;
  }
  const text = String(raw ?? "").toLowerCase();
  return (
    /\b(402|403|401)\b/.test(text) ||
    /credit|billing|insufficient_quota|blocked|not allowed|no ai connection|is offline|is disabled|needs an api key|needs valid auth|model_not_found|model not found/.test(
      text,
    )
  );
}

/** Human-friendly error message covering HTTP 402 billing, 403 blocked models, auth, and offline states. */
export function formatUserError(
  raw: unknown,
  pt: boolean,
  errorCode?: string | null,
): string {
  const text = String(raw ?? "").replace(/^Error:\s*/i, "").trim();
  const lower = text.toLowerCase();

  if (
    errorCode === "billing_required" ||
    /http\s*402|402 payment required|requires credits|payment or credits|insufficient credits|insufficient_quota|credit balance|add credits|billing required|spend limit|exceeded your current quota/.test(
      lower,
    )
  ) {
    return pt
      ? "Sem créditos ou cobrança pendente no provedor (HTTP 402). O Nubi parou imediatamente sem novas tentativas para evitar gastos. Escolha um modelo gratuito ou disponível, ou adicione créditos em Provedores & IA."
      : "This provider requires credits or billing (HTTP 402). Nubi stopped immediately with no automatic retries. Choose a free or available model, or add credits in AI Providers.";
  }

  if (
    errorCode === "model_blocked" ||
    /http\s*403|blocked for your api key|model is not available|model not allowed|not allowed to use this model|not authorized for model|region not supported|model is blocked|decommissioned|not enabled for your/.test(
      lower,
    )
  ) {
    return pt
      ? "O modelo configurado está bloqueado ou indisponível para sua conta (HTTP 403). O Nubi parou imediatamente sem novas tentativas. Selecione outro modelo permitido em Provedores & IA."
      : "The configured model is blocked or unavailable for your account (HTTP 403). Nubi stopped immediately with no retries. Select another allowed model in AI Providers.";
  }

  if (
    errorCode === "auth_invalid" ||
    /http\s*401|needs an api key|needs valid authentication|invalid api key|unauthorized/.test(lower)
  ) {
    return pt
      ? "Chave de API ausente ou inválida (HTTP 401). Verifique suas credenciais em Provedores & IA."
      : "API key is missing or invalid (HTTP 401). Check your credentials in AI Providers.";
  }

  if (
    errorCode === "model_unavailable" ||
    /http\s*404|model_not_found|model not found|no model is configured/.test(lower)
  ) {
    return pt
      ? "O modelo configurado não foi encontrado no provedor (HTTP 404). Escolha um modelo válido em Provedores & IA."
      : "The configured model was not found on the provider (HTTP 404). Choose a valid model in AI Providers.";
  }

  if (
    errorCode === "provider_unavailable" ||
    /no ai connection is ready|is offline|is disabled|is switched off|was not found on path/.test(
      lower,
    )
  ) {
    return pt
      ? "O provedor de IA configurado não está pronto ou está offline. O Nubi não trocou de provedor silenciosamente — verifique em Provedores & IA."
      : "Your configured AI provider is not ready or is offline. Nubi did not switch providers silently — check AI Providers.";
  }

  if (/secret|credential|api key pattern|redacted/i.test(lower)) {
    return pt
      ? "Por segurança, o Nubi bloqueou um texto que parece conter uma credencial ou chave secreta."
      : "For safety, Nubi blocked text that appears to contain a secret or credential.";
  }

  if (/network|failed to fetch|connection refused|econnrefused|gateway rpc error/i.test(lower)) {
    return pt
      ? "Não foi possível falar com o serviço agora. Confira a conexão e tente novamente."
      : "Could not reach the service right now. Check the connection and try again.";
  }

  return chatError(text, pt);
}
