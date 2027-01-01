import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AgentProfile,
  ActivateBlueprintResult,
  BrowserActivitySnapshot,
  ChatRoom,
  CoordinatorPlanEvent,
  CreateAgentInput,
  GoalRunSummary,
  MemoryEntry,
  NotificationItem,
  Notify,
  NubiAppearancePrefs,
  PermissionRequest,
  ProviderConfig,
  SanctuarySummary,
  ScheduledJob,
  SystemSnapshot,
  TerminalOutputEvent,
  TokenUsageSummary,
  WorkspaceFileEntry,
  WorkspaceStepEvent,
} from "./types/nubi";
import {
  AgentStatusPayload,
  AgentTurnPayload,
  CoordinatorPlanPayload,
  getRemoteConfig,
  isTauriDesktop,
  nubiRpc,
  saveRemoteCredentials,
  subscribeNubiEvents,
} from "./api/bridge";
import { Locale, t } from "./i18n/translations";
import { NubiMascot } from "./components/NubiMascot";
import { StudioDrawer } from "./components/StudioDrawer";
import { NubiHomePanel } from "./components/NubiHomePanel";
import { NubiWorkspacePanel } from "./components/NubiWorkspacePanel";
import { MemorySanctuaryPanel } from "./components/MemorySanctuaryPanel";
import { RoutinesSanctuaryPanel } from "./components/RoutinesSanctuaryPanel";
import { SettingsHubPanel } from "./components/SettingsHubPanel";
import { formatUserError } from "./components/chatFeedback";
import { TurnPulse } from "./hooks/useAppMood";
import { AgentsPanel } from "./components/AgentsPanel";
import { AgentCreatorPanel } from "./components/AgentCreatorPanel";
import { LauncherPanel } from "./components/LauncherPanel";
import { ProvidersPanel } from "./components/ProvidersPanel";
import { ChatRoomsPanel } from "./components/ChatRoomsPanel";
import {
  McpSkillsPluginsPanel,
  TasksParallelPanel,
} from "./components/TasksAndEcosystemPanels";
import {
  IntegratedBrowserPanel,
  IntegratedTerminalPanel,
  WorkspaceAndGitHubPanel,
} from "./components/WorkspaceToolsPanels";
import {
  GovernanceAndAuditPanel,
  RemoteAccessPanel,
} from "./components/AutomationAndGovernancePanels";
import { AutomationsPanel } from "./components/AutomationsPanel";
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Brain,
  CalendarClock,
  CheckCircle2,
  Home,
  ListChecks,
  Menu,
  Settings,
  Sparkles,
  X,
} from "lucide-react";

type PaletteId = "lavender" | "peach" | "mint" | "berry";

const PALETTE_SWATCHES: ReadonlyArray<{ id: PaletteId; color: string }> = [
  { id: "lavender", color: "#8B76F6" },
  { id: "peach", color: "#F59376" },
  { id: "mint", color: "#4BC29F" },
  { id: "berry", color: "#EC6D98" },
];

const DEFAULT_APPEARANCE: NubiAppearancePrefs = {
  roomTheme: "cloud-room",
  timeOfDay: "auto",
  species: "cloud",
  color: "#8B76F6",
  accessory: "none",
  eyes: "sparkle",
};

function loadAppearance(): NubiAppearancePrefs {
  try {
    const raw = localStorage.getItem("nubi_appearance");
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<NubiAppearancePrefs>;
    return {
      roomTheme:
        parsed.roomTheme === "wood-studio" || parsed.roomTheme === "star-garden"
          ? parsed.roomTheme
          : "cloud-room",
      timeOfDay:
        parsed.timeOfDay === "morning" ||
        parsed.timeOfDay === "day" ||
        parsed.timeOfDay === "sunset" ||
        parsed.timeOfDay === "night"
          ? parsed.timeOfDay
          : "auto",
      species: parsed.species || "cloud",
      color: parsed.color || "#8B76F6",
      accessory: parsed.accessory || "none",
      eyes: parsed.eyes || "sparkle",
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

type NavSection =
  | "overview"
  | "creator"
  | "rooms"
  | "agents"
  | "tasks"
  | "integrations"
  | "mcpSkills"
  | "workspace"
  | "terminal"
  | "browser"
  | "automation"
  | "governance"
  | "remote";

type ShellRoute =
  | NavSection
  | "personal"
  | "workspaceView"
  | "memoryView"
  | "routinesView"
  | "settingsView";

const glyphs: Record<NavSection, string> = {
  overview: "M3 11Q1 10 5 7L10 3Q12 1 14 3L21 9Q23 11 21 12V18Q21 21 18 21H6Q3 21 3 18Z M9 21V16Q12 12 15 16V21",
  agents: "M4 11Q4 6 12 6T20 11V16Q20 20 12 20T4 16Z M12 6V2M10 2H14M8 12V13M16 12V13M10 16Q12 18 14 16M1 12V15M23 12V15",
  rooms: "M4 16Q-2 3 12 3T21 16Q18 20 10 19L4 22Z M8 10V11M16 10V11M10 13Q12 15 14 13",
  creator: "M13 2Q14 9 21 10Q14 11 13 18Q12 11 5 10Q12 9 13 2ZM5 15V21M2 18H8M20 3V5",
  automation: "M4 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6M4 9V13Q4 16 7 16H10M10 16Q13 16 14 10T21 7M10 16L15 20H21M19 4L22 7L19 10M19 17L22 20L19 23",
  tasks: "M7 5H5Q3 5 3 8V18Q3 21 6 21H18Q21 21 21 18V8Q21 5 18 5H17M8 3H16V7H8ZM8 14L11 17L16 11",
  integrations: "M8 7V3M16 7V3M5 7H19V11Q19 17 12 17T5 11ZM12 17V21M9 11V12M15 11V12",
  mcpSkills: "M4 4L12 2L20 4V19L12 22L4 19ZM4 7L12 10L20 7M12 10V22M16 14L18 13",
  workspace: "M2 7Q2 4 5 4H10L13 7H19Q22 7 22 10V17Q22 20 19 20H5Q2 20 2 17ZM7 12V13M17 12V13M10 15Q12 17 14 15",
  terminal: "M6 4H18Q22 4 22 8V16Q22 20 18 20H6Q2 20 2 16V8Q2 4 6 4ZM7 9L10 12L7 15M13 15H17",
  browser: "M12 2a10 10 0 1 0 .01 0M2 12H22M12 2C6 6 6 18 12 22C18 18 18 6 12 2",
  governance: "M12 2L21 6Q22 17 12 22Q2 17 3 6ZM8 12L11 15L16 9",
  remote: "M3 9Q12 1 21 9M6 13Q12 8 18 13M9 17Q12 14 15 17M12 20V21",
};

function RoomIcon({ name }: { name: NavSection }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="currentColor"
      fillOpacity=".14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={glyphs[name]} />
    </svg>
  );
}

const NAV_ITEMS: Array<{ id: NavSection }> = [
  { id: "overview" },
  { id: "creator" },
  { id: "rooms" },
  { id: "agents" },
  { id: "tasks" },
  { id: "integrations" },
  { id: "mcpSkills" },
  { id: "workspace" },
  { id: "terminal" },
  { id: "browser" },
  { id: "automation" },
  { id: "governance" },
  { id: "remote" },
];

export const App: React.FC = () => {
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = localStorage.getItem("nubi_locale");
    return saved === "pt-BR" || saved === "en"
      ? saved
      : navigator.language.startsWith("pt")
      ? "pt-BR"
      : "en";
  });
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("nubi_theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [palette, setPalette] = useState<PaletteId>(() => {
    const saved = localStorage.getItem("nubi_palette");
    return saved === "peach" || saved === "mint" || saved === "berry" ? saved : "lavender";
  });
  const [appearance, setAppearance] = useState<NubiAppearancePrefs>(() => loadAppearance());
  const [liveRooms, setLiveRooms] = useState<Record<string, string>>({});
  const [editFromHome, setEditFromHome] = useState<AgentProfile>();
  const [nav, setNav] = useState<ShellRoute>("personal");
  const [settingsInitialTab, setSettingsInitialTab] = useState<"connection" | "companion" | "advanced">("companion");
  const pt = locale === "pt-BR";
  const [advanced, setAdvanced] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [personal, setPersonal] = useState<ChatRoom | null>();
  const [activePlan, setActivePlan] = useState<CoordinatorPlanEvent | null>(null);
  const [browserActivity, setBrowserActivity] = useState<BrowserActivitySnapshot | null>(null);
  const [terminalLines, setTerminalLines] = useState<string[]>([]);
  const [recentFiles, setRecentFiles] = useState<WorkspaceFileEntry[]>([]);
  const [recentMemories, setRecentMemories] = useState<MemoryEntry[]>([]);
  const [recentSchedules, setRecentSchedules] = useState<ScheduledJob[]>([]);
  const [activeGoalId, setActiveGoalId] = useState<string | null>(null);
  const activeGoalIdRef = useRef<string | null>(null);
  activeGoalIdRef.current = activeGoalId;
  const [homeRoomId, setHomeRoomId] = useState<string | null>(null);
  const homeRoomIdRef = useRef<string | null>(null);
  homeRoomIdRef.current = homeRoomId;
  const [pausedGoals, setPausedGoals] = useState<GoalRunSummary[]>([]);
  const [recentGoals, setRecentGoals] = useState<GoalRunSummary[]>([]);
  const [turnError, setTurnError] = useState<{ message: string; errorCode?: string | null } | null>(null);
  const [routinesTarget, setRoutinesTarget] = useState<{ tab?: "builder" | "classic"; workflowId?: string | null } | null>(null);
  const [liveSteps, setLiveSteps] = useState<WorkspaceStepEvent[]>([]);
  const [turnPhase, setTurnPhase] = useState<"idle" | "started" | "paused" | "completed" | "failed" | "stopped">("idle");
  const autoRoomTried = useRef(false);
  const personalRoomPromiseRef = useRef<Promise<ChatRoom> | null>(null);
  const personalRef = useRef<ChatRoom | null | undefined>(undefined);
  personalRef.current = personal;
  const [connectionError, setConnectionError] = useState("");
  const [opening, setOpening] = useState(false);
  const [creatorState, setCreatorState] = useState<"describe" | "generating" | "review">("describe");
  const [personalDraft, setPersonalDraft] = useState<{ room: string; text: string }>();
  const [initialCreatorPrompt, setInitialCreatorPrompt] = useState<string>("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [nav]);

  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>("room-hq");
  const [setup, setSetup] = useState<{ nickname: string; answer: string }>();
  const [firstMessage, setFirstMessage] = useState<{ room: string; text: string }>();
  const activeRoomIdRef = useRef(activeRoomId);
  activeRoomIdRef.current = activeRoomId;
  const [tokenSummary, setTokenSummary] = useState<TokenUsageSummary | null>(null);
  const [pendingPerms, setPendingPerms] = useState<PermissionRequest[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [sysSnap, setSysSnap] = useState<SystemSnapshot | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: number; text: string; kind: string }>>([]);
  const [pulse, setPulse] = useState<TurnPulse | null>(null);
  const [typing, setTyping] = useState(false);

  const [needsRemoteLogin, setNeedsRemoteLogin] = useState(
    () => !isTauriDesktop() && !getRemoteConfig().token,
  );
  const [loginError, setLoginError] = useState("");
  const [remoteUrlInput, setRemoteUrlInput] = useState(getRemoteConfig().baseUrl);
  const [remoteTokenInput, setRemoteTokenInput] = useState(getRemoteConfig().token);

  const tr = t(locale);
  const hasReadyProvider = providers.some(
    (p) =>
      p.enabled &&
      Boolean(p.defaultModel?.trim()) &&
      (p.lastStatus === "ready" ||
        (p.hasSecret &&
          ![
            "billing_required",
            "blocked",
            "offline",
            "needs_auth",
            "installed",
            "authenticated",
            "model_unavailable",
            "error",
          ].includes(p.lastStatus))),
  );
  const paletteAccent = PALETTE_SWATCHES.find((s) => s.id === palette)?.color ?? "#8B76F6";

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.setAttribute("data-palette", palette);
    document.documentElement.setAttribute("lang", locale);
    localStorage.setItem("nubi_theme", theme);
    localStorage.setItem("nubi_palette", palette);
  }, [theme, palette, locale]);

  useEffect(() => {
    localStorage.setItem("nubi_locale", locale);
  }, [locale]);

  useEffect(() => {
    try {
      localStorage.setItem("nubi_appearance", JSON.stringify(appearance));
    } catch {
      // ignore storage quota error
    }
  }, [appearance]);

  const pushToast: Notify = useCallback((text, kind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 4600);
  }, []);

  const refreshCoreState = useCallback(async () => {
    try {
      const currentRoom = homeRoomIdRef.current || personalRef.current?.id;
      const summaryArgs: Record<string, unknown> = {};
      if (currentRoom) summaryArgs.roomId = currentRoom;
      if (activeGoalIdRef.current) summaryArgs.goalId = activeGoalIdRef.current;

      const [ag, pr, rm, tk, pm, nf, sn, home, summary] = await Promise.all([
        nubiRpc<AgentProfile[]>("list_agents"),
        nubiRpc<ProviderConfig[]>("list_providers"),
        nubiRpc<ChatRoom[]>("list_rooms"),
        nubiRpc<TokenUsageSummary>("get_token_usage"),
        nubiRpc<PermissionRequest[]>("list_permission_requests"),
        nubiRpc<NotificationItem[]>("list_notifications"),
        nubiRpc<SystemSnapshot>("get_system_snapshot"),
        nubiRpc<ChatRoom | null>("personal_room", { existingOnly: true }),
        nubiRpc<SanctuarySummary | null>("sanctuary_summary", summaryArgs).catch(() => null),
      ]);
      setNeedsRemoteLogin(false);
      setPersonal(home);
      personalRef.current = home;
      setConnectionError("");
      setAgents(ag);
      setProviders(pr);
      setRooms(rm);
      if (homeRoomIdRef.current && !rm.some((r) => r.id === homeRoomIdRef.current)) {
        setHomeRoomId(null);
        homeRoomIdRef.current = null;
      }
      const current = activeRoomIdRef.current;
      if (rm.length > 0 && !rm.some((r) => r.id === current)) {
        setActiveRoomId(rm[0].id);
      }
      setTokenSummary(tk);
      const pendingFromPerms = Array.isArray(pm) ? pm.filter((p) => p.status === "pending") : [];
      if (summary && !Array.isArray(summary)) {
        if (Array.isArray(summary.pausedGoals)) {
          setPausedGoals(summary.pausedGoals);
        }
        if (Array.isArray(summary.recentGoals)) {
          setRecentGoals(summary.recentGoals);
        }
        if (summary.activeGoalId && !activeGoalIdRef.current) {
          setActiveGoalId(summary.activeGoalId);
        }
        if (summary.browserActivity) {
          setBrowserActivity((prev) => {
            if (!activeGoalIdRef.current && summary.activeGoalId == null) return null;
            if (!prev) return summary.browserActivity ?? null;
            const sameGoal =
              !summary.browserActivity?.goalId ||
              !activeGoalIdRef.current ||
              summary.browserActivity.goalId === activeGoalIdRef.current;
            if (!sameGoal) return prev;
            const prevTs = prev.updatedAt || "";
            const nextTs = summary.browserActivity?.updatedAt || "";
            return nextTs >= prevTs ? summary.browserActivity ?? prev : prev;
          });
        } else if (activeGoalIdRef.current === null) {
          setBrowserActivity(null);
        }
        if (Array.isArray(summary.terminalLines)) {
          if (summary.terminalLines.length > 0 && (activeGoalIdRef.current || summary.activeGoalId)) {
            setTerminalLines((prev) => (prev.length === 0 ? summary.terminalLines ?? [] : prev));
          } else if (activeGoalIdRef.current === null) {
            setTerminalLines([]);
          }
        }
        if (Array.isArray(summary.recentFiles)) {
          setRecentFiles(summary.recentFiles);
        }
        if (Array.isArray(summary.recentMemories)) {
          setRecentMemories(summary.recentMemories);
        }
        if (Array.isArray(summary.schedules)) {
          setRecentSchedules(summary.schedules);
        }
        setPendingPerms(pendingFromPerms);
      } else {
        setPendingPerms(pendingFromPerms);
      }
      setNotifications(nf);
      setSysSnap(sn);
    } catch (err) {
      setConnectionError(String(err));
      if (!isTauriDesktop() && (String(err).includes("REMOTE_UNAUTHORIZED") || err instanceof TypeError)) {
        setNeedsRemoteLogin(true);
      }
    }
  }, []);

  const ensurePersonalRoom = useCallback(async (allowPending = false): Promise<ChatRoom> => {
    if (personalRef.current?.id) return personalRef.current;
    if (personalRoomPromiseRef.current) return personalRoomPromiseRef.current;
    const req = nubiRpc<ChatRoom>("personal_room", allowPending ? { allowPending } : {}).then((room) => {
      if (room && room.id) {
        setPersonal(room);
        personalRef.current = room;
        setActiveRoomId(room.id);
      }
      return room;
    });
    personalRoomPromiseRef.current = req;
    try {
      return await req;
    } finally {
      if (personalRoomPromiseRef.current === req) {
        personalRoomPromiseRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    if (
      needsRemoteLogin ||
      personal !== null ||
      !hasReadyProvider ||
      autoRoomTried.current ||
      agents.length === 0 ||
      nav === "overview" ||
      nav === "integrations" ||
      nav === "settingsView"
    ) {
      return;
    }
    autoRoomTried.current = true;
    void ensurePersonalRoom()
      .then(() => refreshCoreState())
      .catch(() => {
        autoRoomTried.current = false;
      });
  }, [needsRemoteLogin, personal, hasReadyProvider, agents.length, nav, ensurePersonalRoom, refreshCoreState]);

  useEffect(() => {
    if (needsRemoteLogin) return;
    void refreshCoreState();
    let timer: number | null = null;
    const scheduleRefresh = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void refreshCoreState();
      }, 180);
    };
    const unsubscribe = subscribeNubiEvents((ev) => {
      const targetHomeRoom = homeRoomIdRef.current || personalRef.current?.id;
      const matchesHomeRoom = (rid?: string | null) =>
        Boolean(targetHomeRoom && rid && rid === targetHomeRoom);
      const matchesActiveGoal = (gid?: string | null) => {
        const cur = activeGoalIdRef.current;
        if (!gid) return !cur;
        return cur === gid;
      };

      if (ev.topic === "coordinator.plan" && ev.payload) {
        const planEv = ev.payload as CoordinatorPlanPayload;
        if (matchesHomeRoom(planEv.roomId) && matchesActiveGoal(planEv.goalId)) {
          setActivePlan(planEv);
        }
        return;
      }
      if (ev.topic === "browser.activity" && ev.payload) {
        const snap = ev.payload as BrowserActivitySnapshot;
        if (matchesHomeRoom(snap.roomId) && matchesActiveGoal(snap.goalId)) {
          setBrowserActivity(snap);
        }
        return;
      }
      if (ev.topic === "terminal.output" && ev.payload) {
        const termEv = ev.payload as TerminalOutputEvent;
        if (matchesHomeRoom(termEv.roomId) && matchesActiveGoal(termEv.goalId)) {
          const lines = (termEv.chunk || "")
            .split(/\r?\n/)
            .filter((l) => l.length > 0);
          if (lines.length > 0) {
            setTerminalLines((prev) => [...prev, ...lines].slice(-120));
          }
        }
        return;
      }
      if (ev.topic === "workspace.step" && ev.payload) {
        const stepEv = ev.payload as WorkspaceStepEvent;
        if (matchesHomeRoom(stepEv.roomId) && matchesActiveGoal(stepEv.goalId)) {
          setLiveSteps((prev) => {
            const idx = prev.findIndex((s) => s.tool === stepEv.tool && s.label === stepEv.label);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = stepEv;
              return copy;
            }
            return [...prev, stepEv].slice(-8);
          });
        }
        return;
      }
      if (ev.topic === "agent.turn" && ev.payload) {
        const turn = ev.payload as AgentTurnPayload;
        setPulse({ agentId: turn.agentId, phase: turn.phase, at: Date.now() });
        if (matchesHomeRoom(turn.roomId)) {
          if (turn.phase === "started") {
            if (turn.goalId && turn.goalId !== activeGoalIdRef.current) {
              setActiveGoalId(turn.goalId);
              activeGoalIdRef.current = turn.goalId;
              setActivePlan(null);
              setBrowserActivity(null);
              setTerminalLines([]);
              setLiveSteps([]);
              setTurnError(null);
            }
            setTurnPhase("started");
          } else if (matchesActiveGoal(turn.goalId)) {
            setTurnPhase(turn.phase);
            if (turn.phase === "failed") {
              setTurnError({
                message:
                  turn.error ||
                  (pt ? "A tarefa falhou sem concluir." : "The task failed before finishing."),
                errorCode: turn.errorCode ?? null,
              });
            } else if (turn.phase === "completed" || turn.phase === "stopped") {
              setTurnError(null);
            }
          }
        }
        if (turn.phase !== "started") scheduleRefresh();
        return;
      }
      if (ev.topic === "agent.delta") return;
      if (ev.topic === "rooms.changed") {
        scheduleRefresh();
        return;
      }
      if (ev.topic === "goal.changed") {
        const payload = ev.payload as Partial<GoalRunSummary> & {
          roomId?: string;
          goalId?: string;
          agentId?: string;
        };
        const gid = payload?.id || payload?.goalId;
        if (gid && matchesHomeRoom(payload.roomId || payload.room)) {
          setRecentGoals((prev) => {
            const idx = prev.findIndex((g) => g.id === gid);
            const nextEntry: GoalRunSummary = {
              ...(idx >= 0 ? prev[idx] : { id: gid, goal: payload.goal || "", status: payload.status || "running" }),
              id: gid,
              room: payload.roomId || payload.room || (idx >= 0 ? prev[idx].room : undefined),
              agent: payload.agentId || payload.agent || (idx >= 0 ? prev[idx].agent : undefined),
              goal: payload.goal ?? (idx >= 0 ? prev[idx].goal : ""),
              status: payload.status ?? (idx >= 0 ? prev[idx].status : "running"),
              calls: payload.calls ?? (idx >= 0 ? prev[idx].calls : undefined),
              llmCalls: payload.llmCalls ?? (idx >= 0 ? prev[idx].llmCalls : undefined),
              tokens: payload.tokens ?? (idx >= 0 ? prev[idx].tokens : undefined),
              promptTokens: payload.promptTokens ?? (idx >= 0 ? prev[idx].promptTokens : undefined),
              completionTokens:
                payload.completionTokens ?? (idx >= 0 ? prev[idx].completionTokens : undefined),
              usd: payload.usd ?? (idx >= 0 ? prev[idx].usd : undefined),
              elapsedMs: payload.elapsedMs ?? (idx >= 0 ? prev[idx].elapsedMs : undefined),
              involvedAgents:
                payload.involvedAgents ?? (idx >= 0 ? prev[idx].involvedAgents : undefined),
              lastError: payload.lastError ?? (idx >= 0 ? prev[idx].lastError : null),
              resultSummary: payload.resultSummary ?? (idx >= 0 ? prev[idx].resultSummary : null),
            };
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = nextEntry;
              return copy;
            }
            return [nextEntry, ...prev].slice(0, 12);
          });
        }
        scheduleRefresh();
        return;
      }
      if (ev.topic === "agent.status" && ev.payload) {
        const phase = ev.payload as AgentStatusPayload;
        setLiveRooms((previous) => {
          const next = { ...previous };
          if (phase.roomId && phase.status !== "idle") next[phase.agentId] = phase.roomId;
          else delete next[phase.agentId];
          return next;
        });
        setAgents((list) =>
          list.map((a) =>
            a.id === phase.agentId
              ? { ...a, status: phase.status, mood: phase.mood as AgentProfile["mood"] }
              : a,
          ),
        );
        return;
      }
      scheduleRefresh();
    });
    return () => {
      unsubscribe();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [refreshCoreState, needsRemoteLogin, pt]);

  const handleRemoteLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      saveRemoteCredentials(remoteUrlInput, remoteTokenInput);
    } catch (error) {
      const input = e.currentTarget.querySelector<HTMLInputElement>("#gateway-url");
      input?.setCustomValidity(String(error));
      input?.reportValidity();
      return;
    }
    try {
      await nubiRpc("list_agents");
      setLoginError("");
      setNeedsRemoteLogin(false);
    } catch {
      sessionStorage.removeItem("nubi_remote_token");
      setLoginError(
        locale.startsWith("pt")
          ? "Confira o endereço, a origem permitida e o token."
          : "Check the gateway address, allowed origin and token.",
      );
    }
  };

  const currentGoalTitle = (personal ?? rooms[0] ?? null)?.goal?.trim();
  useEffect(() => {
    if (needsRemoteLogin) {
      document.title = "Nubi by Alxia — Remote Gateway";
      return;
    }
    const label =
      nav === "personal"
        ? tr.nubi2.nav.home
        : nav === "workspaceView"
          ? currentGoalTitle || tr.nubi2.nav.tasks
          : nav === "memoryView"
            ? tr.nubi2.nav.memory
            : nav === "routinesView"
              ? tr.nubi2.nav.routines
              : nav === "settingsView"
                ? tr.nubi2.nav.settings
                : tr.nav[nav as NavSection];
    document.title = `Nubi by Alxia — ${label}`;
  }, [needsRemoteLogin, nav, tr, currentGoalTitle]);

  if (needsRemoteLogin) {
    return (
      <div className="remote-gate">
        <div className="card card-static" style={{ maxWidth: 440, width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
            <NubiMascot size={54} mood="happy" label={tr.mascot.label} />
            <div>
              <h2 style={{ margin: 0 }}>Nubi Remote Gateway</h2>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>{tr.slogan}</div>
            </div>
          </div>
          <form onSubmit={handleRemoteLogin}>
            {loginError && <p role="alert">{loginError}</p>}
            <div className="form-group">
              <label className="form-label" htmlFor="gateway-url">
                Gateway URL
              </label>
              <input
                id="gateway-url"
                className="input"
                value={remoteUrlInput}
                onChange={(e) => {
                  e.target.setCustomValidity("");
                  setRemoteUrlInput(e.target.value);
                  setRemoteTokenInput("");
                }}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="remote-token">
                Bearer Access Token
              </label>
              <input
                id="remote-token"
                type="password"
                className="input"
                required
                data-testid="remote-token-input"
                value={remoteTokenInput}
                onChange={(e) => setRemoteTokenInput(e.target.value)}
                placeholder="nubi_..."
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: "100%" }}>
              Connect Securely
            </button>
          </form>
        </div>
      </div>
    );
  }

  const unreadCount = notifications.filter((n) => !n.read).length;

  const navBadges: Partial<Record<NavSection, number>> = {
    rooms: rooms.length,
    agents: agents.length,
    integrations: providers.filter((p) => p.enabled && p.lastStatus === "ready").length || undefined,
    governance: pendingPerms.length || undefined,
  };

  const openPersonal = async (text = "", sendNow = false) => {
    if (opening) {
      if (sendNow) throw new Error(pt ? "Aguarde o envio atual terminar." : "Please wait for the current send to finish.");
      return;
    }
    setOpening(true);
    let receiptConfirmed = false;
    let unsubReceipt: (() => void) | null = null;
    try {
      const room = await ensurePersonalRoom(sendNow && !hasReadyProvider);
      await refreshCoreState();
      if (text && !sendNow) {
        setFirstMessage({ room: room.id, text });
        setPersonalDraft({ room: room.id, text });
        setNav("personal");
        return;
      }
      if (text && sendNow) {
        let resolveReceipt: (() => void) | null = null;
        const receiptPromise = new Promise<void>((resolve) => {
          resolveReceipt = resolve;
        });
        const markConfirmed = (gid?: string | null) => {
          if (receiptConfirmed) return;
          receiptConfirmed = true;
          if (gid) {
            setActiveGoalId(gid);
            activeGoalIdRef.current = gid;
          }
          setPersonalDraft(undefined);
          setActivePlan(null);
          setBrowserActivity(null);
          setTerminalLines([]);
          setLiveSteps([]);
          setTurnError(null);
          setTurnPhase("started");
          setNav("workspaceView");
          resolveReceipt?.();
        };
        unsubReceipt = subscribeNubiEvents((ev) => {
          if (ev.topic === "room.message" && ev.payload) {
            const msg = ev.payload as { roomId?: string; senderKind?: string; metadataJson?: string };
            if (msg.roomId === room.id && msg.senderKind === "user") {
              let gid: string | null = null;
              try {
                gid = (JSON.parse(msg.metadataJson || "{}") as { goalId?: string }).goalId ?? null;
              } catch {
                gid = null;
              }
              markConfirmed(gid);
            }
          } else if (ev.topic === "agent.turn" && ev.payload) {
            const tEv = ev.payload as AgentTurnPayload;
            if (tEv.roomId === room.id && tEv.phase === "started") {
              markConfirmed(tEv.goalId ?? null);
            }
          }
        });
        const rpcPromise = nubiRpc("send_room_message", { roomId: room.id, content: text }).then(
          () => {
            markConfirmed();
          },
        );
        // Prevent unhandled rejections if the RPC fails after receipt already unlocked the composer.
        rpcPromise.catch((err) => {
          if (!receiptConfirmed) return;
          const formatted = formatUserError(err, pt);
          setTurnError({ message: String(err), errorCode: null });
          setTurnPhase("failed");
          pushToast(formatted, "error");
        });
        await Promise.race([receiptPromise, rpcPromise]);
      } else {
        setNav("personal");
      }
    } catch (err) {
      const formatted = formatUserError(err, pt);
      if (text) setPersonalDraft({ room: personalRef.current?.id ?? "__pending__", text });
      pushToast(formatted, "error");
      if (sendNow && !receiptConfirmed) {
        throw err;
      }
    } finally {
      unsubReceipt?.();
      setOpening(false);
    }
  };

  const activePersonalRoom = personal ?? null;
  const activeHomeRoom =
    (homeRoomId ? rooms.find((r) => r.id === homeRoomId) : null) ?? activePersonalRoom;
  const personalAgent =
    (activePersonalRoom?.agentIds?.[0]
      ? agents.find((a) => a.id === activePersonalRoom.agentIds[0])
      : undefined) ??
    agents.find((a) => a.name === "Nubi" && a.avatarVariant === "nubi-core") ??
    agents[0] ??
    null;
  const activeHomeAgent =
    (activeHomeRoom?.agentIds?.[0]
      ? agents.find((a) => a.id === activeHomeRoom.agentIds[0])
      : undefined) ?? personalAgent;
  const workspacePendingApprovals =
    activeHomeRoom && activeGoalId
      ? pendingPerms.filter(
          (p) =>
            p.status === "pending" &&
            p.roomId === activeHomeRoom.id &&
            p.goalId === activeGoalId &&
            (activeHomeRoom.agentIds.includes(p.agentId) ||
              (activeHomeAgent && p.agentId === activeHomeAgent.id)),
        )
      : [];
  const runningTasks = agents.filter((a) => a.status === "thinking" || a.status === "working").length;
  const tasksBadge = runningTasks + workspacePendingApprovals.length;

  const resetGoalViewState = () => {
    setActiveGoalId(null);
    activeGoalIdRef.current = null;
    setActivePlan(null);
    setBrowserActivity(null);
    setTerminalLines([]);
    setLiveSteps([]);
    setTurnError(null);
    setTurnPhase("idle");
  };

  const handleSelectHomeRoom = (roomId: string) => {
    setHomeRoomId(roomId);
    homeRoomIdRef.current = roomId;
    setActiveRoomId(roomId);
    resetGoalViewState();
    setRecentGoals([]);
    void refreshCoreState();
  };

  const handleCreateHomeConversation = async (input: {
    title: string;
    kind: "team" | "direct";
    goal: string;
    agentIds: string[];
  }) => {
    const created = await nubiRpc<ChatRoom>("create_room", input);
    await refreshCoreState();
    handleSelectHomeRoom(created.id);
    pushToast(pt ? `Conversa "${created.title}" criada.` : `Conversation "${created.title}" created.`, "success");
    return created;
  };

  const handleDeleteHomeConversation = async (roomId: string) => {
    try {
      await nubiRpc("delete_room", { roomId });
      if (homeRoomIdRef.current === roomId) {
        setHomeRoomId(null);
        homeRoomIdRef.current = null;
        resetGoalViewState();
        setRecentGoals([]);
      }
      await refreshCoreState();
      pushToast(pt ? "Conversa excluída." : "Conversation deleted.", "info");
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
    }
  };

  const sendToRoomFromHome = async (text: string) => {
    const targetRoom = activeHomeRoom;
    if (!targetRoom || targetRoom.id === personalRef.current?.id) {
      await openPersonal(text, true);
      return;
    }
    if (opening) {
      throw new Error(pt ? "Aguarde o envio atual terminar." : "Please wait for the current send to finish.");
    }
    setOpening(true);
    let receiptConfirmed = false;
    let unsubReceipt: (() => void) | null = null;
    try {
      let resolveReceipt: (() => void) | null = null;
      const receiptPromise = new Promise<void>((resolve) => {
        resolveReceipt = resolve;
      });
      const markConfirmed = (gid?: string | null) => {
        if (receiptConfirmed) return;
        receiptConfirmed = true;
        if (gid) {
          setActiveGoalId(gid);
          activeGoalIdRef.current = gid;
        }
        setActivePlan(null);
        setBrowserActivity(null);
        setTerminalLines([]);
        setLiveSteps([]);
        setTurnError(null);
        setTurnPhase("started");
        resolveReceipt?.();
      };
      unsubReceipt = subscribeNubiEvents((ev) => {
        if (ev.topic === "room.message" && ev.payload) {
          const msg = ev.payload as { roomId?: string; senderKind?: string; metadataJson?: string };
          if (msg.roomId === targetRoom.id && msg.senderKind === "user") {
            let gid: string | null = null;
            try {
              gid = (JSON.parse(msg.metadataJson || "{}") as { goalId?: string }).goalId ?? null;
            } catch {
              gid = null;
            }
            markConfirmed(gid);
          }
        } else if (ev.topic === "agent.turn" && ev.payload) {
          const tEv = ev.payload as AgentTurnPayload;
          if (tEv.roomId === targetRoom.id && tEv.phase === "started") {
            markConfirmed(tEv.goalId ?? null);
          }
        }
      });
      const rpcPromise = nubiRpc("send_room_message", { roomId: targetRoom.id, content: text }).then(
        () => markConfirmed(),
      );
      rpcPromise.catch((err) => {
        if (!receiptConfirmed) return;
        setTurnError({ message: String(err), errorCode: null });
        setTurnPhase("failed");
        pushToast(formatUserError(err, pt), "error");
      });
      await Promise.race([receiptPromise, rpcPromise]);
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
      if (!receiptConfirmed) throw err;
    } finally {
      unsubReceipt?.();
      setOpening(false);
    }
  };

  const handleHomeApprovePermission = async (
    id: string,
    approved: boolean,
    alwaysTool?: string,
  ) => {
    try {
      if (alwaysTool) {
        await nubiRpc("set_tool_grant", { tool: alwaysTool, decision: "allow" });
      }
      await nubiRpc("resolve_permission_request", { id, approved });
      await refreshCoreState();
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
    }
  };

  const handleHomePauseGoal = async (goalId?: string | null) => {
    if (!activeHomeRoom) return;
    try {
      await nubiRpc("pause_goal", {
        roomId: activeHomeRoom.id,
        ...(goalId ? { goalId } : {}),
      });
      setTurnPhase("paused");
      await refreshCoreState();
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
    }
  };

  const handleHomeResumeGoal = async (goalId?: string | null) => {
    if (!activeHomeRoom) return;
    try {
      await nubiRpc("resume_goal", goalId ? { id: goalId } : { roomId: activeHomeRoom.id });
      setTurnPhase("started");
      await refreshCoreState();
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
    }
  };

  const handleHomeCancelGoal = async (goalId?: string | null) => {
    if (!activeHomeRoom) return;
    try {
      await nubiRpc("cancel_turns", {
        roomId: activeHomeRoom.id,
        ...(goalId ? { goalId } : {}),
      });
      setTurnPhase("stopped");
      await refreshCoreState();
    } catch (err) {
      pushToast(formatUserError(err, pt), "error");
    }
  };

  const openCreatorWithPrompt = (prompt: string) => {
    setInitialCreatorPrompt(prompt);
    setNav("creator");
  };

  const handleTeamActivated = async (result: ActivateBlueprintResult) => {
    await refreshCoreState();
    setActiveRoomId(result.room.id);
    setNav("rooms");
  };

  const openChatWith = async (ag: AgentProfile) => {
    const existing = rooms.find(
      (r) => r.kind === "direct" && r.agentIds.length === 1 && r.agentIds[0] === ag.id,
    );
    if (existing) {
      setActiveRoomId(existing.id);
    } else {
      try {
        const created = await nubiRpc<ChatRoom>("create_room", {
          title: `${ag.name} (1:1)`,
          kind: "direct",
          goal: `Direct conversation with ${ag.name}`,
          agentIds: [ag.id],
        });
        await refreshCoreState();
        setActiveRoomId(created.id);
      } catch (err) {
        pushToast(String(err), "error");
        return;
      }
    }
    setNav("rooms");
  };

  const primaryDrawerItems = [
    { id: "personal", label: tr.nubi2.nav.home, icon: <Home size={16} /> },
    { id: "workspaceView", label: tr.nubi2.nav.tasks, icon: <ListChecks size={16} />, badge: tasksBadge || undefined },
    { id: "memoryView", label: tr.nubi2.nav.memory, icon: <Brain size={16} /> },
    { id: "routinesView", label: tr.nubi2.nav.routines, icon: <CalendarClock size={16} /> },
    { id: "settingsView", label: tr.nubi2.nav.settings, icon: <Settings size={16} /> },
  ];

  const advancedDrawerItems = NAV_ITEMS.map((item) => ({
    id: item.id,
    label: tr.nav[item.id],
    icon: <RoomIcon name={item.id} />,
    badge: navBadges[item.id],
  }));

  const teamProgressLabel =
    creatorState !== "describe" && nav !== "creator"
      ? creatorState === "generating"
        ? pt
          ? "Preparando equipe…"
          : "Preparing team…"
        : pt
          ? "Revisar equipe"
          : "Review team"
      : undefined;

  const isPowerSection =
    nav !== "personal" &&
    nav !== "workspaceView" &&
    nav !== "memoryView" &&
    nav !== "routinesView" &&
    nav !== "settingsView";

  const activeTaskLabel =
    (turnPhase === "started" || turnPhase === "paused" || pendingPerms.length > 0) &&
    activePersonalRoom?.goal
      ? activePersonalRoom.goal
      : null;

  const toggleNotifications = async () => {
    setShowNotifDrawer((v) => !v);
    if (unreadCount > 0) {
      await nubiRpc("mark_notifications_read");
      await refreshCoreState();
    }
  };

  return (
    <div className="app-shell nubi2-shell">
      <a className="skip-link" href="#main-content">
        {pt ? "Pular para o conteúdo principal" : "Skip to main content"}
      </a>

      <StudioDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        pt={pt}
        slogan={tr.slogan}
        activeNav={nav}
        primaryItems={primaryDrawerItems}
        advancedItems={advancedDrawerItems}
        advancedExpanded={advanced}
        onToggleAdvanced={() => setAdvanced((v) => !v)}
        onSelect={(id) => {
          setEditFromHome(undefined);
          setNav(id as ShellRoute);
        }}
        teamProgressLabel={teamProgressLabel}
        onOpenCreator={() => setNav("creator")}
        sysSnap={sysSnap}
        locale={locale}
        theme={theme}
        unreadCount={unreadCount}
        onToggleLocale={() => setLocale(locale === "pt-BR" ? "en" : "pt-BR")}
        onToggleTheme={() => setTheme(theme === "light" ? "dark" : "light")}
        onToggleNotifications={() => void toggleNotifications()}
      />

      <aside className="nubi2-sidebar" aria-label={pt ? "Menu Nubi" : "Nubi navigation"}>
        <div className="nubi2-brand-row">
          <button
            type="button"
            className="nubi2-brand-btn"
            onClick={() => setNav("personal")}
          >
            <span className="nubi2-brand-cloud" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <path
                  d="M8.2 20.5h11.3a4.6 4.6 0 0 0 .8-9.13A6.2 6.2 0 0 0 8.5 9.8a4.7 4.7 0 0 0-.3 10.7Z"
                  fill="url(#nubi-cloud-grad)"
                />
                <circle cx="11.5" cy="15.2" r="1.15" fill="#3B1D5E" />
                <circle cx="16.5" cy="15.2" r="1.15" fill="#3B1D5E" />
                <path
                  d="M12.7 17.5c.75.7 1.85.7 2.6 0"
                  stroke="#3B1D5E"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                />
                <defs>
                  <linearGradient id="nubi-cloud-grad" x1="4" y1="6" x2="24" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#F5EEFF" />
                    <stop offset="1" stopColor="#C9AEFF" />
                  </linearGradient>
                </defs>
              </svg>
            </span>
            <span className="nubi2-brand-copy">
              <strong className="nubi2-brand-name">Nubi</strong>
              <span className="nubi2-brand-by">{tr.nubi2.brandBy}</span>
            </span>
          </button>

          <button
            type="button"
            className="nubi2-menu-btn"
            data-testid="btn-studio-menu"
            aria-label={tr.sanctuary.menuOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <Menu size={16} aria-hidden="true" />
          </button>
        </div>

        <nav className="nubi2-nav" aria-label={pt ? "Navegação principal" : "Primary navigation"}>
          <button
            type="button"
            data-testid="nav-home"
            className={`nubi2-nav-item ${nav === "personal" ? "is-active" : ""}`}
            aria-current={nav === "personal" ? "page" : undefined}
            onClick={() => setNav("personal")}
          >
            <span className="nubi2-nav-left">
              <Home size={17} aria-hidden="true" />
              <span>{tr.nubi2.nav.home}</span>
            </span>
          </button>

          <button
            type="button"
            data-testid="nav-workspace-view"
            className={`nubi2-nav-item ${nav === "workspaceView" ? "is-active" : ""}`}
            aria-current={nav === "workspaceView" ? "page" : undefined}
            onClick={() => setNav("workspaceView")}
          >
            <span className="nubi2-nav-left">
              <ListChecks size={17} aria-hidden="true" />
              <span>{tr.nubi2.nav.tasks}</span>
            </span>
            {tasksBadge > 0 && <span className="nubi2-nav-badge">{tasksBadge}</span>}
          </button>

          <button
            type="button"
            data-testid="nav-memory-view"
            className={`nubi2-nav-item ${nav === "memoryView" ? "is-active" : ""}`}
            aria-current={nav === "memoryView" ? "page" : undefined}
            onClick={() => setNav("memoryView")}
          >
            <span className="nubi2-nav-left">
              <Brain size={17} aria-hidden="true" />
              <span>{tr.nubi2.nav.memory}</span>
            </span>
          </button>

          <button
            type="button"
            data-testid="nav-routines-view"
            className={`nubi2-nav-item ${nav === "routinesView" ? "is-active" : ""}`}
            aria-current={nav === "routinesView" ? "page" : undefined}
            onClick={() => setNav("routinesView")}
          >
            <span className="nubi2-nav-left">
              <CalendarClock size={17} aria-hidden="true" />
              <span>{tr.nubi2.nav.routines}</span>
            </span>
          </button>
        </nav>

        <div className="nubi2-sidebar-foot">
          <div className="nubi2-rail-divider" aria-hidden="true" />

          <button
            type="button"
            data-testid="nav-settings-view"
            className={`nubi2-nav-item ${nav === "settingsView" ? "is-active" : ""}`}
            aria-current={nav === "settingsView" ? "page" : undefined}
            onClick={() => {
              setSettingsInitialTab("companion");
              setNav("settingsView");
            }}
          >
            <span className="nubi2-nav-left">
              <Settings size={17} aria-hidden="true" />
              <span>{tr.nubi2.nav.settings}</span>
            </span>
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              className="nubi2-nav-item nubi2-notif-item"
              onClick={() => void toggleNotifications()}
              aria-label={tr.chat.notifications}
            >
              <span className="nubi2-nav-left">
                <Bell size={16} aria-hidden="true" />
                <span>{tr.chat.notifications}</span>
              </span>
              <span className="nubi2-nav-badge">{unreadCount}</span>
            </button>
          )}
        </div>
      </aside>

      <main id="main-content" tabIndex={-1} className="nubi2-main">
        {connectionError && nav === "personal" && (
          <div className="nubi2-conn-banner" role="alert">
            <span>{connectionError}</span>
            <button type="button" className="btn btn-sm btn-soft" onClick={() => void refreshCoreState()}>
              {pt ? "Tentar novamente" : "Retry"}
            </button>
          </div>
        )}

        {showNotifDrawer && (
          <div className="card card-static drawer" role="dialog" aria-label={tr.chat.notifications}>
            <div className="drawer-head">
              <strong>{tr.chat.notifications}</strong>
              <button
                className="btn btn-sm btn-icon btn-plain"
                onClick={() => setShowNotifDrawer(false)}
                aria-label={tr.actions.cancel}
              >
                <X size={14} />
              </button>
            </div>
            {notifications.length === 0 ? (
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>{tr.chat.noNotifications}</div>
            ) : (
              notifications.map((nf) => (
                <div key={nf.id} className="drawer-item">
                  <div style={{ fontWeight: 700 }}>{nf.title}</div>
                  <div style={{ color: "var(--text-secondary)" }}>{nf.body}</div>
                </div>
              ))
            )}
          </div>
        )}

        {isPowerSection && (
          <header className="nubi2-adv-topbar">
            <div className="nubi2-adv-topbar-left">
              <button
                type="button"
                className="btn btn-sm btn-soft"
                onClick={() => setNav("personal")}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                {tr.nubi2.nav.home}
              </button>
              <strong>{tr.nav[nav as NavSection]}</strong>
            </div>
            {runningTasks > 0 && (
              <span className="badge badge-lavender badge-status is-busy" role="status">
                {runningTasks} {locale === "pt-BR" ? "trabalhando" : "working"}
              </span>
            )}
          </header>
        )}

        <div className="content-scroll creator-host" hidden={nav !== "creator"}>
          <AgentCreatorPanel
            onStepChange={setCreatorState}
            locale={locale}
            providers={providers}
            initialPrompt={initialCreatorPrompt}
            onClearInitialPrompt={() => setInitialCreatorPrompt("")}
            onTeamActivated={handleTeamActivated}
            onOpenProviders={() => setNav("integrations")}
            onNotify={pushToast}
          />
        </div>

        {nav === "personal" && (
          <NubiHomePanel
            locale={locale}
            hasReadyProvider={hasReadyProvider}
            providers={providers}
            agentId={activeHomeAgent?.id ?? null}
            roomId={activeHomeRoom?.id ?? null}
            rooms={rooms}
            agents={agents}
            personalRoomId={activePersonalRoom?.id ?? null}
            selectedRoomId={activeHomeRoom?.id ?? null}
            activeTaskLabel={activeTaskLabel}
            activeGoalId={activeGoalId}
            recentGoals={recentGoals}
            activePlan={activePlan}
            liveSteps={liveSteps}
            turnPhase={turnPhase}
            turnError={turnError}
            pendingApprovals={workspacePendingApprovals}
            recentFiles={recentFiles}
            onOpenActiveTask={() => setNav("workspaceView")}
            onSelectHomeRoom={handleSelectHomeRoom}
            onCreateConversation={handleCreateHomeConversation}
            onDeleteConversation={handleDeleteHomeConversation}
            onApprovePermission={handleHomeApprovePermission}
            onPauseGoal={handleHomePauseGoal}
            onResumeGoal={handleHomeResumeGoal}
            onCancelGoal={handleHomeCancelGoal}
            onSubmitGoal={(text) => sendToRoomFromHome(text)}
            onDraftChange={(text) =>
              setPersonalDraft({ room: activeHomeRoom?.id ?? "__pending__", text })
            }
            onConnected={refreshCoreState}
            onOpenAdvancedProviders={() => {
              setSettingsInitialTab("connection");
              setNav("settingsView");
            }}
            onTypingChange={setTyping}
            onNotify={pushToast}
            initialDraft={personalDraft?.text ?? ""}
          />
        )}

        {nav === "workspaceView" && (
          <NubiWorkspacePanel
            locale={locale}
            hasReadyProvider={hasReadyProvider}
            room={activeHomeRoom}
            agent={activeHomeAgent}
            activeGoalId={activeGoalId}
            pausedGoals={pausedGoals}
            recentGoals={recentGoals}
            agents={agents}
            turnError={turnError}
            activePlan={activePlan}
            browserActivity={browserActivity}
            terminalLines={terminalLines}
            liveSteps={liveSteps}
            pendingApprovals={workspacePendingApprovals}
            fallbackFiles={recentFiles}
            turnPhase={turnPhase}
            onRefreshCore={refreshCoreState}
            onSendGuidance={(text) => sendToRoomFromHome(text)}
            onNewTask={() => {
              resetGoalViewState();
              setNav("personal");
            }}
            onSelectPausedGoal={(gid) => {
              setActiveGoalId(gid);
              activeGoalIdRef.current = gid;
              setTurnError(null);
            }}
            onOpenProviders={() => setNav("integrations")}
            onNotify={pushToast}
            onTypingChange={setTyping}
          />
        )}

        {nav === "memoryView" && (
          <MemorySanctuaryPanel
            locale={locale}
            agentId={personalAgent?.id ?? null}
            fallbackMemories={recentMemories}
            onNotify={pushToast}
          />
        )}

        {nav === "routinesView" && (
          <RoutinesSanctuaryPanel
            locale={locale}
            agentId={personalAgent?.id ?? null}
            roomId={activePersonalRoom?.id ?? null}
            fallbackSchedules={recentSchedules}
            onRefreshCore={refreshCoreState}
            onOpenFullAutomations={(target) => {
              setRoutinesTarget(target ?? null);
              setNav("automation");
            }}
            onNotify={pushToast}
          />
        )}

        {nav === "settingsView" && (
          <SettingsHubPanel
            key={settingsInitialTab}
            locale={locale}
            theme={theme}
            palette={palette}
            accentColor={paletteAccent}
            providers={providers}
            hasReadyProvider={hasReadyProvider}
            appearance={appearance}
            onAppearanceChange={setAppearance}
            onThemeChange={setTheme}
            onPaletteChange={setPalette}
            onLocaleChange={setLocale}
            onRefresh={refreshCoreState}
            onOpenAdvancedSection={(sec) => setNav(sec as NavSection)}
            onNotify={pushToast}
            initialTab={settingsInitialTab}
          />
        )}

        {nav === "rooms" && (
          <ChatRoomsPanel
            key="rooms"
            personal={false}
            pendingSetup={false}
            hasReadyProvider={hasReadyProvider}
            providers={providers}
            activePlan={activePlan}
            dark={theme === "dark"}
            accentColor={paletteAccent}
            onConnected={refreshCoreState}
            onWakeSend={(text) => openPersonal(text, true)}
            savedDraft=""
            onSaveDraft={() => {}}
            onOpenPersonal={() => setNav("personal")}
            onOpenRooms={() => setNav("rooms")}
            initialDraft={firstMessage}
            onDraftLoaded={() => setFirstMessage(undefined)}
            locale={locale}
            rooms={rooms}
            activeRoomId={activeRoomId}
            personalRoomId={personal?.id ?? null}
            agents={agents}
            onSelectRoom={setActiveRoomId}
            onRefreshRooms={refreshCoreState}
            onNotify={pushToast}
            onOpenProviders={() => setNav("integrations")}
            onTypingChange={setTyping}
          />
        )}

        {isPowerSection && nav !== "creator" && nav !== "rooms" && (
          <div className="content-scroll" ref={scrollRef}>
            {nav === "overview" && (
              <LauncherPanel
                setup={setup}
                onSetup={setSetup}
                onFirstChat={async (answer) => {
                  setSetup(undefined);
                  await openPersonal(answer);
                }}
                liveRooms={liveRooms}
                onEdit={(a) => {
                  setEditFromHome(a);
                  setNav("agents");
                }}
                locale={locale}
                tr={tr}
                agents={agents}
                providers={providers}
                rooms={rooms}
                tokenSummary={tokenSummary}
                pendingPerms={pendingPerms}
                pulse={pulse}
                typing={typing}
                onOpenRooms={(roomId) => {
                  if (roomId) setActiveRoomId(roomId);
                  setNav("rooms");
                }}
                onOpenProviders={() => setNav("integrations")}
                onOpenTasks={() => setNav("tasks")}
                onOpenAutomations={() => setNav("automation")}
                onPersonal={(text) => openPersonal(text, true)}
                onOpenCreatorWithPrompt={openCreatorWithPrompt}
                onOpenChatWithAgent={openChatWith}
              />
            )}

            {nav === "agents" && (
              <AgentsPanel
                initialEdit={editFromHome}
                locale={locale}
                agents={agents}
                providers={providers}
                onCreateAgent={async (input: CreateAgentInput) => {
                  await nubiRpc("create_agent", input as unknown as Record<string, unknown>);
                  await refreshCoreState();
                  pushToast(tr.toasts.agentCreated(input.name), "success");
                }}
                onUpdateAgent={async (id, input) => {
                  await nubiRpc("update_agent", { id, input });
                  await refreshCoreState();
                }}
                onDeleteAgent={async (id) => {
                  await nubiRpc("delete_agent", { id });
                  await refreshCoreState();
                }}
                onStartDirectChat={openChatWith}
                onOpenCreator={() => setNav("creator")}
                onNotify={pushToast}
              />
            )}

            {nav === "tasks" && (
              <TasksParallelPanel
                locale={locale}
                agents={agents}
                rooms={rooms}
                onNotify={pushToast}
              />
            )}

            {nav === "integrations" && (
              <ProvidersPanel
                locale={locale}
                providers={providers}
                onRefresh={refreshCoreState}
                onNotify={pushToast}
              />
            )}

            {nav === "mcpSkills" && <McpSkillsPluginsPanel locale={locale} onNotify={pushToast} />}

            {nav === "workspace" && (
              <WorkspaceAndGitHubPanel locale={locale} agents={agents} onNotify={pushToast} />
            )}

            {nav === "terminal" && <IntegratedTerminalPanel locale={locale} agents={agents} />}

            {nav === "browser" && (
              <IntegratedBrowserPanel locale={locale} agents={agents} onNotify={pushToast} />
            )}

            {nav === "automation" && (
              <AutomationsPanel
                locale={locale}
                agents={agents}
                rooms={rooms}
                providers={providers}
                initialTab={routinesTarget?.tab}
                initialWorkflowId={routinesTarget?.workflowId ?? null}
                onClearInitialSelection={() => setRoutinesTarget(null)}
                onRefreshCore={refreshCoreState}
                onOpenCreatorWithPrompt={openCreatorWithPrompt}
                onNotify={pushToast}
              />
            )}

            {nav === "governance" && <GovernanceAndAuditPanel locale={locale} />}

            {nav === "remote" && <RemoteAccessPanel locale={locale} onNotify={pushToast} />}
          </div>
        )}
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((item) => (
            <div
              key={item.id}
              className={`toast-item ${item.kind === "error" ? "is-error" : item.kind === "success" ? "is-success" : ""}`}
            >
              <span className="toast-icon" aria-hidden="true">
                {item.kind === "error" ? (
                  <AlertCircle size={15} />
                ) : item.kind === "success" ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <Sparkles size={15} />
                )}
              </span>
              <span>{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default App;
