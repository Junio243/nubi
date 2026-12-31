import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarClock,
  FolderKanban,
  Paperclip,
  Search,
  SendHorizontal,
  X,
} from "lucide-react";
import { nubiRpc } from "../api/bridge";
import { PlushSceneStage } from "./PlushSceneStage";
import { QuickConnectCard } from "./QuickConnectCard";
import { detectIntentWhispers } from "./intentWhisper";
import { formatUserError } from "./chatFeedback";
import type { SanctuaryMood } from "./sanctuary3d";
import type { ProviderConfig } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface AttachedUpload {
  name: string;
  relativePath: string;
  sizeBytes: number;
}

interface NubiHomePanelProps {
  locale: Locale;
  hasReadyProvider: boolean;
  providers: ProviderConfig[];
  agentId?: string | null;
  roomId?: string | null;
  activeTaskLabel?: string | null;
  onOpenActiveTask?: () => void;
  onSubmitGoal: (text: string) => Promise<void> | void;
  onDraftChange?: (text: string) => void;
  onConnected: () => Promise<void>;
  onOpenAdvancedProviders: () => void;
  onTypingChange?: (typing: boolean) => void;
  onNotify?: (text: string, kind?: "info" | "success" | "error") => void;
  initialDraft?: string;
  moodOverride?: SanctuaryMood;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const NubiHomePanel: React.FC<NubiHomePanelProps> = ({
  locale,
  hasReadyProvider,
  providers,
  agentId,
  roomId,
  activeTaskLabel,
  onOpenActiveTask,
  onSubmitGoal,
  onDraftChange,
  onConnected,
  onOpenAdvancedProviders,
  onTypingChange,
  onNotify,
  initialDraft = "",
  moodOverride,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale);
  const [draft, setDraft] = useState(initialDraft);
  useEffect(() => {
    if (initialDraft) setDraft((prev) => prev || initialDraft);
  }, [initialDraft]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [highlightConnect, setHighlightConnect] = useState(false);
  const [attachments, setAttachments] = useState<AttachedUpload[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const whispers = useMemo(() => detectIntentWhispers(draft), [draft]);

  const plushMood = useMemo(() => {
    if (moodOverride) return moodOverride;
    if (!hasReadyProvider) return "resting";
    if (sending) return "working";
    if (draft.trim().length > 3) {
      const domain = whispers[0]?.domain;
      if (domain === "research") return "researching";
      return "working";
    }
    return "home";
  }, [moodOverride, hasReadyProvider, sending, draft, whispers]);

  const handleChange = (val: string) => {
    setDraft(val);
    if (sendError) setSendError("");
    onDraftChange?.(val);
    onTypingChange?.(val.trim().length > 0);
  };

  const handleFilePick = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      onNotify?.(
        pt ? "Arquivo maior que o limite de 8 MB." : "File exceeds the 8 MB upload limit.",
        "error",
      );
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const uploaded = await nubiRpc<{ relativePath: string; sizeBytes: number }>(
        "upload_workspace_file",
        {
          ...(agentId ? { agentId } : {}),
          ...(roomId ? { roomId } : {}),
          fileName: file.name,
          contentBase64,
        },
      );
      setAttachments((prev) => [
        ...prev.filter((a) => a.relativePath !== uploaded.relativePath),
        { name: file.name, relativePath: uploaded.relativePath, sizeBytes: uploaded.sizeBytes },
      ]);
      onNotify?.(
        pt ? `Anexado em ${uploaded.relativePath}` : `Uploaded to ${uploaded.relativePath}`,
        "success",
      );
    } catch (err) {
      onNotify?.(String(err), "error");
    } finally {
      setUploading(false);
    }
  };

  const isLocalRoutineIntent = (raw: string): boolean => {
    const low = raw.toLowerCase();
    return (
      /\b(todos os dias|toda manhã|toda manha|toda noite|every day|every morning|every evening|a cada \d+|every \d+)\b/.test(
        low,
      ) ||
      /\b(pause|pausar|retome|retomar|resume|exclua|excluir|delete|apague|remova)\b.{0,24}\b(automação|automacao|rotina|schedule|routine|automation)\b/.test(
        low,
      )
    );
  };

  const submitPrompt = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || sending) return;
    if (!hasReadyProvider && !isLocalRoutineIntent(clean)) {
      setHighlightConnect(true);
      setSendError(
        pt
          ? "Conecte e verifique um provedor de IA antes de enviar seu pedido."
          : "Connect and verify an AI provider before sending your request.",
      );
      window.setTimeout(() => setHighlightConnect(false), 1800);
      return;
    }
    const attachNote =
      attachments.length > 0
        ? `\n\n${attachments
            .map((a) =>
              pt
                ? `[Arquivo disponível no workspace: ${a.relativePath}]`
                : `[Workspace file uploaded: ${a.relativePath}]`,
            )
            .join("\n")}`
        : "";
    setSending(true);
    setSendError("");
    try {
      await onSubmitGoal(`${clean}${attachNote}`);
      setDraft("");
      onDraftChange?.("");
      setAttachments([]);
      onTypingChange?.(false);
    } catch (err) {
      setSendError(formatUserError(err, pt));
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitPrompt(draft);
    }
  };

  const quickIcons = [
    <Search key="search" size={16} aria-hidden="true" />,
    <FolderKanban key="files" size={16} aria-hidden="true" />,
    <CalendarClock key="routine" size={16} aria-hidden="true" />,
  ];

  return (
    <section className="nubi2-home" data-testid="sanctuary-welcome">
      <div className="nubi2-home-hero">
        <PlushSceneStage
          variant="home"
          mood={plushMood}
          pt={pt}
          caption={tr.nubi2.home.headline}
        />
      </div>

      <div className="nubi2-home-center">
        <h1 className="nubi2-home-headline">{tr.nubi2.home.headline}</h1>

        {activeTaskLabel && onOpenActiveTask && (
          <button
            type="button"
            className="nubi2-resume-pill"
            data-testid="home-resume-task-banner"
            onClick={onOpenActiveTask}
          >
            <span className="nubi2-resume-dot" aria-hidden="true" />
            <span>
              {pt ? `Voltar para tarefa: ${activeTaskLabel}` : `Resume task: ${activeTaskLabel}`}
            </span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}

        {!hasReadyProvider && (
          <div className="nubi2-home-connect-wrap">
            <QuickConnectCard
              pt={pt}
              providers={providers}
              onConnected={onConnected}
              onOpenAdvancedProviders={onOpenAdvancedProviders}
              highlighted={highlightConnect}
            />
          </div>
        )}

        <form
          className="nubi2-composer-shell"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(draft);
          }}
        >
          <input
            ref={fileRef}
            type="file"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFilePick(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="nubi2-attach-btn"
            disabled={uploading}
            aria-label={tr.nubi2.home.attachAria}
            title={tr.nubi2.home.attachAria}
            onClick={() => fileRef.current?.click()}
          >
            <Paperclip size={18} aria-hidden="true" />
          </button>

          <div className="nubi2-composer-field">
            {attachments.length > 0 && (
              <div className="nubi2-file-chip-row">
                {attachments.map((att) => (
                  <span key={att.relativePath} className="nubi2-file-chip">
                    {att.name}
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((item) => item.relativePath !== att.relativePath),
                        )
                      }
                      aria-label={`${tr.actions.cancel} ${att.name}`}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <textarea
              rows={1}
              className="nubi2-composer-input"
              data-testid="chat-composer-input"
              value={draft}
              onChange={(e) => handleChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={tr.nubi2.home.placeholder}
              aria-label={tr.nubi2.home.placeholder}
            />
          </div>

          <button
            type="submit"
            className="nubi2-send-btn"
            data-testid="chat-send-btn"
            disabled={sending || uploading || !draft.trim()}
            aria-label={tr.nubi2.home.sendAria}
            title={tr.nubi2.home.sendAria}
          >
            <SendHorizontal size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </form>

        {sendError && (
          <div
            className="nubi2-inline-error"
            role="alert"
            data-testid="home-send-error"
            style={{
              marginTop: 10,
              padding: "10px 14px",
              borderRadius: "var(--radius-sm)",
              background: "rgba(217, 79, 108, 0.12)",
              border: "1px solid rgba(217, 79, 108, 0.35)",
              color: "var(--accent-rose-text, #a62642)",
              fontSize: "0.84rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span>{sendError}</span>
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={onOpenAdvancedProviders}
            >
              {pt ? "Provedores & IA" : "AI Providers"}
            </button>
          </div>
        )}

        {whispers.length > 0 && (
          <div className="nubi2-whisper-row" role="status" aria-live="polite">
            {whispers.map((w) => (
              <span
                key={w.id}
                className="nubi2-whisper-pill"
                style={{ ["--whisper-accent" as string]: w.accent }}
              >
                <span className="nubi2-whisper-dot" aria-hidden="true" />
                {pt ? w.labelPt : w.labelEn}
              </span>
            ))}
          </div>
        )}

        <nav className="nubi2-quick-actions" aria-label={pt ? "Ações rápidas" : "Quick actions"}>
          {tr.nubi2.home.quickActions.map((act, idx) => (
            <React.Fragment key={act.id}>
              {idx > 0 && <span className="nubi2-quick-divider" aria-hidden="true" />}
              <button
                type="button"
                className="nubi2-quick-action-btn"
                data-testid={`quick-action-${act.id}`}
                onClick={() => void submitPrompt(act.prompt)}
              >
                {quickIcons[idx] ?? null}
                <span>{act.label}</span>
              </button>
            </React.Fragment>
          ))}
        </nav>
      </div>
    </section>
  );
};
