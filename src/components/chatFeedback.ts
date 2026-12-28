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
