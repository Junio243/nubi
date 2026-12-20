import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AgentProfile,
  ChatRoom,
  CreateAgentInput,
  NotificationItem,
  PermissionRequest,
  ProviderConfig,
  SystemSnapshot,
  Notify,
  TokenUsageSummary,
} from "./types/nubi";
import {
  AgentTurnPayload,
  getRemoteConfig,
  isEvent,
  isTauriDesktop,
  nubiRpc,
  saveRemoteCredentials,
  subscribeNubiEvents,
} from "./api/bridge";
import { Locale, t } from "./i18n/translations";
import { AgentAvatar, HeroCard, SidebarBrand } from "./components/MascotWidgets";
import { NubiMascot } from "./components/NubiMascot";
import { TurnPulse } from "./hooks/useAppMood";
import { AgentsPanel } from "./components/AgentsPanel";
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
  AutomationAndComputerPanel,
  GovernanceAndAuditPanel,
  RemoteAccessPanel,
} from "./components/AutomationAndGovernancePanels";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Cpu,
  CalendarClock,
  FolderGit2,
  GitFork,
  Globe,
  KeyRound,
  Languages,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Puzzle,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Users,
  X,
} from "lucide-react";

type NavSection =
  | "overview"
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

const NAV_ITEMS: Array<{ id: NavSection; icon: React.ReactNode }> = [
  { id: "overview", icon: <LayoutDashboard size={16} /> },
  { id: "rooms", icon: <MessageSquare size={16} /> },
  { id: "agents", icon: <Users size={16} /> },
  { id: "tasks", icon: <GitFork size={16} /> },
  { id: "integrations", icon: <Cpu size={16} /> },
  { id: "mcpSkills", icon: <Puzzle size={16} /> },
  { id: "workspace", icon: <FolderGit2 size={16} /> },
  { id: "terminal", icon: <Terminal size={16} /> },
  { id: "browser", icon: <Globe size={16} /> },
  { id: "automation", icon: <CalendarClock size={16} /> },
  { id: "governance", icon: <ShieldCheck size={16} /> },
  { id: "remote", icon: <Radio size={16} /> },
];

const TEAM_BUSY: Record<string, "thinking" | "working" | "waiting_approval" | "idle"> = {
  thinking: "thinking",
  working: "working",
  waiting_approval: "waiting_approval",
};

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
  const [nav, setNav] = useState<NavSection>("overview");
  // Each section starts at its top: a page should not open where the previous one was scrolled.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [nav]);

  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>("room-hq");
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
  const [needsRemoteLogin, setNeedsRemoteLogin] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState(getRemoteConfig().baseUrl);
  const [remoteTokenInput, setRemoteTokenInput] = useState(getRemoteConfig().token);

  const tr = t(locale);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.setAttribute("lang", locale);
    localStorage.setItem("nubi_theme", theme);
  }, [theme, locale]);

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
      const [ag, pr, rm, tk, pm, nf, sn] = await Promise.all([
        nubiRpc<AgentProfile[]>("list_agents"),
        nubiRpc<ProviderConfig[]>("list_providers"),
        nubiRpc<ChatRoom[]>("list_rooms"),
        nubiRpc<TokenUsageSummary>("get_token_usage"),
        nubiRpc<PermissionRequest[]>("list_permission_requests"),
        nubiRpc<NotificationItem[]>("list_notifications"),
        nubiRpc<SystemSnapshot>("get_system_snapshot"),
      ]);
      setNeedsRemoteLogin(false);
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
      if (String(err).includes("REMOTE_UNAUTHORIZED") && !isTauriDesktop()) {
        setNeedsRemoteLogin(true);
      }
    }
  }, []);

  useEffect(() => {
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
        setPulse({ phase: turn.phase, at: Date.now() });
        if (turn.phase !== "started") scheduleRefresh();
        return;
      }
      if (ev.topic === "agent.delta" || ev.topic === "agent.status") return;
      scheduleRefresh();
    });
    return () => {
      unsubscribe();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [refreshCoreState]);

  const handleRemoteLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    saveRemoteCredentials(remoteUrlInput, remoteTokenInput);
    await refreshCoreState();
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
            <div className="form-group">
              <label className="form-label" htmlFor="gateway-url">
                Gateway URL
              </label>
              <input
                id="gateway-url"
                className="input"
                value={remoteUrlInput}
                onChange={(e) => setRemoteUrlInput(e.target.value)}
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
    integrations: providers.length,
    governance: pendingPerms.length || undefined,
  };

  const connectedProviders = providers.filter((p) => p.lastStatus === "ready" || p.hasSecret).length;
  const runningTasks = agents.filter((a) => a.status === "thinking" || a.status === "working").length;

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

  const stats = [
    { label: tr.labels.activeAgents, value: String(agents.length), icon: <Users size={18} /> },
    {
      label: tr.labels.configuredProviders,
      value: `${connectedProviders} / ${providers.length}`,
      icon: <Cpu size={18} />,
      tile: "var(--accent-sky-soft)",
      color: "var(--accent-sky-text)",
    },
    {
      label: tr.labels.totalTokens,
      value: (tokenSummary?.totalTokens ?? 0).toLocaleString(locale),
      icon: <Sparkles size={18} />,
      tile: "var(--accent-mint-soft)",
      color: "var(--accent-mint-text)",
    },
    {
      label: tr.labels.pendingApprovals,
      value: String(pendingPerms.length),
      icon: <KeyRound size={18} />,
      tile: pendingPerms.length > 0 ? "var(--accent-amber-soft)" : "var(--accent-peach-soft)",
      color: pendingPerms.length > 0 ? "var(--accent-amber-text)" : "var(--accent-peach-text)",
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <SidebarBrand agents={agents} pulse={pulse} typing={typing} tr={tr} />

        <nav className="nav-list" aria-label="Nubi Main Navigation">
          {NAV_ITEMS.map((item) => {
            const badge = navBadges[item.id];
            return (
              <button
                key={item.id}
                data-testid={`nav-${item.id}`}
                className={`nav-btn ${nav === item.id ? "active" : ""}`}
                aria-current={nav === item.id ? "page" : undefined}
                onClick={() => setNav(item.id)}
              >
                <span className="nav-btn-left">
                  {item.icon}
                  <span className="nav-btn-text">{tr.nav[item.id]}</span>
                </span>
                {badge !== undefined && <span className="badge badge-lavender">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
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
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-title-group">
            <h2 className="topbar-title">{tr.nav[nav] || "Nubi"}</h2>
            {runningTasks > 0 && (
              <span className="badge badge-lavender badge-status is-busy" role="status">
                {runningTasks} {locale === "pt-BR" ? "trabalhando" : "working"}
              </span>
            )}
          </div>

          <div className="topbar-actions">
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

        {nav === "rooms" ? (
          <ChatRoomsPanel
            locale={locale}
            rooms={rooms}
            activeRoomId={activeRoomId}
            agents={agents}
            onSelectRoom={setActiveRoomId}
            onRefreshRooms={refreshCoreState}
            onNotify={pushToast}
            onOpenProviders={() => setNav("integrations")}
            onTypingChange={setTyping}
          />
        ) : (
          <div className="content-scroll" ref={scrollRef}>
            {nav === "overview" && (
              <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                <HeroCard
                  locale={locale}
                  tr={tr}
                  agents={agents}
                  providers={providers}
                  pulse={pulse}
                  typing={typing}
                  onOpenRooms={() => setNav("rooms")}
                  onOpenProviders={() => setNav("integrations")}
                />

                <div className="grid-stats">
                  {stats.map((stat) => (
                    <div key={stat.label} className="card card-static stat-card">
                      <span
                        className="stat-icon"
                        style={{ background: stat.tile, color: stat.color }}
                        aria-hidden="true"
                      >
                        {stat.icon}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="stat-label">{stat.label}</div>
                        <div className="stat-value">{stat.value}</div>
                      </div>
                    </div>
                  ))}
                </div>

                <section aria-labelledby="team-title">
                  <h3 id="team-title" className="section-title">
                    {tr.overview.teamTitle}
                  </h3>
                  <div className="grid-2">
                    {agents.map((ag) => {
                      const statusKey = TEAM_BUSY[ag.status] ?? "idle";
                      return (
                        <div
                          key={ag.id}
                          className="card agent-tile"
                          data-testid={`overview-agent-${ag.name}`}
                          style={{ "--tint": `${ag.accentColor}26` } as React.CSSProperties}
                        >
                          <AgentAvatar agent={ag} size={56} />
                          <div className="agent-tile-main">
                            <div className="agent-tile-name">
                              {ag.name}
                              <span className={`badge badge-status ${statusKey === "idle" ? "badge-mint" : "badge-lavender is-busy"}`}>
                                {tr.status[statusKey]}
                              </span>
                            </div>
                            <div className="agent-tile-role">{ag.role}</div>
                            <div className="agent-tile-meta">
                              {ag.providerId} · {ag.model}
                            </div>
                          </div>
                          <button className="btn btn-sm btn-soft" onClick={() => openChatWith(ag)}>
                            {tr.overview.chat}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {nav === "agents" && (
              <AgentsPanel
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
                locale={locale}
                agents={agents}
                onNotify={pushToast}
              />
            )}

            {nav === "terminal" && (
              <IntegratedTerminalPanel locale={locale} agents={agents} />
            )}

            {nav === "browser" && (
              <IntegratedBrowserPanel locale={locale} onNotify={pushToast} />
            )}

            {nav === "automation" && (
              <AutomationAndComputerPanel
                locale={locale}
                agents={agents}
                rooms={rooms}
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
