import React, { useEffect, useState } from "react";
import {
  AgentProfile,
  AgentTask,
  ChatRoom,
  PermissionRequest,
  ProviderConfig,
  TokenUsageSummary,
} from "../types/nubi";
import { nubiRpc } from "../api/bridge";
import { Locale, TranslationTable } from "../i18n/translations";
import { TurnPulse } from "../hooks/useAppMood";
import { CompanionRoom } from "./CompanionRoom";
import { FirstRunPanel } from "./FirstRunPanel";
import { HeroCard } from "./MascotWidgets";
import { NubiMascot, Species } from "./NubiMascot";
import {
  ArrowRight,
  Cpu,
  GitFork,
  KeyRound,
  MessageSquare,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";

interface LauncherPanelProps {
  setup?: { nickname: string; answer: string };
  onSetup?: (draft: { nickname: string; answer: string }) => void;
  onFirstChat?: (answer: string) => void;
  liveRooms: Record<string,string>;
  onEdit: (agent:AgentProfile) => void;
  locale: Locale;
  tr: TranslationTable;
  agents: AgentProfile[];
  providers: ProviderConfig[];
  rooms: ChatRoom[];
  tokenSummary: TokenUsageSummary | null;
  pendingPerms: PermissionRequest[];
  pulse: TurnPulse | null;
  typing: boolean;
  onOpenRooms: (roomId?: string) => void;
  onOpenProviders: () => void;
  onOpenTasks: () => void;
  onOpenAutomations: () => void;
  onPersonal: (text:string)=>void;
  onOpenCreatorWithPrompt: (prompt: string) => void;
  onOpenChatWithAgent: (agent: AgentProfile) => void;
}

export const LauncherPanel: React.FC<LauncherPanelProps> = ({
  setup, onSetup, onFirstChat,
  locale,
  tr,
  agents,
  providers,
  rooms,
  tokenSummary,
  pendingPerms,
  pulse,
  typing,
  onOpenRooms,
  onOpenProviders,
  onOpenTasks,
  onOpenAutomations,
  onPersonal,
  onOpenCreatorWithPrompt,
  onOpenChatWithAgent,
  onEdit,
  liveRooms,
}) => {
  const [quickPrompt, setQuickPrompt] = useState("");
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [homeMode, setHomeMode] = useState<"living" | "professional">(() => {
    try {
      return localStorage.getItem("nubi.home.mode") === "professional"
        ? "professional"
        : "living";
    } catch {
      return "living";
    }
  });

  useEffect(() => {
    let active = true;
    nubiRpc<AgentTask[]>("list_tasks")
      .then((res) => {
        if (active && Array.isArray(res)) setTasks(res.slice(0, 5));
      })
      .catch(() => {
        // Keep launcher resilient if task ledger is unavailable in isolated tests
      });
    return () => {
      active = false;
    };
  }, [agents.length, pulse?.at]);

  const connectedProviders = providers.filter((p) => p.lastStatus === "ready" || p.hasSecret).length;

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

  const templates: Array<{
    key: "ecommerce" | "content" | "study" | "ops";
    species: Species;
    color: string;
  }> = [
    { key: "ecommerce", species: "bunny", color: "#EC6D98" },
    { key: "content", species: "fox", color: "#F59376" },
    { key: "study", species: "pebble", color: "#66B2FF" },
    { key: "ops", species: "bear", color: "#4BC29F" },
  ];

  const submitQuickPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    onPersonal(quickPrompt.trim());
    setQuickPrompt("");
  };
  const designTeam = () => {
    if (!quickPrompt.trim()) {
      onOpenCreatorWithPrompt("");
      return;
    }
    onOpenCreatorWithPrompt(quickPrompt.trim());
    setQuickPrompt("");
  };

  // A brand-new install meets Nubi first. No ready-made teams, no empty dashboards.
  if (!agents.length) {
    return (
      <div className="animate-in home-layout">
        <FirstRunPanel
          setup={setup}
          onSetup={onSetup}
          locale={locale}
          tr={tr}
          providers={providers}
          onOpenProviders={onOpenProviders}
          onCreated={(agent, answer) => onFirstChat ? onFirstChat(answer) : onOpenChatWithAgent(agent)}
        />
      </div>
    );
  }

  return (
    <div className="animate-in home-layout" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* The room comes first. The design reference opens on the companion
          large and central, with the question and the composer directly under
          it; a greeting card above an illustration inverts that order and makes
          the product read as a dashboard. */}
      {!!agents.length && homeMode === "living" && (
        <CompanionRoom
          liveRooms={liveRooms}
          agents={agents}
          locale={locale}
          tr={tr}
          pulse={pulse}
          onEdit={onEdit}
          onChat={onOpenChatWithAgent}
          completedTasks={tasks.filter((task) => task.status === "completed").length}
        />
      )}
      {!!agents.length && homeMode === "professional" && (
        <section className="card card-static professional-roster" aria-label={locale === "pt-BR" ? "Equipe" : "Team"}>
          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              className="recent-row"
              onClick={() => onOpenChatWithAgent(agent)}
            >
              <div>
                <div style={{ fontWeight: 700 }}>{agent.name}</div>
                <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>{agent.role} · {agent.status}</div>
              </div>
            </button>
          ))}
        </section>
      )}

      <HeroCard
        locale={locale}
        tr={tr}
        agents={agents}
        providers={providers}
        pulse={pulse}
        typing={typing}
        onOpenRooms={() => onOpenRooms()}
        onOpenProviders={onOpenProviders}
      />

      {/* Instant natural-language team launcher */}
      <form className="launcher-quick-bar" onSubmit={submitQuickPrompt} data-testid="launcher-quick-bar">
        <Wand2 size={18} color="var(--accent-lavender-strong)" aria-hidden="true" />
        <input
          className="launcher-quick-input"
          data-testid="launcher-quick-input"
          value={quickPrompt}
          onChange={(e) => setQuickPrompt(e.target.value)}
          placeholder={locale==="pt-BR"?"O que posso fazer por você?":"What can I do for you?"}
          aria-label={tr.launcher.quickPlaceholder}
        />
        <button type="button" className="btn btn-soft" onClick={onOpenAutomations} data-testid="btn-launcher-automations">
          <Wand2 size={14} aria-hidden="true" />
          {tr.automations.quickFromLauncher}
        </button>
        <button type="button" onClick={designTeam} className="btn btn-soft" data-testid="btn-launcher-create">
          <Sparkles size={15} aria-hidden="true" />
          {tr.launcher.quickButton}
        </button>
        <button className="btn btn-primary" data-testid="ask-nubi" type="submit"><MessageSquare size={15}/>{locale==="pt-BR"?"Falar com Nubi":"Ask Nubi"}</button>
      </form>

      {!!agents.length && (
        <div className="home-mode-bar">
          <button
            type="button"
            className={"btn btn-sm" + (homeMode === "living" ? " btn-primary" : " btn-soft")}
            onClick={() => {
              setHomeMode("living");
              try { localStorage.setItem("nubi.home.mode", "living"); } catch { /* ignore */ }
            }}
          >
            {locale === "pt-BR" ? "Casa dos agentes" : "Agent home"}
          </button>
          <button
            type="button"
            className={"btn btn-sm" + (homeMode === "professional" ? " btn-primary" : " btn-soft")}
            onClick={() => {
              setHomeMode("professional");
              try { localStorage.setItem("nubi.home.mode", "professional"); } catch { /* ignore */ }
            }}
          >
            {locale === "pt-BR" ? "Modo profissional" : "Professional mode"}
          </button>
        </div>
      )}
      {/* Stats */}
      {!!agents.length && <div className="home-stats">
        {stats.map((stat) => (
          <div key={stat.label} className="home-stat">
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
      </div>}

      <section className="recent-grid">
        <div className="card card-static">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 className="section-title" style={{ margin: 0 }}>
              <MessageSquare size={15} color="var(--accent-lavender-strong)" aria-hidden="true" />
              {tr.launcher.recentRooms}
            </h3>
            <button className="btn btn-sm btn-plain" onClick={() => onOpenRooms()}>
              {tr.launcher.viewAllRooms}
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {rooms.slice(0, 4).map((room) => (
              <button
                key={room.id}
                type="button"
                className="recent-row"
                onClick={() => onOpenRooms(room.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: "0.85rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {room.title}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                    {room.kind === "team" ? tr.labels.groupChat : tr.labels.directChat} · {room.agentIds.length}
                  </div>
                </div>
                <ArrowRight size={14} color="var(--text-muted)" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>

        <div className="card card-static">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 className="section-title" style={{ margin: 0 }}>
              <GitFork size={15} color="var(--accent-lavender-strong)" aria-hidden="true" />
              {tr.launcher.recentTasks}
            </h3>
            <button className="btn btn-sm btn-plain" onClick={onOpenTasks}>
              {tr.launcher.viewAllTasks}
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
          {tasks.length === 0 ? (
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)", padding: "12px 0" }}>
              {tr.launcher.noTasks}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="recent-row"
                  onClick={onOpenTasks}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: "0.84rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {task.title}
                    </div>
                    <div style={{ fontSize: "0.73rem", color: "var(--text-muted)" }}>
                      @{task.assignedAgentName}
                    </div>
                  </div>
                  <span
                    className={`badge ${
                      task.status === "completed"
                        ? "badge-mint"
                        : task.status === "failed"
                          ? "badge-rose"
                          : "badge-lavender"
                    }`}
                  >
                    {tr.tasks.statuses[task.status] ?? task.status}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
      {/* Starter team templates */}
      <section aria-labelledby="launcher-templates-title">
        <div style={{ marginBottom: 10 }}>
          <h3 id="launcher-templates-title" className="section-title" style={{ marginBottom: 2 }}>
            <Sparkles size={16} color="var(--accent-lavender-strong)" aria-hidden="true" />
            {tr.launcher.templatesTitle}
          </h3>
          <div style={{ fontSize: "0.81rem", color: "var(--text-muted)" }}>
            {tr.launcher.templatesIntro}
          </div>
        </div>
        <div className="template-grid">
          {templates.map(({ key, species, color }) => {
            const tpl = tr.launcher.templates[key];
            return (
              <button
                key={key}
                type="button"
                className="template-card"
                data-testid={`launcher-template-${key}`}
                onClick={() => onOpenCreatorWithPrompt(tpl.prompt)}
              >
                <div className="template-card-head">
                  <NubiMascot size={42} variant={species} accentColor={color} animated={false} label="" />
                  <span className="template-card-title">{tpl.title}</span>
                </div>
                <span className="template-card-desc">{tpl.desc}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default LauncherPanel;
