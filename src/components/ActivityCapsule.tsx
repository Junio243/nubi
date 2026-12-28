import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { parseMessageMeta, type RoomMessage } from "../types/nubi";
import { actionSummary } from "./chatFeedback";

interface ActivityCapsuleProps {
  messages: RoomMessage[];
  pt: boolean;
  toolLabels: Record<string, string>;
  pendingApprovals: string[];
  deciding: string[];
  routineAllowTools: Set<string>;
  approveLabel: string;
  denyLabel: string;
  onDecide: (approvalId: string, approved: boolean, alwaysTool?: string) => void;
  onDownloadPdf: (agentId: string | null | undefined, content: string) => void;
}

export const ActivityCapsule: React.FC<ActivityCapsuleProps> = ({
  messages,
  pt,
  toolLabels,
  pendingApprovals,
  deciding,
  routineAllowTools,
  approveLabel,
  denyLabel,
  onDecide,
  onDownloadPdf,
}) => {
  const hasPendingApproval = messages.some((m) => {
    const meta = parseMessageMeta(m.metadataJson);
    return Boolean(meta.approval && pendingApprovals.includes(meta.approval));
  });
  const hasRunning = messages.some((m) => parseMessageMeta(m.metadataJson).phase === "running");
  const hasFailure = messages.some((m) => parseMessageMeta(m.metadataJson).phase === "failed");
  const [expanded, setExpanded] = useState(hasPendingApproval);
  const isOpen = expanded || hasPendingApproval;

  const phaseLabels = pt
    ? { running: "Fazendo", approval: "Precisa de você", verified: "Feito", failed: "Não deu" }
    : { running: "Working", approval: "Needs you", verified: "Done", failed: "Failed" };

  const summaryText = (() => {
    if (hasPendingApproval) {
      return pt ? "Confirmação rápida antes de continuar" : "Quick confirmation before continuing";
    }
    if (hasRunning) {
      return pt
        ? `Cuidando disso (${messages.length} ${messages.length === 1 ? "passo" : "passos"})…`
        : `Working on it (${messages.length} ${messages.length === 1 ? "step" : "steps"})…`;
    }
    if (hasFailure) {
      return pt
        ? `${messages.length} ${messages.length === 1 ? "ação registrada" : "ações registradas"} · atenção necessária`
        : `${messages.length} ${messages.length === 1 ? "step logged" : "steps logged"} · review needed`;
    }
    return pt
      ? `Nubi concluiu ${messages.length} ${messages.length === 1 ? "passo" : "passos"} por você`
      : `Nubi completed ${messages.length} ${messages.length === 1 ? "step" : "steps"} for you`;
  })();

  const statusIcon = hasPendingApproval ? (
    <ShieldAlert size={15} aria-hidden="true" />
  ) : hasRunning ? (
    <Loader2 size={15} className="spin-soft" aria-hidden="true" />
  ) : hasFailure ? (
    <XCircle size={15} aria-hidden="true" />
  ) : (
    <CheckCircle2 size={15} aria-hidden="true" />
  );

  const stateClass = hasPendingApproval
    ? "is-approval"
    : hasRunning
      ? "is-running"
      : hasFailure
        ? "is-failed"
        : "is-done";

  return (
    <div className={`activity-capsule ${stateClass}`} data-testid="activity-capsule">
      <button
        type="button"
        className="activity-capsule-head"
        aria-expanded={isOpen}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="activity-capsule-icon">{statusIcon}</span>
        <span className="activity-capsule-title">{summaryText}</span>
        <span className="activity-capsule-toggle" aria-hidden="true">
          {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>

      {isOpen && (
        <div className="activity-capsule-body">
          {messages.map((message) => {
            const meta = parseMessageMeta(message.metadataJson);
            const phase = meta.phase ?? "verified";
            const summary =
              phase === "approval"
                ? actionSummary(meta.tool, message.content, pt)
                : phase === "failed" && /^Permission denied:/i.test(message.content)
                  ? pt
                    ? "Ação não autorizada."
                    : "Action not authorized."
                  : phase === "verified" && message.content === "OK"
                    ? pt
                      ? "Concluído."
                      : "Completed."
                    : message.content;
            const friendlyTool = meta.tool
              ? toolLabels[meta.tool] || meta.tool.replaceAll("_", " ")
              : pt
                ? "Atividade"
                : "Activity";
            const waiting = Boolean(meta.approval && pendingApprovals.includes(meta.approval));

            return (
              <div className="goal-step capsule-step" key={message.id} data-phase={phase}>
                <small>
                  <Sparkles size={11} aria-hidden="true" />{" "}
                  <strong>{phaseLabels[phase]}</strong> · {friendlyTool}
                </small>
                <div dir="auto" className="capsule-step-detail">
                  {summary}
                </div>
                {phase === "approval" && summary !== message.content && (
                  <details className="capsule-details">
                    <summary>{pt ? "Dados da ação" : "Action details"}</summary>
                    <code>{message.content}</code>
                  </details>
                )}
                {phase === "verified" && meta.tool === "create_pdf" && (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    onClick={() => onDownloadPdf(message.senderId, message.content)}
                  >
                    <Download size={13} aria-hidden="true" />
                    {pt ? "Baixar PDF" : "Download PDF"}
                  </button>
                )}
                {waiting && meta.approval && (
                  <div className="goal-approval-actions capsule-approval">
                    <p>
                      {pt
                        ? "Aprovar permite esta ação uma vez. Negar cancela com segurança."
                        : "Approve allows this action once. Deny safely cancels it."}
                    </p>
                    <div className="capsule-approval-btns">
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        disabled={deciding.includes(meta.approval)}
                        onClick={() => onDecide(meta.approval!, false)}
                      >
                        {denyLabel}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={deciding.includes(meta.approval)}
                        onClick={() => onDecide(meta.approval!, true)}
                      >
                        {approveLabel}
                      </button>
                      {meta.tool && routineAllowTools.has(meta.tool) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-soft"
                          disabled={deciding.includes(meta.approval)}
                          onClick={() => onDecide(meta.approval!, true, meta.tool)}
                        >
                          {pt ? "Permitir sempre" : "Allow always"}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
