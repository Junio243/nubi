import React, { useEffect, useState } from "react";
import {
  AgentProfile,
  ChatRoom,
  CreateAgentInput,
  NotificationItem,
  PermissionRequest,
  ProviderConfig,
  SystemSnapshot,
  TokenUsageSummary,
} from "./types/nubi";
import {
  getRemoteConfig,
  isTauriDesktop,
  nubiRpc,
  saveRemoteCredentials,
  subscribeNubiEvents,
} from "./api/bridge";
import { Locale, t } from "./i18n/translations";
import { NubiMascot } from "./components/NubiMascot";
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
  LayoutDashboard,
  MessageSquare,
  Users,
  GitFork,
  Cpu,
  Puzzle,
  FolderGit2,
  Terminal,
  Globe,
  CalendarClock,
  ShieldCheck,
  Radio,
  Sun,
  Moon,
  Bell,
  Languages,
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
    return saved === "dark" ? "dark" : "light";
  });
  const [nav, setNav] = useState<NavSection>("overview");

  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>("room-hq");
  const [tokenSummary, setTokenSummary] = useState<TokenUsageSummary | null>(null);
  const [pendingPerms, setPendingPerms] = useState<PermissionRequest[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [sysSnap, setSysSnap] = useState<SystemSnapshot | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: number; text: string }>>([]);

  // Remote auth gate when opened in a standalone browser against Nubi Remote Gateway
  const [needsRemoteLogin, setNeedsRemoteLogin] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState(getRemoteConfig().baseUrl);
  const [remoteTokenInput, setRemoteTokenInput] = useState(getRemoteConfig().token);

  const tr = t(locale);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("nubi_theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("nubi_locale", locale);
  }, [locale]);

  const pushToast = (text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 4200);
  };

  const refreshCoreState = async () => {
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
      if (rm.length > 0 && !rm.some((r) => r.id === activeRoomId)) {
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
  };

  useEffect(() => {
    refreshCoreState();
    const unsubscribe = subscribeNubiEvents(() => {
      refreshCoreState();
    });
    return () => unsubscribe();
  }, []);

  const handleRemoteLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    saveRemoteCredentials(remoteUrlInput, remoteTokenInput);
    await refreshCoreState();
  };

  if (needsRemoteLogin) {
    return (
      <div
        style={{
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <div className="card" style={{ maxWidth: 430, width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
            <NubiMascot size={54} mood="happy" />
            <div>
              <h2 style={{ margin: 0 }}>Nubi Remote Gateway</h2>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>{tr.slogan}</div>
            </div>
          </div>
          <form onSubmit={handleRemoteLogin}>
            <div className="form-group">
              <label className="form-label">Gateway URL</label>
              <input
                className="input"
                value={remoteUrlInput}
                onChange={(e) => setRemoteUrlInput(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Bearer Access Token</label>
              <input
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

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: "overview", label: tr.nav.overview, icon: <LayoutDashboard size={16} /> },
    { id: "rooms", label: tr.nav.rooms, icon: <MessageSquare size={16} />, badge: rooms.length },
    { id: "agents", label: tr.nav.agents, icon: <Users size={16} />, badge: agents.length },
    { id: "tasks", label: tr.nav.tasks, icon: <GitFork size={16} /> },
    { id: "integrations", label: tr.nav.integrations, icon: <Cpu size={16} />, badge: providers.length },
    { id: "mcpSkills", label: tr.nav.mcpSkills, icon: <Puzzle size={16} /> },
    { id: "workspace", label: tr.nav.workspace, icon: <FolderGit2 size={16} /> },
    { id: "terminal", label: tr.nav.terminal, icon: <Terminal size={16} /> },
    { id: "browser", label: tr.nav.browser, icon: <Globe size={16} /> },
    { id: "automation", label: tr.nav.automation, icon: <CalendarClock size={16} /> },
    {
      id: "governance",
      label: tr.nav.governance,
      icon: <ShieldCheck size={16} />,
      badge: pendingPerms.length || undefined,
    },
    { id: "remote", label: tr.nav.remote, icon: <Radio size={16} /> },
  ];

  return (
    <div className="app-shell">
      {/* Left Minimalist Pastel Sidebar */}
      <aside className="sidebar">
        <div className="brand-card">
          <NubiMascot size={46} mood="happy" />
          <div>
            <h1 className="brand-title">Nubi</h1>
            <p className="brand-slogan">{tr.slogan}</p>
          </div>
        </div>

        <div className="nav-list" role="navigation" aria-label="Nubi Main Navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              data-testid={`nav-${item.id}`}
              className={`nav-btn ${nav === item.id ? "active" : ""}`}
              onClick={() => setNav(item.id)}
            >
              <span className="nav-btn-left">
                {item.icon}
                <span className="nav-btn-text">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span className="badge badge-lavender">{item.badge}</span>
              )}
            </button>
          ))}
        </div>

        <div style={{ marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--border-subtle)" }}>
          {sysSnap && (
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", padding: "0 6px" }}>
              <div>
                {sysSnap.osName} ({sysSnap.arch})
              </div>
              <div>
                Engine RAM: <strong>{sysSnap.processMemoryMb} MB</strong> · No GPU req.
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-title-group">
            <h2 className="topbar-title">
              {navItems.find((i) => i.id === nav)?.label || "Nubi"}
            </h2>
            <span className="topbar-subtitle">Apache-2.0 · Tauri 2 + Rust + SQLite</span>
          </div>

          <div className="topbar-actions">
            <button
              className="btn btn-sm"
              data-testid="btn-toggle-locale"
              onClick={() => setLocale(locale === "pt-BR" ? "en" : "pt-BR")}
              title="Switch Language (PT-BR / EN)"
            >
              <Languages size={14} />
              {locale}
            </button>

            <button
              className="btn btn-sm"
              data-testid="btn-toggle-theme"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              title={theme === "light" ? tr.actions.themeDark : tr.actions.themeLight}
            >
              {theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
              {theme === "light" ? tr.actions.themeDark : tr.actions.themeLight}
            </button>

            <button
              className="btn btn-sm"
              onClick={async () => {
                setShowNotifDrawer((v) => !v);
                if (unreadCount > 0) {
                  await nubiRpc("mark_notifications_read");
                  await refreshCoreState();
                }
              }}
              aria-label="Notifications"
            >
              <Bell size={14} />
              {unreadCount > 0 && <span className="badge badge-rose">{unreadCount}</span>}
            </button>
          </div>
        </header>

        {showNotifDrawer && (
          <div
            className="card"
            style={{
              position: "fixed",
              top: 64,
              right: 22,
              width: 340,
              maxHeight: 380,
              overflowY: "auto",
              zIndex: 90,
              boxShadow: "var(--shadow-lg)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <strong>{locale === "pt-BR" ? "Notificações" : "Notifications"}</strong>
              <button className="btn btn-sm" onClick={() => setShowNotifDrawer(false)}>
                ×
              </button>
            </div>
            {notifications.length === 0 ? (
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                {locale === "pt-BR" ? "Sem novas notificações." : "All caught up."}
              </div>
            ) : (
              notifications.map((nf) => (
                <div
                  key={nf.id}
                  style={{
                    padding: "8px 0",
                    borderBottom: "1px solid var(--border-subtle)",
                    fontSize: "0.8rem",
                  }}
                >
                  <div style={{ fontWeight: 650 }}>{nf.title}</div>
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
          />
        ) : (
          <div className="content-scroll">
            {nav === "overview" && (
              <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
                {/* Hero Banner with Mascot */}
                <div
                  className="card"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 20,
                    background:
                      "linear-gradient(135deg, var(--accent-lavender-soft), var(--accent-sky-soft))",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                    <NubiMascot size={76} mood="happy" />
                    <div>
                      <h2 style={{ margin: 0, fontSize: "1.35rem" }}>
                        Nubi — {tr.slogan}
                      </h2>
                      <p
                        style={{
                          margin: "6px 0 0",
                          fontSize: "0.88rem",
                          color: "var(--text-secondary)",
                          maxWidth: 620,
                        }}
                      >
                        {locale === "pt-BR"
                          ? "Orquestre agentes personalizados com memória contextual FTS5, execução paralela, espaços isolados, protocolos ACP/MCP e 12 integrações oficiais."
                          : "Orchestrate personalized AI agents with persistent FTS5 memory, parallel execution, isolated workspaces, ACP/MCP protocols, and 12 official integrations."}
                      </p>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button className="btn btn-primary" onClick={() => setNav("rooms")}>
                      <MessageSquare size={15} />
                      {locale === "pt-BR" ? "Abrir Sala da Equipe" : "Open Team Room"}
                    </button>
                    <button className="btn" onClick={() => setNav("integrations")}>
                      {locale === "pt-BR" ? "Conectar IA" : "Connect AI"}
                    </button>
                  </div>
                </div>

                {/* Live Metrics */}
                <div className="grid-stats">
                  <div className="card">
                    <div style={{ fontSize: "0.77rem", color: "var(--text-muted)" }}>
                      {tr.labels.activeAgents}
                    </div>
                    <div style={{ fontSize: "1.6rem", fontWeight: 750, marginTop: 4 }}>
                      {agents.length}
                    </div>
                  </div>
                  <div className="card">
                    <div style={{ fontSize: "0.77rem", color: "var(--text-muted)" }}>
                      {tr.labels.configuredProviders}
                    </div>
                    <div style={{ fontSize: "1.6rem", fontWeight: 750, marginTop: 4 }}>
                      {providers.filter((p) => p.lastStatus === "ready" || p.hasSecret).length} /{" "}
                      {providers.length}
                    </div>
                  </div>
                  <div className="card">
                    <div style={{ fontSize: "0.77rem", color: "var(--text-muted)" }}>
                      {tr.labels.totalTokens}
                    </div>
                    <div style={{ fontSize: "1.6rem", fontWeight: 750, marginTop: 4 }}>
                      {(tokenSummary?.totalTokens ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="card">
                    <div style={{ fontSize: "0.77rem", color: "var(--text-muted)" }}>
                      {tr.labels.pendingApprovals}
                    </div>
                    <div style={{ fontSize: "1.6rem", fontWeight: 750, marginTop: 4 }}>
                      {pendingPerms.length}
                    </div>
                  </div>
                </div>

                {/* Quick Agent Team Strip */}
                <div>
                  <h3 style={{ margin: "0 0 12px", fontSize: "1rem" }}>
                    {locale === "pt-BR" ? "Equipe Pronta para Colaborar" : "Team Ready to Collaborate"}
                  </h3>
                  <div className="grid-2">
                    {agents.map((ag) => (
                      <div
                        key={ag.id}
                        className="card"
                        style={{ display: "flex", alignItems: "center", gap: 14 }}
                      >
                        <NubiMascot
                          size={50}
                          variant={ag.avatarVariant}
                          accentColor={ag.accentColor}
                          mood={ag.mood}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700 }}>{ag.name}</div>
                          <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                            {ag.role}
                          </div>
                          <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", marginTop: 2 }}>
                            {ag.providerId} · {ag.model}
                          </div>
                        </div>
                        <button
                          className="btn btn-sm btn-soft"
                          onClick={() => {
                            setNav("rooms");
                          }}
                        >
                          Chat
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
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
                  pushToast(
                    locale === "pt-BR"
                      ? `Agente ${input.name} criado com workspace isolado!`
                      : `Created agent ${input.name} with isolated workspace!`
                  );
                }}
                onUpdateAgent={async (id, input) => {
                  await nubiRpc("update_agent", { id, input });
                  await refreshCoreState();
                }}
                onDeleteAgent={async (id) => {
                  await nubiRpc("delete_agent", { id });
                  await refreshCoreState();
                }}
                onStartDirectChat={async (ag) => {
                  const existing = rooms.find(
                    (r) => r.kind === "direct" && r.agentIds.length === 1 && r.agentIds[0] === ag.id
                  );
                  if (existing) {
                    setActiveRoomId(existing.id);
                  } else {
                    const created = await nubiRpc<ChatRoom>("create_room", {
                      title: `${ag.name} (1:1)`,
                      kind: "direct",
                      goal: `Direct conversation with ${ag.name}`,
                      agentIds: [ag.id],
                    });
                    await refreshCoreState();
                    setActiveRoomId(created.id);
                  }
                  setNav("rooms");
                }}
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
            <div key={item.id} className="toast-item animate-in">
              {item.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default App;
