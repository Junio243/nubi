import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Paperclip,
  Pause,
  Play,
  Plus,
  RotateCw,
  ShieldAlert,
  Star,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { nubiRpc } from "../api/bridge";
import { NubiStage3D } from "./NubiStage3D";
import { ActivityCapsule } from "./ActivityCapsule";
import { detectIntentWhispers } from "./intentWhisper";
import {
  normalizeCompanionState,
  type Companion3DState,
  type SanctuaryDomain,
  type SanctuaryHelper,
} from "./sanctuary3d";
import type { Species } from "./NubiMascot";
import {
  parseMessageMeta,
  type AgentProfile,
  type BrowserActivitySnapshot,
  type ChatRoom,
  type CoordinatorPlanEvent,
  type Notify,
  type NubiAppearancePrefs,
  type PermissionRequest,
  type RoomMessage,
  type TerminalExecResult,
  type WorkspaceFileEntry,
  type WorkspaceStepEvent,
} from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

type WorkspaceTab = "browser" | "terminal" | "files" | "chat";

interface NubiWorkspacePanelProps {
  locale: Locale;
  dark: boolean;
  accentColor: string;
  hasReadyProvider: boolean;
  room: ChatRoom | null;
  agent: AgentProfile | null;
  appearance: NubiAppearancePrefs;
  activePlan: CoordinatorPlanEvent | null;
  browserActivity: BrowserActivitySnapshot | null;
  terminalLines: string[];
  liveSteps: WorkspaceStepEvent[];
  pendingApprovals: PermissionRequest[];
  fallbackFiles?: WorkspaceFileEntry[];
  turnPhase: "idle" | "started" | "completed" | "failed" | "stopped";
  onRefreshCore: () => Promise<void>;
  onSendGuidance: (text: string) => Promise<void>;
  onNewTask: () => void;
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

export const NubiWorkspacePanel: React.FC<NubiWorkspacePanelProps> = ({
  locale,
  dark,
  accentColor,
  hasReadyProvider,
  room,
  agent,
  appearance,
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
  onNotify,
  onTypingChange,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale);
  const tw = tr.nubi2.workspace;

  const [tab, setTab] = useState<WorkspaceTab>("browser");
  const [fullscreen, setFullscreen] = useState(false);
  const [activeBrowserTab, setActiveBrowserTab] = useState(0);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [files, setFiles] = useState<WorkspaceFileEntry[]>(fallbackFiles);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [fileContent, setFileContent] = useState<string>("");
  const [fileBusy, setFileBusy] = useState(false);
  const [termCmd, setTermCmd] = useState("");
  const [termBusy, setTermBusy] = useState(false);
  const [localTermLines, setLocalTermLines] = useState<string[]>([]);
  const [guidance, setGuidance] = useState("");
  const [sending, setSending] = useState(false);
  const [paused, setPaused] = useState(false);
  const [deciding, setDeciding] = useState<string[]>([]);
  const prevBrowserUpdated = useRef<string>("");
  const prevTermLen = useRef<number>(0);

  useEffect(() => {
    if (fallbackFiles.length > 0) {
      setFiles((prev) => (prev.length === 0 ? fallbackFiles : prev));
    }
  }, [fallbackFiles]);

  const loadRoomData = useCallback(async () => {
    if (!room) return;
    try {
      const msgs = await nubiRpc<RoomMessage[]>("list_messages", { roomId: room.id });
      setMessages(Array.isArray(msgs) ? msgs : []);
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
  }, [loadRoomData, turnPhase, liveSteps.length]);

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
    }
  }, [browserActivity?.updatedAt]);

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

  const goalTitle = useMemo(() => {
    if (room?.goal && room.goal.trim().length > 0) return room.goal.trim();
    const firstUser = messages.find((m) => m.senderKind === "user");
    if (firstUser?.content) {
      const line = firstUser.content.split("\n")[0].trim();
      return line.length > 64 ? `${line.slice(0, 61)}…` : line;
    }
    if (browserActivity?.query) return browserActivity.query;
    if (room?.title && room.title !== "Nubi") return room.title;
    return tw.defaultGoal;
  }, [room, messages, browserActivity?.query, tw.defaultGoal]);

  const helpers: SanctuaryHelper[] = useMemo(() => {
    const planned = activePlan?.plan.helpers ?? [];
    if (planned.length > 0) {
      return planned.map((h) => ({
        id: h.id,
        name: h.name,
        species: h.species as Species,
        accessory: h.accessory,
        accentColor: h.accentColor,
      }));
    }
    if (browserActivity && browserActivity.tabs?.length > 0) {
      return [
        {
          id: "lumi",
          name: "Lumi",
          species: "bunny",
          accessory: "none",
          accentColor: "#F7A6C4",
        },
      ];
    }
    return [];
  }, [activePlan, browserActivity]);

  const hasFailedStep = useMemo(
    () =>
      turnPhase === "failed" ||
      liveSteps.some((s) => s.phase === "failed") ||
      browserActivity?.status === "error",
    [turnPhase, liveSteps, browserActivity?.status],
  );

  const companionState: Companion3DState = useMemo(() => {
    if (pendingApprovals.length > 0) return "approval";
    if (hasFailedStep) return "error";
    if (!hasReadyProvider) return "sleeping";
    if (paused) return "sleeping";
    if (isBusy) {
      if (browserActivity?.status === "loading") return "researching";
      if (helpers.length > 0 && activePlan?.plan.domain !== "coding") return "collaborating";
      if (activePlan?.plan.companionState) {
        return normalizeCompanionState(
          activePlan.plan.companionState as Companion3DState,
          (activePlan.plan.domain as SanctuaryDomain) ?? "general",
        );
      }
      return "thinking";
    }
    if (turnPhase === "completed") return "done";
    if (helpers.length > 0) return "collaborating";
    if (browserActivity?.url) return "researching";
    return "idle";
  }, [
    pendingApprovals.length,
    hasFailedStep,
    hasReadyProvider,
    paused,
    isBusy,
    browserActivity?.status,
    browserActivity?.url,
    helpers.length,
    activePlan,
    turnPhase,
  ]);

  const timelineSteps = useMemo(() => {
    const toolMsgs = messages.filter((m) => m.senderKind === "tool");
    const planned = activePlan?.plan.steps ?? [];
    if (planned.length > 0) {
      return planned.map((s, idx) => {
        const matchedLive = liveSteps[idx];
        const matchedMsg = toolMsgs[idx];
        const meta = matchedMsg ? parseMessageMeta(matchedMsg.metadataJson) : {};
        const phase = matchedLive?.phase ?? meta.phase;
        let status: "done" | "running" | "pending" = "pending";
        if (phase === "verified" || (!isBusy && turnPhase === "completed")) status = "done";
        else if (phase === "running" || (isBusy && idx === Math.min(toolMsgs.length, planned.length - 1))) {
          status = "running";
        } else if (idx < toolMsgs.length) {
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
      return toolMsgs.slice(-4).map((m, idx, arr) => {
        const meta = parseMessageMeta(m.metadataJson);
        const label =
          (meta as { plan?: string }).plan ||
          toolLabels[meta.tool ?? ""] ||
          meta.tool ||
          m.content.slice(0, 42);
        const status: "done" | "running" | "pending" =
          meta.phase === "verified"
            ? "done"
            : meta.phase === "running" || (isBusy && idx === arr.length - 1)
            ? "running"
            : "done";
        return { id: m.id, label, status };
      });
    }

    return tw.stepDefaults.map((s, idx) => ({
      id: s.id,
      label: s.label,
      status:
        turnPhase === "completed"
          ? ("done" as const)
          : isBusy && idx === 0
          ? ("running" as const)
          : idx === 0 && browserActivity?.url
          ? ("done" as const)
          : idx === 1 && browserActivity?.url
          ? ("running" as const)
          : ("pending" as const),
    }));
  }, [activePlan, messages, liveSteps, isBusy, turnPhase, pt, tw.stepDefaults, toolLabels, browserActivity?.url]);

  const whispers = useMemo(() => detectIntentWhispers(guidance), [guidance]);

  const handlePauseToggle = async () => {
    if (!paused && isBusy && room) {
      try {
        await nubiRpc("cancel_turns", { roomId: room.id });
      } catch (err) {
        onNotify(String(err), "error");
      }
      setPaused(true);
    } else {
      setPaused((p) => !p);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = guidance.trim();
    if (!clean || sending) return;
    setSending(true);
    setPaused(false);
    try {
      setGuidance("");
      onTypingChange?.(false);
      await onSendGuidance(clean);
      await loadRoomData();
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

  const browserTabs = browserActivity?.tabs?.length
    ? browserActivity.tabs
    : [];
  const activeTabObj = browserTabs[activeBrowserTab] ?? browserTabs[0];
  const currentUrl = activeTabObj?.url || browserActivity?.url || "";
  const stateMeta = tr.nubi2.states[companionState];

  const toolMessages = messages.filter((m) => m.senderKind === "tool");
  const pendingApprovalIds = pendingApprovals.map((p) => p.id);

  return (
    <section
      className={`nubi2-workspace ${fullscreen ? "is-fullscreen" : ""}`}
      data-testid="nubi-workspace-panel"
    >
      <header className="nubi2-ws-header">
        <h2 className="nubi2-ws-title">{goalTitle}</h2>
        <div className="nubi2-ws-head-actions">
          <button
            type="button"
            className="nubi2-ws-pill-btn"
            data-testid="btn-workspace-pause"
            onClick={() => void handlePauseToggle()}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            <span>{paused ? tw.resume : tw.pause}</span>
          </button>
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

      <div className="nubi2-ws-grid">
        <aside className="nubi2-ws-left">
          <div className="nubi2-ws-companion-card">
            <NubiStage3D
              variant="workspace"
              mood={companionState}
              domain={(activePlan?.plan.domain as SanctuaryDomain) ?? "research"}
              accentColor={appearance.color || accentColor}
              dark={dark}
              helpers={helpers}
              roomTheme={appearance.roomTheme}
              timeOfDay={appearance.timeOfDay}
              look={{
                species: appearance.species as Species,
                color: appearance.color,
                accessory: appearance.accessory,
                eyes: appearance.eyes,
              }}
              hideFooter
              statusCaption={stateMeta.label}
              pt={pt}
            />
            <div className="nubi2-ws-state-pill" role="status" aria-live="polite">
              <span className={`nubi2-status-dot is-${companionState}`} aria-hidden="true" />
              <strong>{stateMeta.label}</strong>
              {helpers.length > 0 && (
                <span className="nubi2-helper-count">
                  + {helpers.map((h) => h.name).join(", ")}
                </span>
              )}
            </div>
          </div>

          <ol className="nubi2-ws-timeline" data-testid="workspace-timeline">
            {timelineSteps.map((step) => (
              <li key={step.id} className={`nubi2-tl-item is-${step.status}`}>
                <span className="nubi2-tl-node" aria-hidden="true">
                  {step.status === "done" ? <Check size={13} strokeWidth={3} /> : null}
                </span>
                <span className="nubi2-tl-label">{step.label}</span>
              </li>
            ))}
          </ol>

          {pendingApprovals.length > 0 && (
            <div className="nubi2-approval-card" role="alert" data-testid="workspace-approvals">
              <div className="nubi2-approval-head">
                <ShieldAlert size={16} aria-hidden="true" />
                <strong>{tw.approvalsTitle}</strong>
              </div>
              {pendingApprovals.slice(0, 2).map((req) => {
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
        </aside>

        <div className="nubi2-ws-right" data-testid="workspace-viewport">
          <div className="nubi2-vp-tabs" role="tablist">
            {(
              [
                { id: "browser", label: tw.tabs.browser, icon: <Globe size={14} /> },
                { id: "terminal", label: tw.tabs.terminal, icon: <TerminalIcon size={14} /> },
                { id: "files", label: tw.tabs.files, icon: <FolderOpen size={14} /> },
                { id: "chat", label: tw.tabs.chat, icon: <MessageSquare size={14} /> },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                data-testid={`ws-tab-${item.id}`}
                aria-selected={tab === item.id}
                className={`nubi2-vp-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {tab === "browser" && (
            <div className="nubi2-browser-chrome" data-testid="live-browser-chrome">
              <div className="nubi2-browser-tabstrip">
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
                      <X size={12} className="nubi2-browser-tab-x" aria-hidden="true" />
                    </button>
                  ))
                ) : (
                  <div className="nubi2-browser-tab is-active">
                    <span className="nubi2-browser-tab-dot" aria-hidden="true" />
                    <span className="nubi2-browser-tab-title">{tw.browserIdle}</span>
                  </div>
                )}
                <button
                  type="button"
                  className="nubi2-browser-plus"
                  aria-label={pt ? "Nova pesquisa" : "New search"}
                  onClick={() => setTab("chat")}
                >
                  <Plus size={14} />
                </button>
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
                <Star size={14} className="nubi2-browser-star" aria-hidden="true" />
              </div>

              <div className="nubi2-browser-body">
                {browserActivity?.screenshotBase64 ? (
                  <img
                    src={`data:${browserActivity.screenshotMimeType || "image/png"};base64,${browserActivity.screenshotBase64}`}
                    alt={browserActivity.title || tw.browserLive}
                    className="nubi2-browser-frame"
                  />
                ) : browserActivity && (browserActivity.title || browserActivity.tables?.length || browserActivity.results?.length) ? (
                  <article className="nubi2-browser-reader">
                    <h3 className="nubi2-reader-title">{activeTabObj?.title || browserActivity.title}</h3>
                    {browserActivity.summary && (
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
                                <tr key={rIdx} className={rIdx === 0 ? "is-highlighted" : ""}>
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
                  {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
              </div>
            </div>
          )}

          {tab === "terminal" && (
            <div className="nubi2-terminal-pane" data-testid="workspace-terminal-pane">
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
                <span className="nubi2-term-prompt" aria-hidden="true">$</span>
                <input
                  className="nubi2-term-input"
                  value={termCmd}
                  onChange={(e) => setTermCmd(e.target.value)}
                  placeholder={tw.terminalPlaceholder}
                  disabled={!agent || termBusy}
                />
                <button type="submit" className="btn btn-sm btn-primary" disabled={!agent || termBusy || !termCmd.trim()}>
                  {tw.terminalRun}
                </button>
              </form>
            </div>
          )}

          {tab === "files" && (
            <div className="nubi2-files-pane" data-testid="workspace-files-pane">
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
                        <FileText size={28} />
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
            <div className="nubi2-chat-pane" data-testid="workspace-chat-pane">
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
                  onDecide={(id, approved, always) => void handleApproval(id, approved, always ?? undefined)}
                  onDownloadPdf={(aid, receipt) => {
                    if (aid) void handleDownloadPdf(aid, receipt);
                  }}
                />
              )}
              <div className="nubi2-chat-stream">
                {messages
                  .filter((m) => m.senderKind !== "tool")
                  .map((m) => (
                    <div key={m.id} className={`nubi2-chat-msg is-${m.senderKind}`}>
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
        <Paperclip size={17} className="nubi2-guidance-icon" aria-hidden="true" />
        <input
          className="nubi2-guidance-input"
          data-testid="workspace-guidance-input"
          value={guidance}
          onChange={(e) => {
            setGuidance(e.target.value);
            onTypingChange?.(e.target.value.trim().length > 0);
          }}
          placeholder={tw.sendGuidance}
          aria-label={tw.sendGuidance}
        />
        {whispers.length > 0 && (
          <div className="nubi2-whisper-inline" aria-live="polite">
            {whispers.slice(0, 1).map((w) => (
              <span key={w.id} className="nubi2-whisper-pill">
                <span className="nubi2-whisper-dot" style={{ background: w.accent }} aria-hidden="true" />
                {pt ? w.labelPt : w.labelEn}
              </span>
            ))}
          </div>
        )}
        <button
          type="submit"
          className="nubi2-send-btn is-sm"
          disabled={sending || !guidance.trim()}
          aria-label={tw.sendAria}
        >
          <ArrowUp size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </form>
    </section>
  );
};
