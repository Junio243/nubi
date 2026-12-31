import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Paperclip,
  Pause,
  Play,
  Plus,
  RotateCw,
  SendHorizontal,
  ShieldAlert,
  Square,
  Star,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { nubiRpc } from "../api/bridge";
import { PlushSceneStage } from "./PlushSceneStage";
import { ActivityCapsule } from "./ActivityCapsule";
import { detectIntentWhispers } from "./intentWhisper";
import { formatUserError, isProviderIssue } from "./chatFeedback";
import {
  parseMessageMeta,
  type AgentProfile,
  type BrowserActivitySnapshot,
  type ChatRoom,
  type CoordinatorPlanEvent,
  type GoalRunSummary,
  type Notify,
  type PermissionRequest,
  type RoomMessage,
  type TerminalExecResult,
  type WorkspaceFileEntry,
  type WorkspaceStepEvent,
} from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

type WorkspaceTab = "browser" | "terminal" | "files" | "chat";
const TAB_ORDER: WorkspaceTab[] = ["browser", "terminal", "files", "chat"];

interface NubiWorkspacePanelProps {
  locale: Locale;
  hasReadyProvider: boolean;
  room: ChatRoom | null;
  agent: AgentProfile | null;
  activeGoalId?: string | null;
  pausedGoals?: GoalRunSummary[];
  recentGoals?: GoalRunSummary[];
  agents?: AgentProfile[];
  turnError?: { message: string; errorCode?: string | null } | null;
  activePlan: CoordinatorPlanEvent | null;
  browserActivity: BrowserActivitySnapshot | null;
  terminalLines: string[];
  liveSteps: WorkspaceStepEvent[];
  pendingApprovals: PermissionRequest[];
  fallbackFiles?: WorkspaceFileEntry[];
  turnPhase: "idle" | "started" | "paused" | "completed" | "failed" | "stopped";
  onRefreshCore: () => Promise<void>;
  onSendGuidance: (text: string) => Promise<void>;
  onNewTask: () => void;
  onSelectPausedGoal?: (goalId: string) => void;
  onOpenProviders?: () => void;
  onNotify: Notify;
  onTypingChange?: (typing: boolean) => void;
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

function isFreeTierRow(row: string[], rIdx: number): boolean {
  const joined = row.join(" ").toLowerCase();
  return (
    joined.includes("gratuit") ||
    joined.includes("free") ||
    joined.includes("sem custo") ||
    (rIdx === 0 && !joined.includes("pago") && !joined.includes("paid"))
  );
}

export const NubiWorkspacePanel: React.FC<NubiWorkspacePanelProps> = ({
  locale,
  hasReadyProvider,
  room,
  agent,
  activeGoalId,
  pausedGoals = [],
  recentGoals = [],
  agents = [],
  turnError,
  activePlan,
  browserActivity,
  terminalLines,
  liveSteps,
  pendingApprovals,
  fallbackFiles = [],
  turnPhase,
  onRefreshCore,
  onSendGuidance,
  onNewTask,
  onSelectPausedGoal,
  onOpenProviders,
  onNotify,
  onTypingChange,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale);
  const tw = tr.nubi2.workspace;

  const [tab, setTab] = useState<WorkspaceTab>("browser");
  const [browserViewMode, setBrowserViewMode] = useState<"reader" | "screenshot">("reader");
  const [fullscreen, setFullscreen] = useState(false);
  const [activeBrowserTab, setActiveBrowserTab] = useState(0);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [goalRuns, setGoalRuns] = useState<GoalRunSummary[]>([]);
  const [files, setFiles] = useState<WorkspaceFileEntry[]>(fallbackFiles);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [fileContent, setFileContent] = useState<string>("");
  const [fileBusy, setFileBusy] = useState(false);
  const [termCmd, setTermCmd] = useState("");
  const [termBusy, setTermBusy] = useState(false);
  const [localTermLines, setLocalTermLines] = useState<string[]>([]);
  const [guidance, setGuidance] = useState("");
  const [guidanceFile, setGuidanceFile] = useState<{ name: string; relativePath: string } | null>(
    null,
  );
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [paused, setPaused] = useState(false);
  const [deciding, setDeciding] = useState<string[]>([]);
  const prevBrowserUpdated = useRef<string>("");
  const prevTermLen = useRef<number>(0);
  const tabRefs = useRef<Record<WorkspaceTab, HTMLButtonElement | null>>({
    browser: null,
    terminal: null,
    files: null,
    chat: null,
  });
  const attachRef = useRef<HTMLInputElement | null>(null);

  const allRuns = useMemo(() => {
    const map = new Map<string, GoalRunSummary>();
    for (const r of recentGoals) {
      if (r?.id) map.set(r.id, r);
    }
    for (const r of pausedGoals) {
      if (r?.id) map.set(r.id, r);
    }
    for (const r of goalRuns) {
      if (r?.id) map.set(r.id, r);
    }
    return Array.from(map.values());
  }, [recentGoals, pausedGoals, goalRuns]);

  const currentGoalSummary = useMemo(() => {
    if (activeGoalId) {
      return allRuns.find((r) => r.id === activeGoalId) ?? null;
    }
    return allRuns[0] ?? null;
  }, [activeGoalId, allRuns]);

  const isCurrentGoalPaused = useMemo(() => {
    if (activeGoalId) {
      return allRuns.some(
        (r) => r.id === activeGoalId && (r.status === "paused" || r.status === "review"),
      );
    }
    if (activeGoalId === null) {
      return false;
    }
    return allRuns.some((r) => r.status === "paused");
  }, [activeGoalId, allRuns]);

  const otherPausedRuns = useMemo(
    () =>
      allRuns.filter(
        (r) => (r.status === "paused" || r.status === "review") && r.id !== activeGoalId,
      ),
    [allRuns, activeGoalId],
  );

  useEffect(() => {
    setPaused(turnPhase === "paused" || isCurrentGoalPaused);
  }, [turnPhase, isCurrentGoalPaused]);

  useEffect(() => {
    if (fallbackFiles.length > 0) {
      setFiles((prev) => (prev.length === 0 ? fallbackFiles : prev));
    }
  }, [fallbackFiles]);

  const loadRoomData = useCallback(async () => {
    if (!room) return;
    try {
      const [msgs, runs] = await Promise.all([
        nubiRpc<RoomMessage[]>("list_messages", { roomId: room.id }),
        nubiRpc<GoalRunSummary[]>("goal_runs", { roomId: room.id, includeFinished: true }).catch(
          () => [] as GoalRunSummary[],
        ),
      ]);
      setMessages(Array.isArray(msgs) ? msgs : []);
      setGoalRuns(Array.isArray(runs) ? runs : []);
    } catch {
      // ignore transient error during load
    }
  }, [room]);

  const loadFiles = useCallback(async () => {
    if (!agent) {
      if (fallbackFiles.length > 0) setFiles(fallbackFiles);
      return;
    }
    try {
      const list = await nubiRpc<WorkspaceFileEntry[]>("list_workspace_files", {
        agentId: agent.id,
        relativeDir: "",
      });
      const onlyFiles = (Array.isArray(list) ? list : []).filter((f) => !f.isDir);
      const effective = onlyFiles.length > 0 ? onlyFiles : fallbackFiles;
      setFiles(effective);
      if (effective.length > 0 && !selectedFile) {
        const first = effective[0].relativePath;
        setSelectedFile(first);
        if (!first.endsWith(".pdf")) {
          const read = await nubiRpc<{ content: string }>("read_workspace_file", {
            agentId: agent.id,
            relativePath: first,
          }).catch(() => null);
          if (read) setFileContent(read.content);
        }
      }
    } catch {
      if (fallbackFiles.length > 0) {
        setFiles(fallbackFiles);
        if (!selectedFile) setSelectedFile(fallbackFiles[0].relativePath);
      }
    }
  }, [agent, selectedFile, fallbackFiles]);

  useEffect(() => {
    void loadRoomData();
  }, [loadRoomData, turnPhase, liveSteps.length, activeGoalId]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, turnPhase]);

  const toolLabels = useMemo<Record<string, string>>(
    () =>
      pt
        ? {
            run_command: "Executar comando",
            read_file: "Ler arquivo",
            write_file: "Salvar arquivo",
            create_dir: "Criar pasta",
            move_file: "Mover arquivo",
            delete_file: "Excluir arquivo",
            list_files: "Listar arquivos",
            intelligent_navigate: "Abrir página",
            intelligent_search: "Pesquisar na internet",
            create_schedule: "Agendar rotina",
            manage_schedule: "Alterar rotina",
            remember_fact: "Guardar na memória",
            recall: "Consultar memória",
            create_team: "Criar equipe",
            delegate_task: "Delegar tarefa",
            create_pdf: "Criar PDF",
            plan_steps: "Atualizar plano",
          }
        : ({} as Record<string, string>),
    [pt],
  );

  // Auto-open live browser tab whenever a new browser.activity arrives.
  useEffect(() => {
    if (browserActivity?.updatedAt && browserActivity.updatedAt !== prevBrowserUpdated.current) {
      prevBrowserUpdated.current = browserActivity.updatedAt;
      setActiveBrowserTab(0);
      setTab("browser");
      setBrowserViewMode(
        browserActivity.tables?.length
          ? "reader"
          : browserActivity.screenshotBase64
          ? "screenshot"
          : "reader",
      );
    }
  }, [browserActivity?.updatedAt, browserActivity?.tables?.length, browserActivity?.screenshotBase64]);

  // Auto-open terminal tab when new terminal chunks stream in during execution.
  useEffect(() => {
    if (terminalLines.length > prevTermLen.current && prevTermLen.current > 0) {
      setTab("terminal");
    }
    prevTermLen.current = terminalLines.length;
  }, [terminalLines.length]);

  const combinedTerminal = useMemo(() => {
    const merged = [...terminalLines, ...localTermLines];
    return merged.slice(-120);
  }, [terminalLines, localTermLines]);

  const isBusy =
    !paused &&
    (turnPhase === "started" ||
      agent?.status === "thinking" ||
      agent?.status === "working" ||
      browserActivity?.status === "loading");

  const scopedPendingApprovals = useMemo(() => {
    if (activeGoalId === null) return [];
    if (!activeGoalId) return pendingApprovals;
    return pendingApprovals.filter(
      (p) =>
        p.status === "pending" &&
        (!room || !p.roomId || p.roomId === room.id) &&
        p.goalId === activeGoalId,
    );
  }, [activeGoalId, pendingApprovals, room]);

  const scopedMessages = useMemo(() => {
    if (activeGoalId === null) return [];
    if (!activeGoalId) return messages;
    return messages.filter((m) => parseMessageMeta(m.metadataJson).goalId === activeGoalId);
  }, [activeGoalId, messages]);

  const goalTitle = useMemo(() => {
    if (activeGoalId) {
      const matchedMsg = [...messages]
        .reverse()
        .find((m) => m.senderKind === "user" && parseMessageMeta(m.metadataJson).goalId === activeGoalId);
      if (matchedMsg?.content) {
        const line = matchedMsg.content.split("\n")[0].trim();
        if (line.length > 0) return line.length > 68 ? `${line.slice(0, 65)}…` : line;
      }
      const matchedRun = allRuns.find((r) => r.id === activeGoalId);
      if (matchedRun?.goal) {
        const line = matchedRun.goal.split("\n")[0].trim();
        if (line.length > 0) return line.length > 68 ? `${line.slice(0, 65)}…` : line;
      }
      return tw.defaultGoal;
    }
    if (activeGoalId === null) {
      return tw.defaultGoal;
    }
    const lastUser = [...messages].reverse().find((m) => m.senderKind === "user");
    if (lastUser?.content) {
      const line = lastUser.content.split("\n")[0].trim();
      if (line.length > 0) {
        return line.length > 68 ? `${line.slice(0, 65)}…` : line;
      }
    }
    if (room?.goal && room.goal.trim().length > 0) return room.goal.trim();
    if (browserActivity?.query) return browserActivity.query;
    if (room?.title && room.title !== "Nubi") return room.title;
    return tw.defaultGoal;
  }, [activeGoalId, allRuns, room, messages, browserActivity?.query, tw.defaultGoal]);

  const helpers = activePlan?.plan.helpers ?? [];

  const effectiveTurnError = useMemo(() => {
    if (turnError?.message) return turnError;
    if (turnPhase !== "failed") return null;
    const errMsg = [...scopedMessages]
      .reverse()
      .find((m) => m.senderKind === "system" && parseMessageMeta(m.metadataJson).error);
    if (!errMsg) return null;
    const meta = parseMessageMeta(errMsg.metadataJson);
    return {
      message: meta.reason || errMsg.content,
      errorCode: meta.errorCode ?? null,
    };
  }, [turnError, turnPhase, scopedMessages]);

  const hasFailedStep = useMemo(
    () =>
      Boolean(effectiveTurnError) ||
      turnPhase === "failed" ||
      liveSteps.some((s) => s.phase === "failed") ||
      browserActivity?.status === "error",
    [effectiveTurnError, turnPhase, liveSteps, browserActivity?.status],
  );

  const companionState = useMemo(() => {
    if (scopedPendingApprovals.length > 0) return "approval";
    if (hasFailedStep) return "error";
    if (paused || turnPhase === "paused") return "resting";
    if (!hasReadyProvider) return "resting";
    if (isBusy) {
      if (
        browserActivity?.status === "loading" ||
        activePlan?.plan.domain === "research"
      ) {
        return "researching";
      }
      return "working";
    }
    if (turnPhase === "completed") return "celebrating";
    if (browserActivity?.url) return "researching";
    return "resting";
  }, [
    scopedPendingApprovals.length,
    hasFailedStep,
    paused,
    turnPhase,
    hasReadyProvider,
    isBusy,
    browserActivity?.status,
    browserActivity?.url,
    activePlan?.plan.domain,
  ]);

  const timelineSteps = useMemo(() => {
    const toolMsgs = scopedMessages.filter((m) => m.senderKind === "tool");
    const planned = activePlan?.plan.steps ?? [];
    if (planned.length > 0) {
      return planned.map((s, idx) => {
        const backendStatus = (s as { status?: string }).status;
        if (backendStatus === "done" || backendStatus === "running" || backendStatus === "failed") {
          return {
            id: s.id,
            label: pt ? s.labelPt : s.labelEn,
            status: backendStatus as "done" | "running" | "failed" | "pending",
          };
        }
        const matchedLive = liveSteps[idx];
        const matchedMsg = toolMsgs[idx];
        const meta = matchedMsg ? parseMessageMeta(matchedMsg.metadataJson) : {};
        const phase = matchedLive?.phase ?? meta.phase;
        let status: "done" | "running" | "failed" | "pending" = "pending";
        if (phase === "failed") status = "failed";
        else if (phase === "verified") status = "done";
        else if (
          phase === "running" ||
          (isBusy && idx === Math.min(toolMsgs.length, planned.length - 1))
        ) {
          status = "running";
        } else if (idx < toolMsgs.length && meta.phase === "verified") {
          status = "done";
        }
        return {
          id: s.id,
          label: pt ? s.labelPt : s.labelEn,
          status,
        };
      });
    }

    if (toolMsgs.length > 0) {
      return toolMsgs.slice(-5).map((m, idx, arr) => {
        const meta = parseMessageMeta(m.metadataJson);
        const label =
          meta.plan ||
          toolLabels[meta.tool ?? ""] ||
          meta.tool ||
          m.content.slice(0, 44);
        const status: "done" | "running" | "failed" | "pending" =
          meta.phase === "failed"
            ? "failed"
            : meta.phase === "verified"
            ? "done"
            : meta.phase === "running" || (isBusy && idx === arr.length - 1)
            ? "running"
            : "pending";
        return { id: m.id, label, status };
      });
    }

    return tw.stepDefaults.map((s, idx) => ({
      id: s.id,
      label: s.label,
      status:
        turnPhase === "completed" && toolMsgs.length > 0
          ? ("done" as const)
          : isBusy && idx === 0
          ? ("running" as const)
          : idx === 0 && browserActivity?.url
          ? ("done" as const)
          : idx === 1 && browserActivity?.url
          ? ("running" as const)
          : ("pending" as const),
    }));
  }, [activePlan, scopedMessages, liveSteps, isBusy, turnPhase, pt, tw.stepDefaults, toolLabels, browserActivity?.url]);

  const whispers = useMemo(() => detectIntentWhispers(guidance), [guidance]);

  const handlePauseToggle = async () => {
    if (!room) return;
    if (!paused) {
      try {
        await nubiRpc("pause_goal", {
          roomId: room.id,
          ...(activeGoalId ? { goalId: activeGoalId } : {}),
        });
        setPaused(true);
        onNotify(pt ? "Tarefa pausada com segurança." : "Task safely paused.", "info");
        await onRefreshCore();
        await loadRoomData();
      } catch (err) {
        onNotify(formatUserError(err, pt), "error");
      }
    } else {
      try {
        setPaused(false);
        await nubiRpc(
          "resume_goal",
          activeGoalId ? { id: activeGoalId } : { roomId: room.id },
        );
        await onRefreshCore();
        await loadRoomData();
      } catch (err) {
        setPaused(true);
        onNotify(formatUserError(err, pt), "error");
      }
    }
  };

  const handleResumeSpecificGoal = async (goalId: string) => {
    try {
      onSelectPausedGoal?.(goalId);
      await nubiRpc("resume_goal", { id: goalId });
      await onRefreshCore();
      await loadRoomData();
    } catch (err) {
      onNotify(formatUserError(err, pt), "error");
    }
  };

  const handleCancel = async () => {
    if (!room) return;
    try {
      await nubiRpc("cancel_turns", {
        roomId: room.id,
        ...(activeGoalId ? { goalId: activeGoalId } : {}),
      });
      setPaused(false);
      onNotify(pt ? "Tarefa cancelada." : "Task cancelled.", "info");
      await onRefreshCore();
      await loadRoomData();
    } catch (err) {
      onNotify(formatUserError(err, pt), "error");
    }
  };

  const handleAttachGuidance = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      onNotify(pt ? "Limite máximo de 8 MB." : "Maximum file size is 8 MB.", "error");
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const uploaded = await nubiRpc<{ relativePath: string }>("upload_workspace_file", {
        ...(agent ? { agentId: agent.id } : {}),
        ...(room ? { roomId: room.id } : {}),
        fileName: file.name,
        contentBase64,
      });
      setGuidanceFile({ name: file.name, relativePath: uploaded.relativePath });
      onNotify(
        pt ? `Arquivo anexado em ${uploaded.relativePath}` : `Attached at ${uploaded.relativePath}`,
        "success",
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setUploading(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = guidance.trim();
    if (!clean || sending) return;
    const payload = guidanceFile
      ? `${clean}\n\n${
          pt
            ? `[Arquivo disponível no workspace: ${guidanceFile.relativePath}]`
            : `[Workspace file uploaded: ${guidanceFile.relativePath}]`
        }`
      : clean;
    setSending(true);
    setSendError("");
    try {
      await onSendGuidance(payload);
      setGuidance("");
      setGuidanceFile(null);
      setPaused(false);
      onTypingChange?.(false);
      await loadRoomData();
    } catch (err) {
      setSendError(formatUserError(err, pt));
    } finally {
      setSending(false);
    }
  };

  const handleApproval = async (id: string, approved: boolean, alwaysTool?: string) => {
    if (deciding.includes(id)) return;
    setDeciding((prev) => [...prev, id]);
    try {
      if (alwaysTool) {
        await nubiRpc("set_tool_grant", { tool: alwaysTool, decision: "allow" });
      }
      await nubiRpc("resolve_permission_request", { id, approved });
      await onRefreshCore();
      await loadRoomData();
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setDeciding((prev) => prev.filter((x) => x !== id));
    }
  };

  const handleSelectFile = async (rel: string) => {
    setSelectedFile(rel);
    if (!agent || rel.endsWith(".pdf")) {
      setFileContent("");
      return;
    }
    try {
      const res = await nubiRpc<{ content: string }>("read_workspace_file", {
        agentId: agent.id,
        relativePath: rel,
      });
      setFileContent(res.content);
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleSaveFile = async () => {
    if (!agent || !selectedFile) return;
    setFileBusy(true);
    try {
      await nubiRpc("write_workspace_file", {
        agentId: agent.id,
        relativePath: selectedFile,
        content: fileContent,
      });
      await loadFiles();
      onNotify(pt ? "Arquivo salvo!" : "File saved!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setFileBusy(false);
    }
  };

  const handleDownloadPdf = async (agentId: string, receipt: string) => {
    const file = receipt.split(" · ")[0].trim();
    if (!file) return;
    try {
      const b64 = await nubiRpc<string>("download_pdf", { agentId, file });
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const blob = new Blob([bin], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.split("/").pop() || "nubi.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleRunTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = termCmd.trim();
    if (!cmd || !agent || termBusy) return;
    setTermBusy(true);
    setLocalTermLines((prev) => [...prev, `$ ${cmd}`]);
    setTermCmd("");
    try {
      const res = await nubiRpc<TerminalExecResult>("exec_workspace_terminal", {
        agentId: agent.id,
        command: cmd,
      });
      const out = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`.trim();
      setLocalTermLines((prev) => [
        ...prev,
        ...(out ? out.split("\n") : []),
        `[exit ${res.exitCode}]`,
      ]);
    } catch (err) {
      setLocalTermLines((prev) => [...prev, `error: ${String(err)}`]);
    } finally {
      setTermBusy(false);
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 1 : -1;
      const next = TAB_ORDER[(idx + delta + TAB_ORDER.length) % TAB_ORDER.length];
      setTab(next);
      tabRefs.current[next]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      setTab(TAB_ORDER[0]);
      tabRefs.current[TAB_ORDER[0]]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      const last = TAB_ORDER[TAB_ORDER.length - 1];
      setTab(last);
      tabRefs.current[last]?.focus();
    }
  };

  const browserTabs = browserActivity?.tabs?.length ? browserActivity.tabs : [];
  const activeTabObj = browserTabs[activeBrowserTab] ?? browserTabs[0];
  const currentUrl = activeTabObj?.url || browserActivity?.url || "";
  const stateLabel =
    scopedPendingApprovals.length > 0
      ? pt
        ? "Aguardando autorização"
        : "Awaiting approval"
      : hasFailedStep
      ? pt
        ? "Precisa de revisão"
        : "Needs review"
      : paused || turnPhase === "paused"
      ? pt
        ? "Pausado"
        : "Paused"
      : companionState === "researching"
      ? pt
        ? "Pesquisando fontes"
        : "Researching sources"
      : companionState === "working"
      ? pt
        ? "Trabalhando"
        : "Working"
      : companionState === "celebrating"
      ? pt
        ? "Concluído e verificado"
        : "Done & verified"
      : pt
      ? "Descansando"
      : "Resting";

  const toolMessages = scopedMessages.filter((m) => m.senderKind === "tool");
  const verifiedReceipts = toolMessages.filter(
    (m) => parseMessageMeta(m.metadataJson).phase === "verified",
  );
  const pendingApprovalIds = scopedPendingApprovals.map((p) => p.id);
  const hasScreenshot = Boolean(browserActivity?.screenshotBase64);

  return (
    <section
      className={`nubi2-workspace ${fullscreen ? "is-fullscreen" : ""}`}
      data-testid="nubi-workspace-panel"
    >
      <header className="nubi2-ws-header">
        <div className="nubi2-ws-title-group">
          <h1 className="nubi2-ws-title">{goalTitle}</h1>
          <span className={`nubi2-ws-inline-status is-${companionState}`} role="status" aria-live="polite">
            <span className={`nubi2-status-dot is-${companionState}`} aria-hidden="true" />
            {stateLabel}
          </span>
          {currentGoalSummary && (
            <span className="nubi2-goal-usage-pill" data-testid="workspace-goal-usage">
              {`${(currentGoalSummary.tokens ?? 0).toLocaleString(pt ? "pt-BR" : "en-US")} tok · $${
                (currentGoalSummary.usd ?? 0) === 0
                  ? "0.00"
                  : (currentGoalSummary.usd ?? 0) < 0.01
                    ? (currentGoalSummary.usd ?? 0).toFixed(4)
                    : (currentGoalSummary.usd ?? 0).toFixed(2)
              }${currentGoalSummary.llmCalls != null ? ` · ${currentGoalSummary.llmCalls} LLM` : ""}`}
            </span>
          )}
        </div>

        <div className="nubi2-ws-head-actions">
          <button
            type="button"
            className="nubi2-ws-pill-btn"
            data-testid="btn-workspace-pause"
            onClick={() => void handlePauseToggle()}
            disabled={!room || (activeGoalId === null && !paused && !isBusy)}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            <span>{paused ? tw.resume : tw.pause}</span>
          </button>
          {(isBusy || paused) && (
            <button
              type="button"
              className="nubi2-ws-pill-btn is-subtle"
              data-testid="btn-workspace-cancel"
              onClick={() => void handleCancel()}
              disabled={!room}
            >
              <Square size={12} aria-hidden="true" />
              <span>{pt ? "Cancelar" : "Cancel"}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={onNewTask}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{tw.newTask}</span>
          </button>
        </div>
      </header>

      {effectiveTurnError && (
        <div
          className="nubi2-inline-error"
          role="alert"
          data-testid="workspace-turn-error"
          style={{
            marginBottom: 12,
            padding: "12px 14px",
            borderRadius: "var(--radius-sm)",
            background: "rgba(217, 79, 108, 0.12)",
            border: "1px solid rgba(217, 79, 108, 0.35)",
            color: "var(--accent-rose-text, #a62642)",
            fontSize: "0.86rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span>{formatUserError(effectiveTurnError.message, pt, effectiveTurnError.errorCode)}</span>
          {onOpenProviders && isProviderIssue(effectiveTurnError.errorCode, effectiveTurnError.message) && (
            <button
              type="button"
              className="btn btn-sm btn-soft"
              data-testid="btn-open-providers-from-error"
              onClick={onOpenProviders}
            >
              {pt ? "Abrir Provedores & IA" : "Open AI Providers"}
            </button>
          )}
        </div>
      )}

      {otherPausedRuns.length > 0 && (
        <div
          className="nubi2-other-paused-bar"
          data-testid="workspace-other-paused"
          style={{
            marginBottom: 12,
            padding: "8px 12px",
            borderRadius: "var(--radius-sm)",
            background: "var(--bg-surface-subtle)",
            border: "1px solid var(--border-subtle, rgba(139,118,246,0.2))",
            fontSize: "0.8rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span style={{ color: "var(--text-secondary)" }}>
            {pt
              ? `Outras tarefas pausadas (${otherPausedRuns.length}): `
              : `Other paused tasks (${otherPausedRuns.length}): `}
            <strong>
              {(otherPausedRuns[0].goal || otherPausedRuns[0].id).slice(0, 48)}
            </strong>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-soft"
            onClick={() => void handleResumeSpecificGoal(otherPausedRuns[0].id)}
          >
            <Play size={12} aria-hidden="true" />
            {pt ? "Retomar essa tarefa" : "Resume that task"}
          </button>
        </div>
      )}

      <div className="nubi2-ws-grid">
        <aside className="nubi2-ws-left">
          <div className="nubi2-ws-companion-card">
            <PlushSceneStage
              variant="workspace"
              mood={companionState}
              pt={pt}
              caption={stateLabel}
            />
            <div className="nubi2-ws-state-pill" role="status" aria-live="polite">
              <span className={`nubi2-status-dot is-${companionState}`} aria-hidden="true" />
              <strong>{stateLabel}</strong>
              {(() => {
                const names = Array.from(
                  new Set([
                    ...helpers.map((h) => h.name),
                    ...(currentGoalSummary?.involvedAgents ?? []).map(
                      (id) => agents.find((a) => a.id === id)?.name ?? id,
                    ),
                    ...(room?.agentIds ?? [])
                      .map((id) => agents.find((a) => a.id === id)?.name)
                      .filter((x): x is string => Boolean(x)),
                  ]),
                ).filter((name) => !agent || name !== agent.name);
                return names.length > 0 ? (
                  <span className="nubi2-helper-count" data-testid="workspace-involved-agents">
                    + {names.join(", ")}
                  </span>
                ) : null;
              })()}
            </div>
          </div>

          <ol className="nubi2-ws-timeline" data-testid="workspace-timeline">
            {timelineSteps.map((step) => (
              <li key={step.id} className={`nubi2-tl-item is-${step.status}`}>
                <span className="nubi2-tl-node" aria-hidden="true">
                  {step.status === "done" ? <Check size={13} strokeWidth={3} /> : null}
                  {step.status === "failed" ? <X size={12} strokeWidth={3} /> : null}
                </span>
                <span className="nubi2-tl-label">{step.label}</span>
              </li>
            ))}
          </ol>

          {scopedPendingApprovals.length > 0 && (
            <div className="nubi2-approval-card" role="alert" data-testid="workspace-approvals">
              <div className="nubi2-approval-head">
                <ShieldAlert size={16} aria-hidden="true" />
                <strong>{tw.approvalsTitle}</strong>
              </div>
              {scopedPendingApprovals.slice(0, 3).map((req) => {
                const toolName = req.scope.replace(/^goal\./, "");
                return (
                  <div key={req.id} className="nubi2-approval-item">
                    <div className="nubi2-approval-reason">{req.reason || req.target}</div>
                    <code className="nubi2-approval-target">{req.target}</code>
                    <div className="nubi2-approval-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        disabled={deciding.includes(req.id)}
                        onClick={() => void handleApproval(req.id, false)}
                      >
                        {tw.deny}
                      </button>
                      {ROUTINE_ALLOW_TOOLS.has(toolName) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-soft"
                          disabled={deciding.includes(req.id)}
                          onClick={() => void handleApproval(req.id, true, toolName)}
                        >
                          {tw.allowRoutine}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={deciding.includes(req.id)}
                        onClick={() => void handleApproval(req.id, true)}
                      >
                        {tw.approve}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {turnPhase === "completed" && verifiedReceipts.length > 0 && (
            <div className="nubi2-evidence-card" data-testid="workspace-evidence-summary">
              <div className="nubi2-evidence-head">
                <CheckCircle2 size={15} aria-hidden="true" />
                <strong>
                  {pt
                    ? `${verifiedReceipts.length} evidência(s) verificada(s)`
                    : `${verifiedReceipts.length} verified receipt(s)`}
                </strong>
              </div>
              <ul className="nubi2-evidence-list">
                {verifiedReceipts.slice(-4).map((m) => {
                  const meta = parseMessageMeta(m.metadataJson);
                  return (
                    <li key={m.id}>
                      <span>{toolLabels[meta.tool ?? ""] || meta.tool || "acao"}</span>
                      <small>{m.content.slice(0, 64)}</small>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </aside>

        <div className="nubi2-ws-right" data-testid="workspace-viewport">
          <div
            className="nubi2-vp-tabs"
            role="tablist"
            aria-label={pt ? "Ferramentas de execução" : "Execution tools"}
          >
            {(
              [
                { id: "browser", label: tw.tabs.browser, icon: <Globe size={14} aria-hidden="true" /> },
                { id: "terminal", label: tw.tabs.terminal, icon: <TerminalIcon size={14} aria-hidden="true" /> },
                { id: "files", label: tw.tabs.files, icon: <FolderOpen size={14} aria-hidden="true" /> },
                { id: "chat", label: tw.tabs.chat, icon: <MessageSquare size={14} aria-hidden="true" /> },
              ] as const
            ).map((item, idx) => (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                id={`ws-tab-${item.id}`}
                type="button"
                role="tab"
                tabIndex={tab === item.id ? 0 : -1}
                data-testid={`ws-tab-${item.id}`}
                aria-selected={tab === item.id}
                aria-controls={`ws-panel-${item.id}`}
                className={`nubi2-vp-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {tab === "browser" && (
            <div
              id="ws-panel-browser"
              role="tabpanel"
              aria-labelledby="ws-tab-browser"
              className="nubi2-browser-chrome"
              data-testid="live-browser-chrome"
            >
              <div className="nubi2-browser-tabstrip">
                <div className="nubi2-browser-lights" aria-hidden="true">
                  <span className="light is-rose" />
                  <span className="light is-amber" />
                  <span className="light is-mint" />
                </div>
                {browserTabs.length > 0 ? (
                  browserTabs.slice(0, 4).map((bt, idx) => (
                    <button
                      key={`${bt.title}-${idx}`}
                      type="button"
                      className={`nubi2-browser-tab ${activeBrowserTab === idx ? "is-active" : ""}`}
                      onClick={() => setActiveBrowserTab(idx)}
                    >
                      <span className="nubi2-browser-tab-dot" aria-hidden="true" />
                      <span className="nubi2-browser-tab-title">{bt.title}</span>
                    </button>
                  ))
                ) : (
                  <div className="nubi2-browser-tab is-active">
                    <span className="nubi2-browser-tab-dot" aria-hidden="true" />
                    <span className="nubi2-browser-tab-title">{tw.browserIdle}</span>
                  </div>
                )}
              </div>

              <div className="nubi2-browser-addrbar">
                <div className="nubi2-browser-navicons" aria-hidden="true">
                  <ArrowLeft size={14} />
                  <ArrowRight size={14} />
                  <RotateCw size={13} />
                </div>
                <div className="nubi2-browser-url">
                  <Lock size={12} aria-hidden="true" />
                  <span>{currentUrl || "about:blank"}</span>
                </div>
                {hasScreenshot && (
                  <button
                    type="button"
                    className="nubi2-mode-toggle"
                    onClick={() =>
                      setBrowserViewMode((m) => (m === "reader" ? "screenshot" : "reader"))
                    }
                    aria-label={
                      browserViewMode === "reader"
                        ? pt
                          ? "Ver captura ao vivo"
                          : "Show live capture"
                        : pt
                        ? "Ver leitura estruturada"
                        : "Show reader view"
                    }
                  >
                    {browserViewMode === "reader" ? (
                      <ImageIcon size={13} aria-hidden="true" />
                    ) : (
                      <FileText size={13} aria-hidden="true" />
                    )}
                    <span>
                      {browserViewMode === "reader"
                        ? pt
                          ? "Tela"
                          : "Screen"
                        : pt
                        ? "Tabela"
                        : "Table"}
                    </span>
                  </button>
                )}
                <Star size={14} className="nubi2-browser-star" aria-hidden="true" />
              </div>

              <div className="nubi2-browser-body">
                {browserViewMode === "screenshot" && browserActivity?.screenshotBase64 ? (
                  <img
                    src={`data:${browserActivity.screenshotMimeType || "image/jpeg"};base64,${browserActivity.screenshotBase64}`}
                    alt={browserActivity.title || tw.browserLive}
                    className="nubi2-browser-frame"
                  />
                ) : browserActivity &&
                  (browserActivity.title ||
                    browserActivity.tables?.length ||
                    browserActivity.results?.length ||
                    browserActivity.headings?.length) ? (
                  <article className="nubi2-browser-reader">
                    <h2 className="nubi2-reader-title">
                      {(() => {
                        const candidates = [
                          activeTabObj?.title,
                          browserActivity.title,
                          browserActivity.citations?.[0]?.title,
                          browserActivity.citations?.[0]?.label,
                        ];
                        return (
                          candidates.find((c) => c && !/^https?:\/\//i.test(c.trim())) ||
                          activeTabObj?.title ||
                          browserActivity.title
                        );
                      })()}
                    </h2>
                    {browserActivity.summary &&
                      !(
                        browserActivity.tables?.length > 0 &&
                        browserActivity.tables[0].headers?.length > 0 &&
                        browserActivity.summary.includes(
                          browserActivity.tables[0].headers.join(""),
                        )
                      ) && (
                        <p className="nubi2-reader-summary">{browserActivity.summary}</p>
                      )}

                    {browserActivity.tables?.length > 0 && (
                      <div className="nubi2-reader-table-wrap">
                        {browserActivity.tables.slice(0, 2).map((tbl, tIdx) => (
                          <table key={tIdx} className="nubi2-reader-table">
                            {tbl.headers?.length > 0 && (
                              <thead>
                                <tr>
                                  {tbl.headers.map((h, hi) => (
                                    <th key={hi}>{h}</th>
                                  ))}
                                </tr>
                              </thead>
                            )}
                            <tbody>
                              {tbl.rows.slice(0, 8).map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={isFreeTierRow(row, rIdx) ? "is-highlighted" : ""}
                                >
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx}>{cell}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ))}
                      </div>
                    )}

                    {browserActivity.headings && browserActivity.headings.length > 0 && !browserActivity.tables?.length && (
                      <ul className="nubi2-reader-headings">
                        {browserActivity.headings.slice(0, 6).map((h, hi) => (
                          <li key={hi}>{h}</li>
                        ))}
                      </ul>
                    )}

                    {browserActivity.results?.length > 0 && (
                      <div className="nubi2-reader-results">
                        {browserActivity.results.slice(0, 5).map((r, rIdx) => (
                          <a
                            key={`${r.url}-${rIdx}`}
                            href={r.url}
                            target="_blank"
                            rel="noreferrer"
                            className="nubi2-result-row"
                          >
                            <div>
                              <strong>{r.title}</strong>
                              {r.snippet && <p>{r.snippet}</p>}
                            </div>
                            <ChevronRight size={14} aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    )}

                    {browserActivity.citations?.length > 0 && (
                      <div className="nubi2-reader-citations">
                        <span className="nubi2-cite-label">{tw.sourcesHeading}:</span>
                        {browserActivity.citations.slice(0, 5).map((c, cIdx) => (
                          <a
                            key={`${c.url}-${cIdx}`}
                            href={c.url}
                            target="_blank"
                            rel="noreferrer"
                            className="nubi2-cite-chip"
                          >
                            {c.label || c.title || c.url}
                          </a>
                        ))}
                      </div>
                    )}
                  </article>
                ) : (
                  <div className="nubi2-browser-empty">
                    <Globe size={34} aria-hidden="true" />
                    <strong>{tw.emptyBrowserTitle}</strong>
                    <p>{tw.emptyBrowserHint}</p>
                  </div>
                )}
              </div>

              <div className="nubi2-browser-footer">
                <span className="nubi2-live-badge">
                  <span
                    className={`nubi2-live-dot ${
                      browserActivity?.status === "loading"
                        ? "is-loading"
                        : browserActivity?.url
                        ? "is-live"
                        : ""
                    }`}
                    aria-hidden="true"
                  />
                  {browserActivity?.status === "loading" ? tw.browserLoading : tw.browserLive}
                </span>
                <button
                  type="button"
                  className="nubi2-expand-btn"
                  aria-label={fullscreen ? tw.exitFullscreen : tw.fullscreen}
                  title={fullscreen ? tw.exitFullscreen : tw.fullscreen}
                  onClick={() => setFullscreen((v) => !v)}
                >
                  {fullscreen ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
                </button>
              </div>
            </div>
          )}

          {tab === "terminal" && (
            <div
              id="ws-panel-terminal"
              role="tabpanel"
              aria-labelledby="ws-tab-terminal"
              className="nubi2-terminal-pane"
              data-testid="workspace-terminal-pane"
            >
              <div className="nubi2-terminal-log" role="log" aria-live="polite">
                {combinedTerminal.length === 0 ? (
                  <span className="nubi2-term-muted">{tw.terminalEmpty}</span>
                ) : (
                  combinedTerminal.map((line, idx) => (
                    <div key={idx} className="nubi2-term-line">
                      {line}
                    </div>
                  ))
                )}
              </div>
              <form className="nubi2-terminal-form" onSubmit={(e) => void handleRunTerminal(e)}>
                <span className="nubi2-term-prompt" aria-hidden="true">
                  $
                </span>
                <input
                  className="nubi2-term-input"
                  value={termCmd}
                  onChange={(e) => setTermCmd(e.target.value)}
                  placeholder={tw.terminalPlaceholder}
                  aria-label={tw.terminalPlaceholder}
                  disabled={!agent || termBusy}
                />
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={!agent || termBusy || !termCmd.trim()}
                >
                  {tw.terminalRun}
                </button>
              </form>
            </div>
          )}

          {tab === "files" && (
            <div
              id="ws-panel-files"
              role="tabpanel"
              aria-labelledby="ws-tab-files"
              className="nubi2-files-pane"
              data-testid="workspace-files-pane"
            >
              {files.length === 0 ? (
                <div className="nubi2-browser-empty">
                  <FileText size={32} aria-hidden="true" />
                  <strong>{tw.filesEmpty}</strong>
                </div>
              ) : (
                <div className="nubi2-files-split">
                  <div className="nubi2-files-list">
                    {files.map((f) => (
                      <button
                        key={f.relativePath}
                        type="button"
                        className={`nubi2-file-item ${selectedFile === f.relativePath ? "is-active" : ""}`}
                        onClick={() => void handleSelectFile(f.relativePath)}
                      >
                        <FileText size={14} aria-hidden="true" />
                        <span className="nubi2-file-name">{f.name}</span>
                        <span className="nubi2-file-size">{formatFileSize(f.sizeBytes)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="nubi2-file-preview">
                    {selectedFile.endsWith(".pdf") && agent ? (
                      <div className="nubi2-pdf-box">
                        <FileText size={28} aria-hidden="true" />
                        <strong>{selectedFile}</strong>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void handleDownloadPdf(agent.id, selectedFile)}
                        >
                          {tw.openPdf} PDF
                        </button>
                      </div>
                    ) : selectedFile ? (
                      <>
                        <div className="nubi2-file-preview-head">
                          <strong>{selectedFile}</strong>
                          <button
                            type="button"
                            className="btn btn-soft btn-sm"
                            disabled={fileBusy}
                            onClick={() => void handleSaveFile()}
                          >
                            {tr.actions.save}
                          </button>
                        </div>
                        <textarea
                          className="nubi2-file-editor"
                          aria-label={selectedFile}
                          value={fileContent}
                          onChange={(e) => setFileContent(e.target.value)}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "chat" && (
            <div
              id="ws-panel-chat"
              role="tabpanel"
              aria-labelledby="ws-tab-chat"
              className="nubi2-chat-pane"
              data-testid="workspace-chat-pane"
            >
              {toolMessages.length > 0 && (
                <ActivityCapsule
                  messages={toolMessages}
                  pt={pt}
                  toolLabels={toolLabels}
                  pendingApprovals={pendingApprovalIds}
                  deciding={deciding}
                  routineAllowTools={ROUTINE_ALLOW_TOOLS}
                  approveLabel={tw.approve}
                  denyLabel={tw.deny}
                  onDecide={(id, approved, always) =>
                    void handleApproval(id, approved, always ?? undefined)
                  }
                  onDownloadPdf={(aid, receipt) => {
                    if (aid) void handleDownloadPdf(aid, receipt);
                  }}
                />
              )}
              <div className="nubi2-chat-stream">
                {messages
                  .filter((m) => m.senderKind !== "tool")
                  .map((m) => (
                    <div
                      key={m.id}
                      data-testid={`chat-message-${m.senderKind}`}
                      className={`nubi2-chat-msg is-${m.senderKind}`}
                    >
                      <span className="nubi2-chat-author">{m.senderName}</span>
                      <div className="nubi2-chat-bubble">{m.content}</div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <form className="nubi2-guidance-bar" onSubmit={(e) => void handleSend(e)}>
        <input
          ref={attachRef}
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleAttachGuidance(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="nubi2-attach-btn"
          disabled={uploading}
          aria-label={tr.nubi2.home.attachAria}
          onClick={() => attachRef.current?.click()}
        >
          <Paperclip size={17} aria-hidden="true" />
        </button>
        {guidanceFile && (
          <span className="nubi2-file-chip">
            {guidanceFile.name}
            <button
              type="button"
              onClick={() => setGuidanceFile(null)}
              aria-label={tr.actions.cancel}
            >
              <X size={11} aria-hidden="true" />
            </button>
          </span>
        )}
        <input
          className="nubi2-guidance-input"
          data-testid="workspace-guidance-input"
          value={guidance}
          onChange={(e) => {
            setGuidance(e.target.value);
            if (sendError) setSendError("");
            onTypingChange?.(e.target.value.trim().length > 0);
          }}
          placeholder={tw.sendGuidance}
          aria-label={tw.sendGuidance}
        />
        {whispers.length > 0 && (
          <div className="nubi2-whisper-inline" aria-live="polite">
            {whispers.slice(0, 1).map((w) => (
              <span key={w.id} className="nubi2-whisper-pill">
                <span
                  className="nubi2-whisper-dot"
                  style={{ background: w.accent }}
                  aria-hidden="true"
                />
                {pt ? w.labelPt : w.labelEn}
              </span>
            ))}
          </div>
        )}
        <button
          type="submit"
          className="nubi2-send-btn is-sm"
          disabled={sending || uploading || !guidance.trim()}
          aria-label={tw.sendAria}
        >
          <SendHorizontal size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </form>
      {sendError && (
        <div
          className="nubi2-inline-error"
          role="alert"
          data-testid="workspace-send-error"
          style={{
            marginTop: 8,
            padding: "8px 12px",
            borderRadius: "var(--radius-sm)",
            background: "rgba(217, 79, 108, 0.12)",
            border: "1px solid rgba(217, 79, 108, 0.35)",
            color: "var(--accent-rose-text, #a62642)",
            fontSize: "0.82rem",
          }}
        >
          {sendError}
        </div>
      )}
    </section>
  );
};
