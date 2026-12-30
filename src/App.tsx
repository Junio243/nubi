import React, { useCallback, useEffect, useRef, useState } from "react";
import { AgentProfile, ActivateBlueprintResult, ChatRoom, CreateAgentInput, NotificationItem, PermissionRequest, ProviderConfig, SystemSnapshot, Notify, TokenUsageSummary } from "./types/nubi";
import {
  AgentTurnPayload, AgentStatusPayload,
  getRemoteConfig,
  isEvent,
  isTauriDesktop,
  nubiRpc,
  saveRemoteCredentials,
  subscribeNubiEvents,
} from "./api/bridge";
import { Locale, t } from "./i18n/translations";
import { NubiMascot } from "./components/NubiMascot";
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
  BookHeart, CalendarDays, Home, Settings, SquareCheck, 
  AlertCircle,
  Bell,
  CheckCircle2,
  Languages,
  Moon,
  Sparkles,
  Sun,
  X,
} from "lucide-react";

type PaletteId = "lavender" | "peach" | "mint" | "berry";

const PALETTE_SWATCHES: ReadonlyArray<{ id: PaletteId; color: string }> = [
  { id: "lavender", color: "#8B76F6" },
  { id: "peach", color: "#F59376" },
  { id: "mint", color: "#4BC29F" },
  { id: "berry", color: "#EC6D98" },
];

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

const glyphs: Record<NavSection, string> = {
  overview:"M3 11Q1 10 5 7L10 3Q12 1 14 3L21 9Q23 11 21 12V18Q21 21 18 21H6Q3 21 3 18Z M9 21V16Q12 12 15 16V21",
  agents:"M4 11Q4 6 12 6T20 11V16Q20 20 12 20T4 16Z M12 6V2M10 2H14M8 12V13M16 12V13M10 16Q12 18 14 16M1 12V15M23 12V15",
  rooms:"M4 16Q-2 3 12 3T21 16Q18 20 10 19L4 22Z M8 10V11M16 10V11M10 13Q12 15 14 13",
  creator:"M13 2Q14 9 21 10Q14 11 13 18Q12 11 5 10Q12 9 13 2ZM5 15V21M2 18H8M20 3V5",
  automation:"M4 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6M4 9V13Q4 16 7 16H10M10 16Q13 16 14 10T21 7M10 16L15 20H21M19 4L22 7L19 10M19 17L22 20L19 23",
  tasks:"M7 5H5Q3 5 3 8V18Q3 21 6 21H18Q21 21 21 18V8Q21 5 18 5H17M8 3H16V7H8ZM8 14L11 17L16 11",
  integrations:"M8 7V3M16 7V3M5 7H19V11Q19 17 12 17T5 11ZM12 17V21M9 11V12M15 11V12",
  mcpSkills:"M4 4L12 2L20 4V19L12 22L4 19ZM4 7L12 10L20 7M12 10V22M16 14L18 13",
  workspace:"M2 7Q2 4 5 4H10L13 7H19Q22 7 22 10V17Q22 20 19 20H5Q2 20 2 17ZM7 12V13M17 12V13M10 15Q12 17 14 15",
  terminal:"M6 4H18Q22 4 22 8V16Q22 20 18 20H6Q2 20 2 16V8Q2 4 6 4ZM7 9L10 12L7 15M13 15H17",
  browser:"M12 2a10 10 0 1 0 .01 0M2 12H22M12 2C6 6 6 18 12 22C18 18 18 6 12 2",
  governance:"M12 2L21 6Q22 17 12 22Q2 17 3 6ZM8 12L11 15L16 9",
  remote:"M3 9Q12 1 21 9M6 13Q12 8 18 13M9 17Q12 14 15 17M12 20V21",
};
function RoomIcon({name}:{name:NavSection}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" fillOpacity=".14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]}/></svg>;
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
  const [liveRooms, setLiveRooms] = useState<Record<string,string>>({});
  const [editFromHome, setEditFromHome] = useState<AgentProfile>();
  const [nav, setNav] = useState<NavSection | "personal">("personal");
  const pt = locale === "pt-BR";
  const [advanced, setAdvanced] = useState(false);
  const [requestedHome, setRequestedHome] = useState(false);
  const [memoryOpened, setMemoryOpened] = useState(false);
  const [toolOwner, setToolOwner] = useState<string>();
  const [personal, setPersonal] = useState<ChatRoom | null>();
  const [connectionError, setConnectionError] = useState("");
  const [opening, setOpening] = useState(false);
  const [creatorState, setCreatorState] = useState<"describe" | "generating" | "review">("describe");
  const [personalDraft, setPersonalDraft] = useState<{room: string; text: string}>();
  const [initialCreatorPrompt, setInitialCreatorPrompt] = useState<string>("");
  // Each section starts at its top: a page should not open where the previous one was scrolled.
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
  // Mascot reactions: the last turn result, and whether the user is writing in a chat.
  const [pulse, setPulse] = useState<TurnPulse | null>(null);
  const [typing, setTyping] = useState(false);

  // Remote auth gate when opened in a standalone browser against Nubi Remote Gateway
  const [needsRemoteLogin, setNeedsRemoteLogin] = useState(() => !isTauriDesktop() && !getRemoteConfig().token);
  const [loginError, setLoginError] = useState("");
  const [remoteUrlInput, setRemoteUrlInput] = useState(getRemoteConfig().baseUrl);
  const [remoteTokenInput, setRemoteTokenInput] = useState(getRemoteConfig().token);

  const tr = t(locale);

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

  const pushToast: Notify = useCallback((text, kind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 4600);
  }, []);

  const refreshCoreState = useCallback(async () => {
    try {
      const [ag, pr, rm, tk, pm, nf, sn, home] = await Promise.all([
        nubiRpc<AgentProfile[]>("list_agents"),
        nubiRpc<ProviderConfig[]>("list_providers"),
        nubiRpc<ChatRoom[]>("list_rooms"),
        nubiRpc<TokenUsageSummary>("get_token_usage"),
        nubiRpc<PermissionRequest[]>("list_permission_requests"),
        nubiRpc<NotificationItem[]>("list_notifications"),
        nubiRpc<SystemSnapshot>("get_system_snapshot"),
        nubiRpc<ChatRoom | null>("personal_room", { existingOnly: true }),
      ]);
      setNeedsRemoteLogin(false);
      setPersonal(home);
      setConnectionError("");
      setAgents(ag);
      setProviders(pr);
      setRooms(rm);
      const current = activeRoomIdRef.current;
      if (rm.length > 0 && !rm.some((r) => r.id === current)) {
        setActiveRoomId(rm[0].id);
      }
      setTokenSummary(tk);
      setPendingPerms(pm.filter((p) => p.status === "pending"));
      setNotifications(nf);
      setSysSnap(sn);
    } catch (err) {
      setConnectionError(String(err));
      if (!isTauriDesktop() && (String(err).includes("REMOTE_UNAUTHORIZED") || err instanceof TypeError)) {
        setNeedsRemoteLogin(true);
      }
    }
  }, []);

  useEffect(() => {
    if (needsRemoteLogin) return;
    refreshCoreState();
    // The core emits a burst of events per turn; refresh state once things settle instead of
    // once per event. Streamed text (`agent.delta`) is drawn by the chat itself.
    let timer: number | null = null;
    const scheduleRefresh = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void refreshCoreState();
      }, 180);
    };
    const unsubscribe = subscribeNubiEvents((ev) => {
      const turn = isEvent<AgentTurnPayload>(ev, "agent.turn");
      if (turn) {
        setPulse({ agentId: turn.agentId, phase: turn.phase, at: Date.now() });
        if (turn.phase !== "started") scheduleRefresh();
        return;
      }
      if (["agent.delta", "browser.frame", "terminal.output", "pty.output"].includes(ev.topic)) return;
      const phase = isEvent<AgentStatusPayload>(ev, "agent.status");
      if (phase) {
        setLiveRooms(previous => {
          const next = {...previous};
          if (phase.roomId && phase.status !== "idle") next[phase.agentId] = phase.roomId;
          else delete next[phase.agentId];
          return next;
        });
        setAgents(list => list.map(a => a.id === phase.agentId ? {...a, status: phase.status, mood: phase.mood as AgentProfile["mood"]} : a));
        return;
      }
      scheduleRefresh();
    });
    return () => {
      unsubscribe();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [refreshCoreState, needsRemoteLogin]);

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
      setLoginError(locale.startsWith("pt") ? "Confira o endereço, a origem permitida e o token." : "Check the gateway address, allowed origin and token.");
    }
  };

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
                onChange={(e) => { e.target.setCustomValidity(""); setRemoteUrlInput(e.target.value); setRemoteTokenInput(""); }}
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
    integrations: providers.filter(p=>p.enabled && p.lastStatus === "ready").length || undefined,
    governance: pendingPerms.length || undefined,
  };

  const openPersonal = async (text = "", sendNow = false) => {
    if (opening) return;
    setOpening(true);
    try {
      const room = await nubiRpc<ChatRoom>("personal_room");
      await refreshCoreState();
      setPersonal(room);
      setRequestedHome(false);
      setActiveRoomId(room.id);
      if (text && !sendNow) setFirstMessage({room: room.id, text});
      setNav("personal");
      if (text && sendNow) await nubiRpc("send_room_message", {roomId: room.id, content: text});
    } catch (err) {
      if (text && personal) setPersonalDraft({room:personal.id, text});
      pushToast(String(err), "error");
    } finally {
      setOpening(false);
    }
  };
  const homeLabel = pt ? "Conversar com Nubi" : "Chat with Nubi";
  const firstRun = personal === null && !agents.length;
  function renderItem(item: {id: NavSection}) {

    const badge = navBadges[item.id];
    const label = item.id === "integrations" ? (pt ? "Conexão de IA" : "AI connection")
      : item.id === "tasks" ? (pt ? "Tarefas" : "Tasks")
      : item.id === "automation" ? (pt ? "Rotinas" : "Routines") : tr.nav[item.id];
    return (
      <button
        key={item.id}
        data-testid={`nav-${item.id}`}
        className={`nav-btn ${nav === item.id ? "active" : ""}`}
        title={label} aria-label={label}
        aria-current={nav === item.id ? "page" : undefined}
        onClick={() => {setMemoryOpened(false); setToolOwner(undefined); setEditFromHome(undefined); setNav(item.id)}}
      >
        <span className="nav-btn-left">
          {item.id==="tasks"?<SquareCheck/>:item.id==="automation"?<CalendarDays/>:<RoomIcon name={item.id}/>}
          <span className="nav-btn-text">{label}</span>
        </span>
        {badge !== undefined && <span className="badge badge-lavender">{badge}</span>}
      </button>
    );
  }

  const runningTasks = agents.filter((a) => a.status === "thinking" || a.status === "working").length;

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
      (r) => r.kind === "direct" && r.agentIds.length === 1 && r.agentIds[0] === ag.id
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

  return (
    <div className={`app-shell nubi-shell ${nav==="personal"?"on-personal":""} ${advanced?"settings-open":""}`}>
      <aside className="sidebar">
        <div className="nubi-signature">
          <svg viewBox="0 0 110 68" fill="none" aria-hidden="true">
            <path d="M32 63C13 63 4 54 4 42C4 31 13 22 26 22C33 8 42 4 56 4C69 4 80 12 83 21C96 19 106 28 106 40C106 59 85 63 55 63Z"
              stroke="currentColor" strokeWidth="6.6" strokeLinejoin="round" />
            <g fill="var(--plum)"><circle cx="40" cy="40" r="3.4"/><circle cx="70" cy="40" r="3.4"/></g>
            <path d="M51 45Q55 50 60 45" stroke="var(--plum)" strokeWidth="3.5" strokeLinecap="round"/>
          </svg>
          <h1 className="brand-title">Nubi</h1><span className="brand-by">by Alxia</span>
        </div>

        <nav className="nav-list" aria-label="Nubi Main Navigation">
          <button type="button" className={`nav-btn ${nav === "personal" ? "active" : ""}`}
            data-testid="nav-personal" aria-current={nav === "personal" ? "page" : undefined}
            aria-label={pt?"Início":"Home"} title={pt?"Início":"Home"} onClick={() => {setMemoryOpened(false);setRequestedHome(true);setNav("personal");}}>
            <span className="nav-btn-left"><Home/><span className="nav-btn-text">{pt?"Início":"Home"}</span></span>
          </button>
          {creatorState !== "describe" && nav !== "creator" && <button className="btn btn-soft" data-testid="team-progress" onClick={()=>setNav("creator")}>
            {creatorState === "generating" ? (pt ? "Preparando equipe…" : "Preparing team…") : (pt ? "Revisar equipe" : "Review team")}
          </button>}
          {renderItem({id:"tasks"})}
          <button type="button" className={`nav-btn ${nav==="rooms"&&memoryOpened?"active":""}`}
            aria-label={pt?"Memória":"Memory"} title={pt?"Memória":"Memory"} data-testid="nav-memory"
            onClick={()=>{if(personal)setActiveRoomId(personal.id);setMemoryOpened(true);setNav("rooms");}}>
            <span className="nav-btn-left"><BookHeart/><span className="nav-btn-text">{pt?"Memória":"Memory"}</span></span>
          </button>
          {renderItem({id:"automation"})}
          <div className="side-quick">
            {NAV_ITEMS.filter(item => ["overview","rooms","integrations"].includes(item.id)).map(renderItem)}
            {unreadCount>0&&<button type="button" className="nav-btn" title={tr.chat.notifications} aria-label={tr.chat.notifications} onClick={()=>setShowNotifDrawer(true)}><Bell size={18}/><b>{unreadCount}</b></button>}
          </div>
          <button type="button" data-testid="advanced-toggle" className="nav-btn advanced-toggle"
            aria-expanded={advanced} title={pt?"Ajustes e opções avançadas":"Settings and advanced options"} onClick={() => setAdvanced(!advanced)}>
            <span className="nav-btn-left"><Settings/><span className="nav-btn-text">{pt?"Ajustes":"Settings"}</span></span>
          </button>
          {advanced&&<div className="extra-navigation">
            {NAV_ITEMS.filter(item => !["overview","rooms","integrations","tasks","automation"].includes(item.id)).map(renderItem)}
          </div>}
        </nav>

        {advanced&&<div className="sidebar-foot">
          {sysSnap && (
            <>
              <div>
                {sysSnap.osName} ({sysSnap.arch})
              </div>
              <div>
                RAM: <strong>{sysSnap.processMemoryMb} MB</strong>
              </div>
            </>
          )}
        </div>}
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-title-group">
            <h2 className="topbar-title">{nav === "personal" ? homeLabel : tr.nav[nav] || "Nubi"}</h2>
            {runningTasks > 0 && (
              <span className="badge badge-lavender badge-status is-busy" role="status">
                {runningTasks} {locale === "pt-BR" ? "trabalhando" : "working"}
              </span>
            )}
          </div>

          <div className="topbar-actions">
            <div className="palette-switcher" role="group" aria-label={tr.palettes.label}>
              {PALETTE_SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  className="palette-dot"
                  data-testid={`palette-${sw.id}`}
                  style={{ background: sw.color }}
                  aria-pressed={palette === sw.id}
                  aria-label={tr.palettes[sw.id]}
                  title={tr.palettes[sw.id]}
                  onClick={() => setPalette(sw.id)}
                />
              ))}
            </div>

            <button
              className="btn btn-sm"
              data-testid="btn-toggle-locale"
              onClick={() => setLocale(locale === "pt-BR" ? "en" : "pt-BR")}
              title="Switch Language (PT-BR / EN)"
              aria-label="Switch language"
            >
              <Languages size={14} />
              {locale}
            </button>

            <button
              className="btn btn-sm"
              data-testid="btn-toggle-theme"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              title={theme === "light" ? tr.actions.themeDark : tr.actions.themeLight}
              aria-label={theme === "light" ? tr.actions.themeDark : tr.actions.themeLight}
            >
              {theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
              {theme === "light" ? tr.actions.themeDark : tr.actions.themeLight}
            </button>

            <button
              className="btn btn-sm btn-icon"
              onClick={async () => {
                setShowNotifDrawer((v) => !v);
                if (unreadCount > 0) {
                  await nubiRpc("mark_notifications_read");
                  await refreshCoreState();
                }
              }}
              aria-label={tr.chat.notifications}
              title={tr.chat.notifications}
            >
              <Bell size={14} />
              {unreadCount > 0 && <span className="badge badge-rose">{unreadCount}</span>}
            </button>
          </div>
        </header>

        {showNotifDrawer && (
          <div className="card card-static drawer" role="dialog" aria-label={tr.chat.notifications}>
            <div className="drawer-head">
              <strong>{tr.chat.notifications}</strong>
              <button className="btn btn-sm btn-icon btn-plain" onClick={() => setShowNotifDrawer(false)} aria-label={tr.actions.cancel}>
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
        {nav === "creator" ? null : nav === "personal" && personal === undefined ? (
          <div className="empty-state" role="status">
            {connectionError || (pt ? "Abrindo conversa…" : "Opening chat…")}
            {connectionError && <button className="btn btn-soft" onClick={refreshCoreState}>{pt ? "Tentar novamente" : "Retry"}</button>}
          </div>
        ) : nav === "personal" && !firstRun && !personal ? (
          <div className="empty-state" style={{margin:"auto"}}>
            <NubiMascot size={108} mood="happy" label="Nubi"/>
            <strong>{pt ? "Vamos abrir sua conversa pessoal?" : "Start your personal chat?"}</strong>
            <p>{pt ? "Sua equipe e suas salas continuam em Conversas & Salas." : "Your existing rooms stay in Chats & Rooms."}</p>
            {providers.some(p=>p.enabled && (p.lastStatus==="ready" || p.hasSecret))
              ? <button className="btn btn-primary" disabled={opening} onClick={()=>openPersonal()}>{homeLabel}</button>
              : <button className="btn btn-primary" onClick={()=>setNav("integrations")}>{pt ? "Conectar IA" : "Connect AI"}</button>}
          </div>
        ) : nav === "rooms" || (nav === "personal" && personal) ? (
          <ChatRoomsPanel
            key={nav==="rooms"&&memoryOpened?"memory":nav}
            requestedHome={requestedHome}
            closeHome={()=>setRequestedHome(false)}
            memoryOpened={nav==="rooms"&&memoryOpened}
            openTool={(tool,agentId)=>{setToolOwner(agentId);setNav(tool);}}
            personal={nav === "personal"}
            savedDraft={personal && personalDraft?.room === personal.id ? personalDraft.text : ""}
            onSaveDraft={text=>{ if(personal) setPersonalDraft({room:personal.id,text}); }}
            onOpenPersonal={()=>setNav("personal")}
            onOpenRooms={()=>{ setMemoryOpened(false); if (personal) setActiveRoomId(personal.id); setNav("rooms"); }}
            initialDraft={firstMessage}
            onDraftLoaded={() => setFirstMessage(undefined)}
            locale={locale}
            rooms={nav === "personal" && personal ? [personal] : rooms}
            activeRoomId={nav === "personal" && personal ? personal.id : activeRoomId}
            agents={agents}
            onSelectRoom={setActiveRoomId}
            onRefreshRooms={refreshCoreState}
            onNotify={pushToast}
            onOpenProviders={() => setNav("integrations")}
            onTypingChange={setTyping}
          />
        ) : (
          <div className="content-scroll" ref={scrollRef}>
            {(nav === "overview" || nav === "personal") && (
              <LauncherPanel
                setup={setup}
                onSetup={setSetup}
                onFirstChat={async answer => { setSetup(undefined); await openPersonal(answer); }}
                liveRooms={liveRooms}
                onEdit={a=>{setEditFromHome(a); setNav("agents")}}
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
                onPersonal={text=>openPersonal(text,true)}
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

            {nav === "mcpSkills" && (
              <McpSkillsPluginsPanel locale={locale} onNotify={pushToast} />
            )}

            {nav === "workspace" && (
              <WorkspaceAndGitHubPanel
                preferredId={toolOwner}
                locale={locale}
                agents={agents}
                onNotify={pushToast}
              />
            )}

            {nav === "terminal" && (
              <IntegratedTerminalPanel preferredId={toolOwner} locale={locale} agents={agents} />
            )}

            {nav === "browser" && (
              <IntegratedBrowserPanel preferredId={toolOwner} locale={locale} agents={agents} onNotify={pushToast} />
            )}

            {nav === "automation" && (
              <AutomationsPanel
                locale={locale}
                agents={agents}
                rooms={rooms}
                providers={providers}
                onRefreshCore={refreshCoreState}
                onOpenCreatorWithPrompt={openCreatorWithPrompt}
                onNotify={pushToast}
              />
            )}

            {nav === "governance" && <GovernanceAndAuditPanel locale={locale} />}

            {nav === "remote" && (
              <RemoteAccessPanel locale={locale} onNotify={pushToast} />
            )}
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
