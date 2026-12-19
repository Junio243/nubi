import React, { useEffect, useState } from "react";
import {
  AgentProfile,
  AgentTask,
  ChatRoom,
  McpServerConfig,
  PluginEntry,
  SkillEntry,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import { nubiRpc } from "../api/bridge";
import {
  GitFork,
  Play,
  Plus,
  Puzzle,
  Server,
  Sparkles,
  Trash2,
  RefreshCw,
} from "lucide-react";

interface TasksParallelPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  rooms: ChatRoom[];
  onNotify: (msg: string) => void;
}

export const TasksParallelPanel: React.FC<TasksParallelPanelProps> = ({
  locale,
  agents,
  rooms,
  onNotify,
}) => {
  const tr = t(locale);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [roomId, setRoomId] = useState<string>(rooms[0]?.id || "");
  const [running, setRunning] = useState(false);
  const [drafts, setDrafts] = useState<
    Array<{ agentId: string; title: string; instructions: string }>
  >(() =>
    agents.slice(0, 2).map((a, idx) => ({
      agentId: a.id,
      title:
        idx === 0
          ? "Architecture & Module Review"
          : "Security & Edge-Case Verification",
      instructions:
        idx === 0
          ? "Outline the clean module boundaries and interfaces for the current sprint."
          : "Audit workspace isolation, permissions, and failure recovery paths.",
    }))
  );

  const loadTasks = async () => {
    const list = await nubiRpc<AgentTask[]>("list_tasks");
    setTasks(list);
  };

  useEffect(() => {
    loadTasks();
  }, []);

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
    setRunning(true);
    try {
      await nubiRpc<AgentTask[]>("dispatch_parallel_tasks", {
        roomId: roomId || null,
        items: valid,
      });
      await loadTasks();
      onNotify(
        locale === "pt-BR"
          ? `${valid.length} tarefas executadas simultaneamente!`
          : `Dispatched ${valid.length} tasks concurrently!`
      );
    } catch (err) {
      onNotify(String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="animate-in">
      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <GitFork size={18} color="var(--accent-lavender)" />
              {locale === "pt-BR"
                ? "Delegação Inteligente & Execução Paralela"
                : "Smart Delegation & Parallel Task Execution"}
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: "0.82rem", color: "var(--text-muted)" }}>
              {locale === "pt-BR"
                ? "Distribua subtarefas independentes para vários agentes executarem ao mesmo tempo no runtime assíncrono Tokio."
                : "Fan out independent subtasks across multiple specialist agents simultaneously on Nubi's async Rust runtime."}
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={addDraftRow}>
            <Plus size={14} />
            {locale === "pt-BR" ? "Adicionar Subtarefa" : "Add Parallel Branch"}
          </button>
        </div>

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
                  placeholder={locale === "pt-BR" ? "Título da tarefa" : "Subtask title"}
                  value={row.title}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                    )
                  }
                />
                <input
                  className="input"
                  placeholder={locale === "pt-BR" ? "Instruções detalhadas..." : "Instructions..."}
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
                    onClick={() => removeDraftRow(idx)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                {locale === "pt-BR" ? "Publicar resultado na sala:" : "Post results to room:"}
              </span>
              <select
                className="select"
                style={{ width: 220 }}
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
              >
                <option value="">{locale === "pt-BR" ? "Somente painel de tarefas" : "Tasks ledger only"}</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={running}
              data-testid="btn-dispatch-parallel"
            >
              <Play size={15} />
              {running ? "..." : tr.actions.runParallel}
            </button>
          </div>
        </form>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>
          {locale === "pt-BR" ? "Histórico de Execuções" : "Execution Ledger"} ({tasks.length})
        </h3>
        <button className="btn btn-sm" onClick={loadTasks}>
          <RefreshCw size={13} />
          {tr.actions.refresh}
        </button>
      </div>

      <div className="grid-2">
        {tasks.map((tk) => (
          <div key={tk.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
              <strong>{tk.title}</strong>
              <span
                className={`badge ${
                  tk.status === "completed"
                    ? "badge-mint"
                    : tk.status === "failed"
                    ? "badge-rose"
                    : "badge-lavender"
                }`}
              >
                {tk.status}
              </span>
            </div>
            <div style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginBottom: 8 }}>
              Agent: <strong>{tk.assignedAgentName}</strong>
              {tk.parallelGroup && ` · Group: ${tk.parallelGroup}`}
            </div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginBottom: 8 }}>
              {tk.instructions}
            </div>
            {tk.output && (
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
              >
                {tk.output}
              </div>
            )}
          </div>
        ))}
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
    const [m, s, p] = await Promise.all([
      nubiRpc<McpServerConfig[]>("list_mcp_servers"),
      nubiRpc<SkillEntry[]>("list_skills"),
      nubiRpc<PluginEntry[]>("list_plugins"),
    ]);
    setMcpServers(m);
    setSkills(s);
    setPlugins(p);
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
                  {sk.installed
                    ? locale === "pt-BR"
                      ? "Instalada ✓"
                      : "Installed ✓"
                    : tr.actions.install}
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
