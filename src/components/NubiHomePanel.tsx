import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  FolderKanban,
  MessageCircle,
  Paperclip,
  Pause,
  Play,
  Plus,
  Search,
  SendHorizontal,
  ShieldAlert,
  Square,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { nubiRpc } from "../api/bridge";
import { PlushSceneStage } from "./PlushSceneStage";
import { QuickConnectCard } from "./QuickConnectCard";
import { detectIntentWhispers } from "./intentWhisper";
import { formatUserError, isProviderIssue } from "./chatFeedback";
import type { SanctuaryMood } from "./sanctuary3d";
import type {
  AgentProfile,
  ChatRoom,
  CoordinatorPlanEvent,
  GoalRunSummary,
  PermissionRequest,
  ProviderConfig,
  WorkspaceFileEntry,
  WorkspaceStepEvent,
} from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface AttachedUpload {
  name: string;
  relativePath: string;
  sizeBytes: number;
}

export interface CreateConversationInput {
  title: string;
  kind: "team" | "direct";
  goal: string;
  agentIds: string[];
}

interface NubiHomePanelProps {
  locale: Locale;
  hasReadyProvider: boolean;
  providers: ProviderConfig[];
  agentId?: string | null;
  roomId?: string | null;
  rooms?: ChatRoom[];
  agents?: AgentProfile[];
  personalRoomId?: string | null;
  selectedRoomId?: string | null;
  activeTaskLabel?: string | null;
  activeGoalId?: string | null;
  recentGoals?: GoalRunSummary[];
  activePlan?: CoordinatorPlanEvent | null;
  liveSteps?: WorkspaceStepEvent[];
  turnPhase?: "idle" | "started" | "paused" | "completed" | "failed" | "stopped";
  turnError?: { message: string; errorCode?: string | null } | null;
  pendingApprovals?: PermissionRequest[];
  recentFiles?: WorkspaceFileEntry[];
  onOpenActiveTask?: () => void;
  onSelectHomeRoom?: (roomId: string) => void;
  onCreateConversation?: (input: CreateConversationInput) => Promise<ChatRoom | void>;
  onDeleteConversation?: (roomId: string) => Promise<void>;
  onApprovePermission?: (id: string, approved: boolean, alwaysTool?: string) => Promise<void>;
  onPauseGoal?: (goalId?: string | null) => Promise<void>;
  onResumeGoal?: (goalId?: string | null) => Promise<void>;
  onCancelGoal?: (goalId?: string | null) => Promise<void>;
  onSubmitGoal: (text: string) => Promise<void> | void;
  onDraftChange?: (text: string) => void;
  onConnected: () => Promise<void>;
  onOpenAdvancedProviders: () => void;
  onTypingChange?: (typing: boolean) => void;
  onNotify?: (text: string, kind?: "info" | "success" | "error") => void;
  initialDraft?: string;
  moodOverride?: SanctuaryMood;
}

const ROUTINE_ALLOW_TOOLS = new Set([
  "run_command",
  "read_file",
  "list_files",
  "browser_inspect",
  "intelligent_search",
  "intelligent_navigate",
  "remember_fact",
  "delegate_task",
]);

function formatUsd(usd: number | undefined): string {
  const value = usd ?? 0;
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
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
  rooms = [],
  agents = [],
  personalRoomId = null,
  selectedRoomId = null,
  activeTaskLabel,
  activeGoalId = null,
  recentGoals = [],
  activePlan = null,
  liveSteps = [],
  turnPhase = "idle",
  turnError = null,
  pendingApprovals = [],
  recentFiles = [],
  onOpenActiveTask,
  onSelectHomeRoom,
  onCreateConversation,
  onDeleteConversation,
  onApprovePermission,
  onPauseGoal,
  onResumeGoal,
  onCancelGoal,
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
  const [deciding, setDeciding] = useState<string[]>([]);
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [newRoomTitle, setNewRoomTitle] = useState("");
  const [newRoomKind, setNewRoomKind] = useState<"team" | "direct">("team");
  const [newRoomGoal, setNewRoomGoal] = useState("");
  const [newRoomAgents, setNewRoomAgents] = useState<string[]>([]);
  const [newRoomError, setNewRoomError] = useState("");
  const [creatingRoom, setCreatingRoom] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!confirmDeleteRoomId) return;
    const timer = window.setTimeout(() => setConfirmDeleteRoomId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteRoomId]);

  const effectiveRoomId = selectedRoomId ?? roomId ?? personalRoomId;
  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === effectiveRoomId) ?? null,
    [rooms, effectiveRoomId],
  );

  const activeOrLatestGoal = useMemo(() => {
    if (activeGoalId) {
      const exact = recentGoals.find((g) => g.id === activeGoalId);
      if (exact) return exact;
    }
    return recentGoals[0] ?? null;
  }, [activeGoalId, recentGoals]);

  const involvedAgentsList = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; role: string; status: string }> = [];
    const addAgentId = (aid: string) => {
      if (seen.has(aid)) return;
      const found = agents.find((a) => a.id === aid);
      if (found) {
        seen.add(aid);
        list.push({ id: found.id, name: found.name, role: found.role, status: found.status });
      }
    };
    for (const aid of activeRoom?.agentIds ?? []) addAgentId(aid);
    for (const aid of activeOrLatestGoal?.involvedAgents ?? []) addAgentId(aid);
    if (list.length === 0 && agentId) addAgentId(agentId);
    for (const helper of activePlan?.plan?.helpers ?? []) {
      const key = `helper:${helper.id}`;
      if (seen.has(key) || list.some((x) => x.name === helper.name)) continue;
      seen.add(key);
      list.push({
        id: key,
        name: helper.name,
        role: pt ? helper.rolePt : helper.roleEn,
        status: turnPhase === "started" ? "working" : "idle",
      });
    }
    return list;
  }, [activeRoom, activeOrLatestGoal, agents, agentId, activePlan, pt, turnPhase]);

  const progressSteps = useMemo(() => {
    if (liveSteps.length > 0) {
      return liveSteps.map((s, idx) => ({
        id: `${s.tool}-${idx}`,
        label: s.label || s.tool,
        detail: s.detail,
        status:
          s.phase === "verified"
            ? "done"
            : s.phase === "failed"
              ? "failed"
              : s.phase === "running"
                ? "running"
                : "pending",
      }));
    }
    if (activeOrLatestGoal?.planSteps?.length) {
      return activeOrLatestGoal.planSteps.map((s, idx) => ({
        id: s.id || `plan-${idx}`,
        label: pt ? s.labelPt : s.labelEn,
        detail: s.detail ?? "",
        status: s.status || "pending",
      }));
    }
    if (activePlan?.plan?.steps?.length) {
      return activePlan.plan.steps.map((s, idx) => ({
        id: s.id || `cp-${idx}`,
        label: pt ? s.labelPt : s.labelEn,
        detail: s.detail ?? "",
        status: s.status || "pending",
      }));
    }
    return [];
  }, [liveSteps, activeOrLatestGoal, activePlan, pt]);

  const effectiveErrorMessage = turnError?.message || activeOrLatestGoal?.lastError || "";
  const effectiveErrorCode = turnError?.errorCode ?? null;

  const showMissionHub = Boolean(
    activeOrLatestGoal ||
      liveSteps.length > 0 ||
      pendingApprovals.length > 0 ||
      effectiveErrorMessage ||
      turnPhase !== "idle" ||
      involvedAgentsList.length > 1,
  );

  const whispers = useMemo(() => detectIntentWhispers(draft), [draft]);

  const plushMood = useMemo(() => {
    if (moodOverride) return moodOverride;
    if (pendingApprovals.length > 0) return "approval";
    if (effectiveErrorMessage || activeOrLatestGoal?.status === "failed") return "error";
    if (turnPhase === "started") {
      const domain = activePlan?.plan?.domain;
      if (domain === "research") return "researching";
      return "working";
    }
    if (turnPhase === "completed") return "celebrating";
    if (!hasReadyProvider) return "resting";
    if (sending) return "working";
    if (draft.trim().length > 3) {
      const domain = whispers[0]?.domain;
      if (domain === "research") return "researching";
      return "working";
    }
    return "home";
  }, [
    moodOverride,
    pendingApprovals.length,
    effectiveErrorMessage,
    activeOrLatestGoal?.status,
    turnPhase,
    activePlan?.plan?.domain,
    hasReadyProvider,
    sending,
    draft,
    whispers,
  ]);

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
    setSending(true);
    if (!hasReadyProvider && !isLocalRoutineIntent(clean) &&
        (attachments.length > 0 || await nubiRpc<boolean>("is_local_request", { text: clean }).catch(() => false) !== true)) {
      setSending(false);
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

  const openNewConversation = () => {
    setNewRoomError("");
    setNewRoomTitle("");
    setNewRoomGoal("");
    setNewRoomKind("team");
    setNewRoomAgents(agents.map((a) => a.id));
    setNewRoomOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateConversation || creatingRoom) return;
    const cleanTitle = newRoomTitle.trim();
    if (!cleanTitle) {
      setNewRoomError(
        pt ? "Informe um título para a conversa." : "Enter a title for the conversation.",
      );
      return;
    }
    const cleanAgents = Array.from(new Set(newRoomAgents));
    if (agents.length > 0 && cleanAgents.length === 0) {
      setNewRoomError(
        pt ? "Selecione pelo menos um agente." : "Select at least one agent.",
      );
      return;
    }
    setCreatingRoom(true);
    setNewRoomError("");
    try {
      await onCreateConversation({
        title: cleanTitle,
        kind: newRoomKind,
        goal: newRoomGoal.trim(),
        agentIds: cleanAgents,
      });
      setNewRoomOpen(false);
      setNewRoomTitle("");
      setNewRoomGoal("");
    } catch (err) {
      setNewRoomError(formatUserError(err, pt));
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleApprovalClick = async (id: string, approved: boolean, alwaysTool?: string) => {
    if (!onApprovePermission || deciding.includes(id)) return;
    setDeciding((prev) => [...prev, id]);
    try {
      await onApprovePermission(id, approved, alwaysTool);
    } finally {
      setDeciding((prev) => prev.filter((x) => x !== id));
    }
  };

  const goalStatusLabel = (status: string) => {
    if (status === "running" || status === "started") return pt ? "Em andamento" : "Running";
    if (status === "paused" || status === "review") return pt ? "Pausada" : "Paused";
    if (status === "done" || status === "completed") return pt ? "Concluída" : "Completed";
    if (status === "failed") return pt ? "Falhou" : "Failed";
    if (status === "stopped" || status === "cancelled") return pt ? "Interrompida" : "Stopped";
    return status;
  };

  const quickIcons = [
    <Search key="search" size={16} aria-hidden="true" />,
    <FolderKanban key="files" size={16} aria-hidden="true" />,
    <CalendarClock key="routine" size={16} aria-hidden="true" />,
  ];

  const isRunning = turnPhase === "started" || activeOrLatestGoal?.status === "running";
  const isPaused = turnPhase === "paused" || activeOrLatestGoal?.status === "paused";
  const showConversationsBar = Boolean(onCreateConversation || rooms.length > 1);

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

        {showConversationsBar && (
          <div
            className="nubi2-home-conv-bar"
            data-testid="home-conversations-bar"
            role="region"
            aria-label={pt ? "Conversas" : "Conversations"}
          >
            {rooms.map((r) => {
              const selected = r.id === effectiveRoomId;
              const canDelete = Boolean(
                onDeleteConversation && r.id !== personalRoomId && rooms.length > 1,
              );
              const confirming = confirmDeleteRoomId === r.id;
              return (
                <div key={r.id} className="nubi2-conv-pill-wrap">
                  <button
                    type="button"
                    className={`nubi2-conv-pill ${selected ? "is-active" : ""}`}
                    data-testid={`home-room-pill-${r.id}`}
                    aria-current={selected ? "true" : undefined}
                    onClick={() => onSelectHomeRoom?.(r.id)}
                  >
                    {r.kind === "team" ? (
                      <Users size={13} aria-hidden="true" />
                    ) : (
                      <MessageCircle size={13} aria-hidden="true" />
                    )}
                    <span>{r.title}</span>
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      className={`nubi2-conv-del-btn ${confirming ? "is-confirm" : ""}`}
                      data-testid={`btn-home-delete-room-${r.id}`}
                      aria-label={
                        confirming
                          ? pt
                            ? `Confirmar exclusão de ${r.title}`
                            : `Confirm delete ${r.title}`
                          : pt
                            ? `Excluir conversa ${r.title}`
                            : `Delete conversation ${r.title}`
                      }
                      title={
                        confirming
                          ? pt
                            ? "Clique novamente para excluir"
                            : "Click again to delete"
                          : pt
                            ? "Excluir conversa"
                            : "Delete conversation"
                      }
                      onClick={() => {
                        if (confirming) {
                          setConfirmDeleteRoomId(null);
                          void onDeleteConversation?.(r.id);
                        } else {
                          setConfirmDeleteRoomId(r.id);
                        }
                      }}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
            {onCreateConversation && (
              <button
                type="button"
                className="nubi2-conv-new-btn"
                data-testid="btn-home-new-conversation"
                onClick={openNewConversation}
              >
                <Plus size={13} aria-hidden="true" />
                <span>{pt ? "Nova conversa" : "New conversation"}</span>
              </button>
            )}
          </div>
        )}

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

        {showMissionHub && (
          <section
            className="nubi2-home-mission-hub"
            data-testid="home-mission-hub"
            aria-label={pt ? "Central da tarefa" : "Task hub"}
          >
            {involvedAgentsList.length > 0 && (
              <div className="nubi2-mission-card" data-testid="home-involved-agents">
                <div className="nubi2-mission-head">
                  <strong>{pt ? "Agentes envolvidos" : "Involved agents"}</strong>
                  <span className="badge badge-lavender">{involvedAgentsList.length}</span>
                </div>
                <div className="nubi2-agent-chip-row">
                  {involvedAgentsList.map((ag) => (
                    <span key={ag.id} className="nubi2-agent-chip">
                      <span
                        className={`nubi2-status-dot is-${
                          ag.status === "working" || ag.status === "thinking"
                            ? "working"
                            : ag.status === "waiting_approval"
                              ? "approval"
                              : "idle"
                        }`}
                        aria-hidden="true"
                      />
                      <strong>{ag.name}</strong>
                      {ag.role ? <span className="nubi2-agent-role">· {ag.role}</span> : null}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {effectiveErrorMessage && (
              <div
                className="nubi2-mission-card is-error"
                role="alert"
                data-testid="home-mission-error"
              >
                <div className="nubi2-mission-head">
                  <span className="nubi2-mission-err-title">
                    <AlertCircle size={15} aria-hidden="true" />
                    <strong>{pt ? "Precisa de atenção" : "Needs attention"}</strong>
                  </span>
                  {isProviderIssue(effectiveErrorCode, effectiveErrorMessage) && (
                    <button
                      type="button"
                      className="btn btn-sm btn-soft"
                      onClick={onOpenAdvancedProviders}
                    >
                      {pt ? "Provedores & IA" : "AI Providers"}
                    </button>
                  )}
                </div>
                <p className="nubi2-mission-copy">
                  {formatUserError(effectiveErrorMessage, pt, effectiveErrorCode)}
                </p>
              </div>
            )}

            {pendingApprovals.length > 0 && (
              <div
                className="nubi2-mission-card is-approval"
                data-testid="home-approvals"
                role="region"
                aria-label={pt ? "Aprovações pendentes" : "Pending approvals"}
              >
                <div className="nubi2-mission-head">
                  <span className="nubi2-mission-err-title">
                    <ShieldAlert size={15} aria-hidden="true" />
                    <strong>
                      {pt
                        ? `Autorização necessária (${pendingApprovals.length})`
                        : `Approval required (${pendingApprovals.length})`}
                    </strong>
                  </span>
                </div>
                <div className="nubi2-home-approval-list">
                  {pendingApprovals.map((perm) => {
                    const toolName = perm.scope.startsWith("goal.")
                      ? perm.scope.slice("goal.".length)
                      : perm.scope;
                    const busy = deciding.includes(perm.id);
                    return (
                      <div key={perm.id} className="nubi2-home-approval-item">
                        <div className="nubi2-home-approval-meta">
                          <strong>{perm.agentName}</strong> · <span>{toolName}</span>
                          <div className="nubi2-mission-copy">
                            {perm.reason || perm.target}
                          </div>
                        </div>
                        {onApprovePermission && (
                          <div className="nubi2-home-approval-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={busy}
                              data-testid={`btn-home-approve-${perm.id}`}
                              onClick={() => void handleApprovalClick(perm.id, true)}
                            >
                              {pt ? "Aprovar" : "Approve"}
                            </button>
                            {ROUTINE_ALLOW_TOOLS.has(toolName) && (
                              <button
                                type="button"
                                className="btn btn-sm btn-soft"
                                disabled={busy}
                                onClick={() => void handleApprovalClick(perm.id, true, toolName)}
                              >
                                {pt ? "Permitir rotina" : "Allow routine"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              data-testid={`btn-home-deny-${perm.id}`}
                              onClick={() => void handleApprovalClick(perm.id, false)}
                            >
                              {pt ? "Negar" : "Deny"}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="nubi2-mission-grid">
              {(activeOrLatestGoal || progressSteps.length > 0) && (
                <div className="nubi2-mission-card" data-testid="home-progress-steps">
                  <div className="nubi2-mission-head">
                    <strong>{pt ? "Progresso" : "Progress"}</strong>
                    {activeOrLatestGoal && (
                      <span
                        className={`badge ${
                          activeOrLatestGoal.status === "failed"
                            ? "badge-rose"
                            : activeOrLatestGoal.status === "done" ||
                                activeOrLatestGoal.status === "completed"
                              ? "badge-mint"
                              : "badge-lavender"
                        }`}
                      >
                        {goalStatusLabel(activeOrLatestGoal.status)}
                      </span>
                    )}
                  </div>
                  {activeOrLatestGoal?.goal && (
                    <div className="nubi2-mission-goal-title">{activeOrLatestGoal.goal}</div>
                  )}
                  {progressSteps.length > 0 && (
                    <ol className="nubi2-home-steps">
                      {progressSteps.slice(-5).map((step) => (
                        <li key={step.id} className={`nubi2-home-step is-${step.status}`}>
                          <span className="nubi2-home-step-icon" aria-hidden="true">
                            {step.status === "done" ? (
                              <Check size={11} strokeWidth={3} />
                            ) : step.status === "failed" ? (
                              <X size={11} strokeWidth={3} />
                            ) : null}
                          </span>
                          <span>{step.label}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <div className="nubi2-mission-actions">
                    {isRunning && onPauseGoal && (
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        onClick={() => void onPauseGoal(activeOrLatestGoal?.id ?? activeGoalId)}
                      >
                        <Pause size={12} aria-hidden="true" />
                        {pt ? "Pausar" : "Pause"}
                      </button>
                    )}
                    {isPaused && onResumeGoal && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void onResumeGoal(activeOrLatestGoal?.id ?? activeGoalId)}
                      >
                        <Play size={12} aria-hidden="true" />
                        {pt ? "Retomar" : "Resume"}
                      </button>
                    )}
                    {(isRunning || isPaused) && onCancelGoal && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onCancelGoal(activeOrLatestGoal?.id ?? activeGoalId)}
                      >
                        <Square size={11} aria-hidden="true" />
                        {pt ? "Cancelar" : "Cancel"}
                      </button>
                    )}
                    {onOpenActiveTask && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={onOpenActiveTask}
                      >
                        {pt ? "Abrir ambiente ao vivo" : "Open live workspace"}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {(activeOrLatestGoal || recentFiles.length > 0) && (
                <div className="nubi2-mission-card" data-testid="home-results-card">
                  <div className="nubi2-mission-head">
                    <strong>{pt ? "Resultados e consumo" : "Results & usage"}</strong>
                    {activeOrLatestGoal && (
                      <span
                        className="nubi2-goal-usage-pill"
                        data-testid="home-goal-usage"
                      >
                        {`${(activeOrLatestGoal.tokens ?? 0).toLocaleString(
                          pt ? "pt-BR" : "en-US",
                        )} tok · ${formatUsd(activeOrLatestGoal.usd)}`}
                      </span>
                    )}
                  </div>

                  {activeOrLatestGoal && (
                    <div className="nubi2-mission-meta-line">
                      {(activeOrLatestGoal.promptTokens ?? 0) > 0 ||
                      (activeOrLatestGoal.completionTokens ?? 0) > 0
                        ? `${activeOrLatestGoal.promptTokens ?? 0} in / ${
                            activeOrLatestGoal.completionTokens ?? 0
                          } out`
                        : pt
                          ? "Sem consumo de modelo"
                          : "Zero model tokens"}
                      {activeOrLatestGoal.llmCalls != null
                        ? ` · ${activeOrLatestGoal.llmCalls} ${pt ? "chamadas IA" : "LLM calls"}`
                        : ""}
                      {activeOrLatestGoal.verifiedReceipts?.length
                        ? ` · ${activeOrLatestGoal.verifiedReceipts.length} ${
                            pt ? "evidência(s)" : "evidence"
                          }`
                        : ""}
                    </div>
                  )}

                  {activeOrLatestGoal?.resultSummary && (
                    <p className="nubi2-mission-copy">
                      <CheckCircle2
                        size={13}
                        aria-hidden="true"
                        style={{ display: "inline", marginRight: 5, verticalAlign: "-2px" }}
                      />
                      {activeOrLatestGoal.resultSummary}
                    </p>
                  )}

                  {recentFiles.length > 0 && (
                    <div className="nubi2-home-file-list">
                      {recentFiles.slice(0, 4).map((f) => (
                        <span key={f.relativePath} className="nubi2-file-chip">
                          {f.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {recentGoals.length > 1 && (
                    <div className="nubi2-recent-goals-list">
                      {recentGoals.slice(1, 4).map((g) => (
                        <div key={g.id} className="nubi2-recent-goal-row">
                          <span className="nubi2-recent-goal-title">{g.goal}</span>
                          <span className="nubi2-goal-usage-pill is-compact">
                            {`${(g.tokens ?? 0).toLocaleString(pt ? "pt-BR" : "en-US")} tok · ${formatUsd(g.usd)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {newRoomOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setNewRoomOpen(false)}
        >
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={pt ? "Nova conversa" : "New conversation"}
            data-testid="home-new-conversation-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>{pt ? "Nova conversa" : "New conversation"}</h3>
            <form onSubmit={handleCreateSubmit} noValidate>
              {newRoomError && (
                <div
                  className="nubi2-inline-error"
                  role="alert"
                  data-testid="home-room-form-error"
                  style={{
                    marginBottom: 12,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    background: "rgba(217, 79, 108, 0.12)",
                    border: "1px solid rgba(217, 79, 108, 0.35)",
                    color: "var(--accent-rose-text, #a62642)",
                    fontSize: "0.82rem",
                  }}
                >
                  {newRoomError}
                </div>
              )}
              <div className="form-group">
                <label className="form-label" htmlFor="home-room-title">
                  {pt ? "Título da conversa" : "Conversation title"}
                </label>
                <input
                  id="home-room-title"
                  className="input"
                  data-testid="home-room-title-input"
                  value={newRoomTitle}
                  onChange={(e) => {
                    setNewRoomTitle(e.target.value);
                    if (newRoomError) setNewRoomError("");
                  }}
                  placeholder={pt ? "Ex.: Site da Alxia" : "e.g. Alxia Website"}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="home-room-kind">
                  {pt ? "Tipo" : "Type"}
                </label>
                <select
                  id="home-room-kind"
                  className="select"
                  value={newRoomKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as "team" | "direct";
                    setNewRoomKind(nextKind);
                    if (nextKind === "direct") {
                      setNewRoomAgents((prev) =>
                        prev.length > 0 ? [prev[0]] : agents[0] ? [agents[0].id] : [],
                      );
                    } else if (newRoomAgents.length === 0) {
                      setNewRoomAgents(agents.map((a) => a.id));
                    }
                  }}
                >
                  <option value="team">{pt ? "Equipe" : "Team"}</option>
                  <option value="direct">{pt ? "Conversa direta" : "Direct chat"}</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="home-room-goal">
                  {pt ? "Objetivo" : "Goal"}
                </label>
                <input
                  id="home-room-goal"
                  className="input"
                  value={newRoomGoal}
                  onChange={(e) => setNewRoomGoal(e.target.value)}
                />
              </div>
              {agents.length > 0 && (
                <div className="form-group">
                  <span className="form-label">{pt ? "Agentes" : "Agents"}</span>
                  <div className="nubi2-agent-chip-row" role="group" aria-label={pt ? "Agentes" : "Agents"}>
                    {agents.map((ag) => {
                      const checked = newRoomAgents.includes(ag.id);
                      return (
                        <button
                          type="button"
                          key={ag.id}
                          aria-pressed={checked}
                          className={`mention-chip ${checked ? "btn-soft" : ""}`}
                          onClick={() => {
                            if (newRoomError) setNewRoomError("");
                            setNewRoomAgents((prev) =>
                              checked
                                ? prev.filter((id) => id !== ag.id)
                                : newRoomKind === "direct"
                                  ? [ag.id]
                                  : [...prev, ag.id],
                            );
                          }}
                        >
                          {ag.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setNewRoomOpen(false)}
                >
                  {tr.actions.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={creatingRoom}
                  data-testid="btn-home-create-room-submit"
                >
                  {creatingRoom
                    ? pt
                      ? "Criando…"
                      : "Creating…"
                    : pt
                      ? "Criar conversa"
                      : "Create conversation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
