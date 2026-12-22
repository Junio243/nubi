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
import { AgentAvatar, HeroCard } from "./MascotWidgets";
import { NubiMascot, Species } from "./NubiMascot";
import {
  ArrowRight,
  Cpu,
  GitFork,
  KeyRound,
  MessageSquare,
  Plug,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";

const TEAM_BUSY: Record<string, "thinking" | "working" | "waiting_approval" | "idle"> = {
  thinking: "thinking",
  working: "working",
  waiting_approval: "waiting_approval",
};

interface LauncherPanelProps {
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
  onOpenCreatorWithPrompt: (prompt: string) => void;
  onOpenChatWithAgent: (agent: AgentProfile) => void;
}

export const LauncherPanel: React.FC<LauncherPanelProps> = ({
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
  onOpenCreatorWithPrompt,
  onOpenChatWithAgent,
}) => {
  const [quickPrompt, setQuickPrompt] = useState("");
  const [tasks, setTasks] = useState<AgentTask[]>([]);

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
  }, [agents.length]);

  const connectedProviders = providers.filter((p) => p.lastStatus === "ready" || p.hasSecret).length;
  const busyAgents = agents.filter((a) => a.status === "thinking" || a.status === "working");
  const isCollaborating = busyAgents.length > 1;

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
    { key: "study", species: "owl", color: "#66B2FF" },
    { key: "ops", species: "bear", color: "#4BC29F" },
  ];

  const submitQuickPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPrompt.trim()) {
      onOpenCreatorWithPrompt("");
      return;
    }
    onOpenCreatorWithPrompt(quickPrompt.trim());
    setQuickPrompt("");
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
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
          placeholder={tr.launcher.quickPlaceholder}
          aria-label={tr.launcher.quickPlaceholder}
        />
        <button type="button" className="btn btn-soft" onClick={onOpenAutomations} data-testid="btn-launcher-automations">
          <Wand2 size={14} aria-hidden="true" />
          {tr.automations.quickFromLauncher}
        </button>
        <button type="submit" className="btn btn-primary" data-testid="btn-launcher-create">
          <Sparkles size={15} aria-hidden="true" />
          {tr.launcher.quickButton}
        </button>
      </form>

      {/* Friendly onboarding nudge when no provider is connected yet */}
      {connectedProviders === 0 && (
        <div className="onboarding-banner" role="region" aria-label={tr.launcher.onboardingTitle}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 240 }}>
            <NubiMascot size={54} variant="star" mood="curious" activity="curious" label="" />
            <div>
              <div style={{ fontWeight: 750, fontSize: "0.95rem" }}>{tr.launcher.onboardingTitle}</div>
              <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginTop: 2 }}>
                {tr.launcher.onboardingBody}
              </div>
            </div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={onOpenProviders}>
            <Plug size={14} aria-hidden="true" />
            {tr.launcher.onboardingAction}
          </button>
        </div>
      )}

      {/* Stats */}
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

      {/* Live team */}
      <section aria-labelledby="team-title">
        <h3 id="team-title" className="section-title">
          {busyAgents.length > 0 ? tr.launcher.liveTeam : tr.overview.teamTitle}
          {isCollaborating && (
            <span className="badge badge-lavender badge-status is-busy">
              {tr.launcher.collaboratingCount(busyAgents.length)}
            </span>
          )}
        </h3>
        <div className="grid-2">
          {agents.map((ag) => {
            const statusKey = TEAM_BUSY[ag.status] ?? "idle";
            const isBusy = ag.status === "thinking" || ag.status === "working";
            return (
              <div
                key={ag.id}
                className="card agent-tile"
                data-testid={`overview-agent-${ag.name}`}
                style={{ "--tint": `${ag.accentColor}26` } as React.CSSProperties}
              >
                <AgentAvatar
                  agent={ag}
                  size={56}
                  activity={isCollaborating && isBusy ? "collaborating" : undefined}
                />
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
                <button className="btn btn-sm btn-soft" onClick={() => onOpenChatWithAgent(ag)}>
                  {tr.overview.chat}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Recent conversations & tasks */}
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
    </div>
  );
};

export default LauncherPanel;
