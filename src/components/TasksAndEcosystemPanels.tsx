import React, { useEffect, useRef, useState } from "react";
import {
  AgentProfile,
  AgentTask,
  ChatRoom,
  McpServerConfig,
  Notify,
  PluginEntry,
  SkillEntry,
  SkillProposal,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import { AgentDeltaPayload, isEvent, nubiRpc, subscribeNubiEvents } from "../api/bridge";
import { AgentAvatar } from "./MascotWidgets";
import { NubiMascot } from "./NubiMascot";
import { SmartSetupBanner } from "./SmartSetupBanner";
import {
  CheckCircle2,
  GitFork,
  Plus,
  Puzzle,
  RefreshCw,
  Server,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";

interface TasksParallelPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  rooms: ChatRoom[];
  onNotify: Notify;
}

type TaskStatus = AgentTask["status"];

export const TasksParallelPanel: React.FC<TasksParallelPanelProps> = ({
  locale,
  agents,
  rooms,
  onNotify,
}) => {
  const tr = t(locale);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [roomId, setRoomId] = useState("");
  const [dispatching, setDispatching] = useState(false);
  // Answers as they stream in, by task id, until the saved task carries its output.
  const [liveOutput, setLiveOutput] = useState<Record<string, string>>({});
  const reloadTimer = useRef<number | null>(null);
  const [drafts, setDrafts] = useState<
    Array<{ agentId: string; title: string; instructions: string }>
  >(() =>
    agents.slice(0, 2).map((a, idx) => ({
      agentId: a.id,
      title:
        idx === 0
          ? locale === "pt-BR"
            ? "Revisão de arquitetura e módulos"
            : "Architecture & Module Review"
          : locale === "pt-BR"
            ? "Verificação de segurança e casos-limite"
            : "Security & Edge-Case Verification",
      instructions:
        idx === 0
          ? locale === "pt-BR"
            ? "Descreva os limites e as interfaces limpas de módulos para o sprint atual."
            : "Outline the clean module boundaries and interfaces for the current sprint."
          : locale === "pt-BR"
            ? "Audite o isolamento do workspace, as permissões e os caminhos de recuperação de falhas."
            : "Audit workspace isolation, permissions, and failure recovery paths.",
    }))
  );

  const loadTasks = async () => {
    try {
      setTasks(await nubiRpc<AgentTask[]>("list_tasks"));
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  // The dispatch call only returns when every task is done, so the ledger follows the
  // backend's own events instead: each phase change reloads it, each delta extends an answer.
  useEffect(() => {
    void loadTasks();
    const unsubscribe = subscribeNubiEvents((ev) => {
      const delta = isEvent<AgentDeltaPayload>(ev, "agent.delta");
      if (delta?.taskId) {
        const taskId = delta.taskId;
        setLiveOutput((prev) => {
          // A fresh attempt restarts the answer, so a shorter count means "begin again".
          const soFar = prev[taskId] ?? "";
          return { ...prev, [taskId]: delta.chars < soFar.length ? delta.text : soFar + delta.text };
        });
        return;
      }
      if (ev.topic !== "task.updated" && ev.topic !== "agent.status" && ev.topic !== "agent.turn") {
        return;
      }
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
      reloadTimer.current = window.setTimeout(() => {
        reloadTimer.current = null;
        void loadTasks();
      }, 350);
    });
    return () => {
      unsubscribe();
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agentsById = new Map(agents.map((a) => [a.id, a]));
  const working = tasks.filter((tk) => tk.status === "running" || tk.status === "queued");
  const showOutput = (tk: AgentTask) =>
    tk.output || (tk.status === "running" ? liveOutput[tk.id] : undefined);

  const addDraftRow = () => {
    setDrafts((prev) => [
      ...prev,
      {
        agentId: agents[prev.length % agents.length]?.id || agents[0]?.id || "",
        title: "",
        instructions: "",
      },
    ]);
  };

  const removeDraftRow = (idx: number) => {
    setDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleRunParallel = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = drafts.filter((d) => d.agentId && d.title.trim() && d.instructions.trim());
    if (valid.length === 0) return;
    setDispatching(true);
    try {
      const finished = nubiRpc<AgentTask[]>("dispatch_parallel_tasks", {
        roomId: roomId || null,
        items: valid,
      });
      // The tasks exist as soon as they are dispatched; show them long before they finish.
      window.setTimeout(() => void loadTasks(), 400);
      await finished;
      onNotify(tr.tasks.dispatched(valid.length), "success");
      await loadTasks();
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setDispatching(false);
    }
  };

  const handleStop = async () => {
    // Task turns live under their own scope, or under the room they post into.
    const scopes = [null, ...new Set(working.map((tk) => tk.roomId).filter(Boolean))];
    try {
      let stopped = 0;
      for (const scope of scopes) {
        const res = await nubiRpc<{ cancelled: number }>("cancel_turns", { roomId: scope });
        stopped += res.cancelled;
      }
      await loadTasks();
      if (stopped === 0) onNotify(locale === "pt-BR" ? "Nada em execução." : "Nothing was running.", "info");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const statusView = (status: TaskStatus) => ({
    label: tr.tasks.statuses[status],
    className:
      status === "completed"
        ? "badge-mint"
        : status === "failed"
          ? "badge-rose"
          : status === "awaiting_approval"
            ? "badge-amber"
            : "badge-lavender",
  });

  return (
    <div className="animate-in">
      <div className="page-head">
        <div>
          <h2>{tr.tasks.title}</h2>
          <p>{tr.tasks.intro}</p>
        </div>
        <button type="button" className="btn" onClick={addDraftRow}>
          <Plus size={15} />
          {tr.tasks.add}
        </button>
      </div>

      <div className="card card-static" style={{ marginBottom: 20 }}>
        {working.length > 0 && (
          <div
            className="typing-label"
            style={{ marginBottom: 12 }}
            role="status"
            data-testid="tasks-working"
          >
            <span className="typing-bubble" aria-hidden="true">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </span>
            {tr.tasks.working} ({working.length})
          </div>
        )}

        <form onSubmit={handleRunParallel}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
            {drafts.map((row, idx) => (
              <div
                key={idx}
                style={{
                  display: "grid",
                  gridTemplateColumns: "180px 220px 1fr auto",
                  gap: 8,
                  alignItems: "center",
                }}
              >
                <select
                  className="select"
                  aria-label={locale === "pt-BR" ? "Agente responsável" : "Assigned agent"}
                  value={row.agentId}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, agentId: e.target.value } : r))
                    )
                  }
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.providerId})
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  placeholder={tr.tasks.titleLabel}
                  value={row.title}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                    )
                  }
                />
                <input
                  className="input"
                  placeholder={tr.tasks.instructionsLabel}
                  value={row.instructions}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, instructions: e.target.value } : r))
                    )
                  }
                />
                {drafts.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-icon btn-danger"
                    title={tr.actions.delete}
                    aria-label={tr.actions.delete}
                    onClick={() => removeDraftRow(idx)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                {tr.tasks.postTo}
              </span>
              <select
                className="select"
                style={{ width: 220 }}
                aria-label={tr.tasks.postTo}
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
              >
                <option value="">{tr.tasks.ledgerOnly}</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {working.some((tk) => tk.status === "running") && (
                <button type="button" className="btn stop-btn" onClick={handleStop}>
                  <Square size={14} />
                  {tr.actions.stop}
                </button>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={dispatching}
                data-testid="btn-dispatch-parallel"
              >
                {dispatching ? (
                  <RefreshCw size={15} className="spin-soft" aria-hidden="true" />
                ) : (
                  <GitFork size={15} />
                )}
                {tr.actions.runParallel}
              </button>
            </div>
          </div>
        </form>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>
          {tr.tasks.ledger} ({tasks.length})
        </h3>
        <button className="btn btn-sm" onClick={() => void loadTasks()}>
          <RefreshCw size={13} />
          {tr.actions.refresh}
        </button>
      </div>

      {tasks.length === 0 && (
        <div className="empty-state">
          <NubiMascot size={88} mood="curious" animated={false} label={tr.mascot.label} />
          <div style={{ fontWeight: 650 }}>{tr.overview.tipReady}</div>
        </div>
      )}

      <div className="grid-2 task-ledger">
        {tasks.map((tk) => {
          const agent = agentsById.get(tk.assignedAgentId);
          const view = statusView(tk.status);
          const streaming = tk.status === "running" && !tk.output && Boolean(liveOutput[tk.id]);
          const output = showOutput(tk);
          return (
            <div
              key={tk.id}
              className={`card ${tk.status === "running" ? "" : "card-static"}`}
              data-testid={`task-card-${tk.id}`}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 8 }}>
                {agent ? (
                  <AgentAvatar agent={agent} size={40} />
                ) : (
                  <NubiMascot size={40} mood="sleepy" animated={false} label="" />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                    <strong>{tk.title}</strong>
                    <span className={`badge badge-status ${view.className}`}>{view.label}</span>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginTop: 3 }}>
                    {tk.assignedAgentName}
                    {tk.parallelGroup && ` · ${tr.tasks.group}: ${tk.parallelGroup}`}
                  </div>
                </div>
              </div>
              <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginBottom: 8 }}>
                {tk.instructions}
              </div>
              {output && (
                <div
                  style={{
                    padding: "10px",
                    borderRadius: "var(--radius-xs)",
                    background: "var(--bg-surface-subtle)",
                    fontSize: "0.79rem",
                    maxHeight: 160,
                    overflowY: "auto",
                    whiteSpace: "pre-wrap",
                  }}
                  data-testid={streaming ? `task-live-${tk.id}` : undefined}
                >
                  {output}
                  {streaming && <span className="caret" aria-hidden="true" />}
                </div>
              )}
              {streaming && (
                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: 4 }}>{tr.tasks.live}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface McpSkillsPluginsPanelProps {
  locale: Locale;
  onNotify: (msg: string) => void;
}

export const McpSkillsPluginsPanel: React.FC<McpSkillsPluginsPanelProps> = ({
  locale,
  onNotify,
}) => {
  const tr = t(locale);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [proposals, setProposals] = useState<SkillProposal[]>([]);
  const [plugins, setPlugins] = useState<PluginEntry[]>([]);

  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpTarget, setMcpTarget] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");

  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillInstr, setSkillInstr] = useState("");

  const [pluginName, setPluginName] = useState("");
  const [pluginDesc, setPluginDesc] = useState("");
  const [pluginEvent, setPluginEvent] = useState("on_message");
  const [pluginCmd, setPluginCmd] = useState("");

  const reloadAll = async () => {
    const [m, s, p, proposed] = await Promise.all([
      nubiRpc<McpServerConfig[]>("list_mcp_servers"),
      nubiRpc<SkillEntry[]>("list_skills"),
      nubiRpc<PluginEntry[]>("list_plugins"),
      nubiRpc<SkillProposal[]>("list_skill_proposals"),
    ]);
    setMcpServers(m);
    setSkills(s);
    setPlugins(p);
    setProposals(proposed);
  };

  useEffect(() => {
    reloadAll();
  }, []);

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpTarget.trim()) return;
    await nubiRpc("add_mcp_server", {
      name: mcpName.trim(),
      transport: mcpTransport,
      commandOrUrl: mcpTarget.trim(),
      args: mcpArgs
        .split(" ")
        .map((x) => x.trim())
        .filter(Boolean),
    });
    setMcpName("");
    setMcpTarget("");
    setMcpArgs("");
    await reloadAll();
  };

  const handleDiscoverMcp = async (id: string) => {
    try {
      const tools = await nubiRpc<unknown[]>("discover_mcp_server", { id });
      await reloadAll();
      onNotify(`Discovered ${tools.length} MCP tools via JSON-RPC`);
    } catch (err) {
      await reloadAll();
      onNotify(String(err));
    }
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim() || !skillInstr.trim()) return;
    await nubiRpc("create_skill", {
      name: skillName.trim(),
      description: skillDesc.trim() || skillName.trim(),
      instructions: skillInstr.trim(),
      tags: ["custom"],
    });
    setSkillName("");
    setSkillDesc("");
    setSkillInstr("");
    await reloadAll();
  };

  const handleRegisterPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pluginName.trim() || !pluginCmd.trim()) return;
    await nubiRpc("register_plugin", {
      name: pluginName.trim(),
      version: "1.0.0",
      description: pluginDesc.trim() || pluginName.trim(),
      hookEvent: pluginEvent,
      entrypointCommand: pluginCmd.trim(),
      permissions: ["hook_events"],
    });
    setPluginName("");
    setPluginDesc("");
    setPluginCmd("");
    await reloadAll();
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <SmartSetupBanner
        mode="ecosystem"
        locale={locale}
        onRefresh={reloadAll}
        onNotify={(msg, kind) => onNotify(kind === "error" ? `Error: ${msg}` : msg)}
      />

      {/* 1. MCP Servers */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Server size={18} color="var(--accent-lavender)" />
          {locale === "pt-BR" ? "Servidores MCP (Model Context Protocol)" : "MCP Servers (Model Context Protocol)"}
        </h3>
        <form
          onSubmit={handleAddMcp}
          style={{
            display: "grid",
            gridTemplateColumns: "160px 110px 1fr 1fr auto",
            gap: 8,
            marginBottom: 14,
          }}
        >
          <input
            className="input"
            placeholder="Server name"
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
          />
          <select
            className="select"
            value={mcpTransport}
            onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
          >
            <option value="stdio">stdio</option>
            <option value="http">http</option>
          </select>
          <input
            className="input"
            placeholder={mcpTransport === "stdio" ? "npx" : "http://127.0.0.1:8080/mcp"}
            value={mcpTarget}
            onChange={(e) => setMcpTarget(e.target.value)}
          />
          <input
            className="input"
            placeholder="Args (e.g. -y @modelcontextprotocol/server-filesystem .)"
            value={mcpArgs}
            onChange={(e) => setMcpArgs(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Plus size={15} />
          </button>
        </form>

        {mcpServers.length === 0 ? (
          <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            {locale === "pt-BR"
              ? "Adicione qualquer servidor MCP compatível com stdio ou HTTP JSON-RPC 2.0 para descobrir ferramentas."
              : "Connect any stdio or HTTP JSON-RPC 2.0 MCP server to discover and expose tools to your agents."}
          </div>
        ) : (
          <div className="grid-2">
            {mcpServers.map((s) => (
              <div key={s.id} className="card" style={{ background: "var(--bg-surface-subtle)" }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <strong>{s.name}</strong>
                  <span className="badge badge-sky">
                    {s.transport} · {s.lastStatus}
                  </span>
                </div>
                <div style={{ fontSize: "0.77rem", color: "var(--text-muted)", margin: "6px 0 10px" }}>
                  {s.commandOrUrl} {s.args.join(" ")}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-sm btn-soft" onClick={() => handleDiscoverMcp(s.id)}>
                    <RefreshCw size={12} />
                    Discover Tools
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      await nubiRpc("delete_mcp_server", { id: s.id });
                      await reloadAll();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 2. Skills Discovery & Installation */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkles size={18} color="var(--accent-mint)" />
          {locale === "pt-BR" ? "Descoberta e Instalação de Skills" : "Skills Discovery & Installation"}
        </h3>
        {proposals.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
            <strong>{locale === "pt-BR" ? "Propostas do agente, aguardando você" : "Agent proposals waiting for you"}</strong>
            {proposals.map((proposal) => (
              <div key={proposal.id} className="card" style={{ background: "var(--bg-surface-subtle)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <strong>{proposal.name}</strong>
                    <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", margin: "6px 0" }}>{proposal.description}</p>
                    <pre style={{ whiteSpace: "pre-wrap", fontSize: "0.75rem" }}>{proposal.instructions}</pre>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-sm btn-primary" onClick={async () => {
                      await nubiRpc("resolve_skill_proposal", { id: proposal.id, accept: true });
                      await reloadAll();
                    }}>{locale === "pt-BR" ? "Aceitar" : "Accept"}</button>
                    <button className="btn btn-sm" onClick={async () => {
                      await nubiRpc("resolve_skill_proposal", { id: proposal.id, accept: false });
                      await reloadAll();
                    }}>{locale === "pt-BR" ? "Recusar" : "Reject"}</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid-2" style={{ marginBottom: 16 }}>
          {skills.map((sk) => (
            <div key={sk.id} className="card" style={{ background: "var(--bg-surface-subtle)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{sk.name}</strong>
                <button
                  className={`btn btn-sm ${sk.installed ? "btn-soft" : "btn-primary"}`}
                  onClick={async () => {
                    await nubiRpc("toggle_skill", { id: sk.id, installed: !sk.installed });
                    await reloadAll();
                  }}
                >
                  {sk.installed ? (
                    <>
                      <CheckCircle2 size={13} />
                      {locale === "pt-BR" ? "Instalada" : "Installed"}
                    </>
                  ) : (
                    tr.actions.install
                  )}
                </button>
              </div>
              <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", margin: "6px 0" }}>
                {sk.description}
              </p>
              <div style={{ display: "flex", gap: 5 }}>
                {sk.tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreateSkill} style={{ display: "grid", gridTemplateColumns: "180px 220px 1fr auto", gap: 8 }}>
          <input
            className="input"
            placeholder="Custom Skill Name"
            value={skillName}
            onChange={(e) => setSkillName(e.target.value)}
          />
          <input
            className="input"
            placeholder="Short summary"
            value={skillDesc}
            onChange={(e) => setSkillDesc(e.target.value)}
          />
          <input
            className="input"
            placeholder="Prompt / capability instructions injected into active agents..."
            value={skillInstr}
            onChange={(e) => setSkillInstr(e.target.value)}
          />
          <button type="submit" className="btn btn-soft">
            <Plus size={14} />
            {locale === "pt-BR" ? "Criar Skill" : "Author Skill"}
          </button>
        </form>
      </section>

      {/* 3. Extensible Plugin System */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Puzzle size={18} color="var(--accent-sky)" />
          {locale === "pt-BR" ? "Sistema de Plugins Extensíveis" : "Extensible Plugin Runtime"}
        </h3>

        <form
          onSubmit={handleRegisterPlugin}
          style={{ display: "grid", gridTemplateColumns: "160px 200px 160px 1fr auto", gap: 8, marginBottom: 14 }}
        >
          <input
            className="input"
            placeholder="Plugin name"
            value={pluginName}
            onChange={(e) => setPluginName(e.target.value)}
          />
          <input
            className="input"
            placeholder="Description"
            value={pluginDesc}
            onChange={(e) => setPluginDesc(e.target.value)}
          />
          <select
            className="select"
            value={pluginEvent}
            onChange={(e) => setPluginEvent(e.target.value)}
          >
            <option value="on_message">on_message</option>
            <option value="on_task_complete">on_task_complete</option>
            <option value="tool_extension">tool_extension</option>
          </select>
          <input
            className="input"
            placeholder="Hook command (e.g. node ./my-plugin.js)"
            value={pluginCmd}
            onChange={(e) => setPluginCmd(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Plus size={15} />
          </button>
        </form>

        <div className="grid-2">
          {plugins.map((pl) => (
            <div key={pl.id} className="card" style={{ background: "var(--bg-surface-subtle)" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <strong>
                  {pl.name} <span className="badge">v{pl.version}</span>
                </strong>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      await nubiRpc("toggle_plugin", { id: pl.id, enabled: !pl.enabled });
                      await reloadAll();
                    }}
                  >
                    {pl.enabled ? "Enabled" : "Disabled"}
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      await nubiRpc("delete_plugin", { id: pl.id });
                      await reloadAll();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              <div style={{ fontSize: "0.79rem", color: "var(--text-secondary)", marginTop: 6 }}>
                {pl.description} · Hook: <code>{pl.hookEvent}</code>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
