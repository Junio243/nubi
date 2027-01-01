import React, { useEffect, useState } from "react";
import {
  AgentProfile,
  AuditLogEntry,
  ChatRoom,
  ComputerActionOutput,
  PermissionRequest,
  RemoteAccessStatus,
  ScheduledJob,
  TokenUsageSummary,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import { nubiRpc, subscribeNubiEvents } from "../api/bridge";
import {
  Brain,
  CalendarClock,
  Monitor,
  ShieldAlert,
  Coins,
  Radio,
  Play,
  Plus,
  Trash2,
  KeyRound,
  RefreshCw,
  Check,
  X,
  Download,
  HeartPulse,
  Sparkles,
} from "lucide-react";

interface AutomationAndComputerPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  rooms: ChatRoom[];
  onRefreshCore?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const AutomationAndComputerPanel: React.FC<AutomationAndComputerPanelProps> = ({
  locale,
  agents,
  rooms,
  onRefreshCore,
  onNotify,
}) => {
  const [schedules, setSchedules] = useState<ScheduledJob[]>([]);
  const [policy, setPolicy] = useState<string>("authorized");
  const [computerOut, setComputerOut] = useState<ComputerActionOutput | null>(null);
  const [clipboardText, setClipboardText] = useState("");

  const [jobName, setJobName] = useState("");
  const [intervalSec, setIntervalSec] = useState(1800);
  const [jobAgent, setJobAgent] = useState(agents[0]?.id || "");
  const [jobRoom, setJobRoom] = useState(rooms[0]?.id || "");
  const [jobPrompt, setJobPrompt] = useState("");

  useEffect(() => {
    if ((!jobAgent || !agents.some((a) => a.id === jobAgent)) && agents.length > 0) {
      setJobAgent(agents[0].id);
    }
  }, [agents, jobAgent]);

  useEffect(() => {
    if (jobRoom && !rooms.some((r) => r.id === jobRoom)) {
      setJobRoom(rooms[0]?.id || "");
    } else if (!jobRoom && rooms.length > 0) {
      setJobRoom(rooms[0].id);
    }
  }, [rooms, jobRoom]);

  const loadData = async () => {
    try {
      const [s, p] = await Promise.all([
        nubiRpc<ScheduledJob[]>("list_schedules"),
        nubiRpc<{ policy: string }>("get_computer_policy"),
      ]);
      setSchedules(Array.isArray(s) ? s : []);
      if (p?.policy) setPolicy(p.policy);
    } catch (err) {
      onNotify(String(err));
    }
  };

  useEffect(() => {
    void loadData();
    return subscribeNubiEvents((ev) => {
      if (ev.topic === "schedule.updated" || ev.topic === "schedule.executed") {
        void loadData();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobName.trim() || !jobPrompt.trim() || !jobAgent) return;
    try {
      await nubiRpc("create_schedule", {
        name: jobName.trim(),
        cronExpr: `every ${intervalSec}s`,
        intervalSeconds: Number(intervalSec),
        agentId: jobAgent,
        roomId: jobRoom || null,
        prompt: jobPrompt.trim(),
        proactive: true,
      });
      setJobName("");
      setJobPrompt("");
      await loadData();
      await onRefreshCore?.();
    } catch (err) {
      onNotify(String(err));
    }
  };

  const runComputerAction = async (action: string, payload?: string) => {
    try {
      const out = await nubiRpc<ComputerActionOutput>("run_computer_action", {
        action,
        payload: payload || null,
      });
      setComputerOut(out);
    } catch (err) {
      onNotify(String(err));
    }
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Scheduled & Proactive Tasks */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <CalendarClock size={18} color="var(--accent-lavender)" />
          {locale === "pt-BR"
            ? "Tarefas Agendadas e Proativas"
            : "Scheduled & Proactive Autonomous Tasks"}
        </h3>

        <form
          onSubmit={handleCreateSchedule}
          style={{
            display: "grid",
            gridTemplateColumns: "180px 130px 160px 160px 1fr auto",
            gap: 8,
            marginBottom: 14,
          }}
        >
          <input
            className="input"
            placeholder={locale === "pt-BR" ? "Nome da rotina" : "Schedule name"}
            value={jobName}
            onChange={(e) => setJobName(e.target.value)}
          />
          <input
            type="number"
            min={15}
            className="input"
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            title="Interval seconds"
          />
          <select
            className="select"
            value={jobAgent}
            onChange={(e) => setJobAgent(e.target.value)}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={jobRoom}
            onChange={(e) => setJobRoom(e.target.value)}
          >
            <option value="">No Room</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder={
              locale === "pt-BR"
                ? "Instrução proativa (ex: Resuma o status do repositório...)"
                : "Proactive prompt..."
            }
            value={jobPrompt}
            onChange={(e) => setJobPrompt(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Plus size={15} />
          </button>
        </form>

        <div className="grid-2">
          {schedules.map((job) => (
            <div key={job.id} className="card" style={{ background: "var(--bg-surface-subtle)" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <strong>{job.name}</strong>
                <span className="badge badge-lavender">Every {job.intervalSeconds}s</span>
              </div>
              <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", margin: "6px 0" }}>
                {job.prompt}
              </p>
              {job.lastRunAt && (
                <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", marginBottom: 8 }}>
                  Last run: {new Date(job.lastRunAt).toLocaleString()}
                </div>
              )}
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn btn-sm btn-soft"
                  onClick={async () => {
                    try {
                      await nubiRpc("run_schedule_now", { id: job.id });
                      await loadData();
                      await onRefreshCore?.();
                      onNotify(`Executed schedule '${job.name}'`);
                    } catch (err) {
                      onNotify(String(err));
                    }
                  }}
                >
                  <Play size={12} />
                  Run Now
                </button>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      await nubiRpc("toggle_schedule", { id: job.id, enabled: !job.enabled });
                      await loadData();
                      await onRefreshCore?.();
                    } catch (err) {
                      onNotify(String(err));
                    }
                  }}
                >
                  {job.enabled ? "Active" : "Paused"}
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    try {
                      await nubiRpc("delete_schedule", { id: job.id });
                      await loadData();
                      await onRefreshCore?.();
                    } catch (err) {
                      onNotify(String(err));
                    }
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Authorized Computer Control */}
      <section className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Monitor size={18} color="var(--accent-sky)" />
              {locale === "pt-BR"
                ? "Controle Autorizado do Computador"
                : "Authorized Computer Control"}
            </h3>
            <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              {locale === "pt-BR"
                ? "Todas as ações são auditadas e podem ser bloqueadas instantaneamente pela política de permissão."
                : "Every host action is recorded in the immutable audit log and gated by permission policy."}
            </span>
          </div>
          <select
            className="select"
            style={{ width: 220 }}
            value={policy}
            onChange={async (e) => {
              const next = e.target.value;
              await nubiRpc("set_computer_policy", { policy: next });
              setPolicy(next);
            }}
          >
            <option value="authorized">
              {locale === "pt-BR" ? "Autorizado & Auditado" : "Authorized & Audited"}
            </option>
            <option value="disabled">
              {locale === "pt-BR" ? "Bloqueado (Negar Tudo)" : "Disabled (Block All)"}
            </option>
          </select>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          <button className="btn btn-soft" onClick={() => runComputerAction("capture_screen")}>
            {locale === "pt-BR" ? "Capturar Tela Atual" : "Capture Screen Context"}
          </button>
          <button className="btn" onClick={() => runComputerAction("clipboard_read")}>
            {locale === "pt-BR" ? "Ler Área de Transferência" : "Read System Clipboard"}
          </button>
          <button className="btn" onClick={() => runComputerAction("system_metrics")}>
            {locale === "pt-BR" ? "Inspecionar CPU & Memória" : "Inspect CPU & RAM Footprint"}
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input
            className="input"
            placeholder={
              locale === "pt-BR"
                ? "Texto para enviar à área de transferência..."
                : "Text to write to system clipboard..."
            }
            value={clipboardText}
            onChange={(e) => setClipboardText(e.target.value)}
          />
          <button
            className="btn"
            onClick={() => runComputerAction("clipboard_write", clipboardText)}
          >
            {locale === "pt-BR" ? "Copiar p/ Clipboard" : "Write Clipboard"}
          </button>
        </div>

        {computerOut && (
          <div
            style={{
              padding: 12,
              borderRadius: "var(--radius-sm)",
              background: "var(--bg-surface-subtle)",
              fontSize: "0.82rem",
            }}
          >
            <strong>{computerOut.summary}</strong>
            {computerOut.textData && (
              <pre style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>
                {computerOut.textData}
              </pre>
            )}
            {computerOut.imageBase64 && (
              <img
                src={computerOut.imageBase64}
                alt="Authorized screen capture"
                style={{
                  marginTop: 10,
                  maxWidth: "100%",
                  maxHeight: 280,
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-subtle)",
                }}
              />
            )}
          </div>
        )}
      </section>
    </div>
  );
};

interface GovernanceAndAuditPanelProps {
  locale: Locale;
}

const ROUTINE_GRANT_TOOLS = [
  "run_command",
  "write_file",
  "browser",
  "intelligent_search",
  "intelligent_navigate",
  "remember_fact",
  "delegate_task",
];

interface CognitiveSummary {
  semanticKnowledge: Array<{ id: string; category: string; content: string; importance: number }>;
  episodicHighlights: Array<{ id: string; category: string; content: string; createdAt: string }>;
  proceduralSkills: Array<{ id: string; category: string; content: string; confidence: number }>;
  lastConsolidation?: string | null;
}

interface HeartbeatProfileSummary {
  activeGoals: Array<{ id: string; description: string; status: string }>;
  recurringTasks: Array<{ id: string; name: string; enabled: boolean; lastRun?: string | null }>;
  monitoringTargets: Array<{ id: string; name: string; targetType: string; lastCheck?: string | null; lastResult?: string | null }>;
}

export const GovernanceAndAuditPanel: React.FC<GovernanceAndAuditPanelProps> = ({
  locale,
}) => {
  const tr = t(locale);
  const pt = locale === "pt-BR";
  const [usage, setUsage] = useState<TokenUsageSummary | null>(null);
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  const [audits, setAudits] = useState<AuditLogEntry[]>([]);
  const [grants, setGrants] = useState<Record<string, string>>({});
  const [memoryOff, setMemoryOff] = useState(false);
  const [memoryProfile, setMemoryProfile] = useState<CognitiveSummary | null>(null);
  const [heartbeat, setHeartbeat] = useState<HeartbeatProfileSummary | null>(null);
  const [memNotice, setMemNotice] = useState("");
  const [busyMem, setBusyMem] = useState(false);

  const reload = async () => {
    const [u, p, a, g, privacy] = await Promise.all([
      nubiRpc<TokenUsageSummary>("get_token_usage"),
      nubiRpc<PermissionRequest[]>("list_permission_requests"),
      nubiRpc<AuditLogEntry[]>("list_audit_logs"),
      nubiRpc<Record<string, string>>("list_tool_grants"),
      nubiRpc<boolean>("memory_privacy").catch(() => false),
    ]);
    setUsage(u);
    setPermissions(p);
    setAudits(a);
    setGrants(g ?? {});
    setMemoryOff(privacy === true);
    const [prof, hb] = await Promise.all([
      nubiRpc<CognitiveSummary>("cognitive_memory_profile").catch(() => null),
      nubiRpc<HeartbeatProfileSummary>("get_heartbeat_profile").catch(() => null),
    ]);
    setMemoryProfile(prof);
    setHeartbeat(hb);
  };

  const handleGrant = async (tool: string, decision: "allow" | "deny" | "ask") => {
    await nubiRpc("set_tool_grant", { tool, decision });
    await reload();
  };

  const handleConsolidate = async () => {
    setBusyMem(true);
    setMemNotice("");
    try {
      const entry = await nubiRpc<{ memoriesProcessed: number; newPatterns: number }>(
        "cognitive_memory_consolidate"
      );
      setMemNotice(
        pt
          ? `Consolidação concluída: ${entry.memoriesProcessed} processadas, ${entry.newPatterns} padrões.`
          : `Consolidation finished: ${entry.memoriesProcessed} processed, ${entry.newPatterns} patterns.`
      );
      await reload();
    } catch (err) {
      setMemNotice(String(err));
    } finally {
      setBusyMem(false);
    }
  };

  const handleExportMemory = async () => {
    setBusyMem(true);
    setMemNotice("");
    try {
      const res = await nubiRpc<{ path: string }>("cognitive_memory_export");
      setMemNotice(
        pt
          ? `Arquivos MEMORY.md, SOUL.md, USER.md, AGENTS.md, HEARTBEAT.md e TOOLS.md exportados em ${res.path}.`
          : `Exported MEMORY.md, SOUL.md, USER.md, AGENTS.md, HEARTBEAT.md and TOOLS.md to ${res.path}.`
      );
    } catch (err) {
      setMemNotice(String(err));
    } finally {
      setBusyMem(false);
    }
  };

  const handleRunHeartbeat = async () => {
    setBusyMem(true);
    setMemNotice("");
    try {
      const res = await nubiRpc<{ actionsTaken?: string[]; notifications?: string[] }>(
        "run_heartbeat"
      );
      const count = (res.actionsTaken?.length ?? 0) + (res.notifications?.length ?? 0);
      setMemNotice(
        pt
          ? `Heartbeat executado (${count} verificação(ões)/notificação(ões)).`
          : `Heartbeat completed (${count} check(s)/notification(s)).`
      );
      await reload();
    } catch (err) {
      setMemNotice(String(err));
    } finally {
      setBusyMem(false);
    }
  };

  useEffect(() => {
    reload();
  }, []);

  const handleResolve = async (id: string, approved: boolean) => {
    await nubiRpc("resolve_permission_request", { id, approved });
    await reload();
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Token Consumption Telemetry */}
      <section className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Coins size={18} color="var(--accent-amber)" />
            {locale === "pt-BR"
              ? "Monitoramento de Consumo de Tokens"
              : "Token Consumption & Cost Monitoring"}
          </h3>
          <button className="btn btn-sm" onClick={reload}>
            <RefreshCw size={13} />
            {tr.actions.refresh}
          </button>
        </div>

        <div className="grid-stats" style={{ marginBottom: 14 }}>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Prompt Tokens</div>
            <div style={{ fontSize: "1.35rem", fontWeight: 750 }}>
              {usage?.totalPromptTokens.toLocaleString() ?? 0}
            </div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Completion Tokens</div>
            <div style={{ fontSize: "1.35rem", fontWeight: 750 }}>
              {usage?.totalCompletionTokens.toLocaleString() ?? 0}
            </div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Total Tokens</div>
            <div style={{ fontSize: "1.35rem", fontWeight: 750 }}>
              {usage?.totalTokens.toLocaleString() ?? 0}
            </div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Estimated Cost (USD)</div>
            <div style={{ fontSize: "1.35rem", fontWeight: 750 }}>
              ${(usage?.estimatedCostUsd ?? 0).toFixed(4)}
            </div>
          </div>
        </div>
      </section>

      {/* Permission Requests Queue */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <ShieldAlert size={18} color="var(--accent-rose)" />
          {locale === "pt-BR" ? "Gerenciamento de Permissões" : "Agent Permission Approvals"}
        </h3>

        {permissions.length === 0 ? (
          <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            {locale === "pt-BR"
              ? "Nenhuma solicitação pendente. Agentes em modo supervisionado solicitam aprovação aqui."
              : "No permission requests pending. Supervised agents queue sensitive actions here."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {permissions.map((pr) => (
              <div
                key={pr.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "10px 12px",
                  borderRadius: "var(--radius-xs)",
                  background: "var(--bg-surface-subtle)",
                }}
              >
                <div>
                  <strong>{pr.agentName}</strong> · <span className="badge">{pr.scope}</span> ·{" "}
                  <code>{pr.target}</code>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>{pr.reason}</div>
                </div>
                {pr.status === "pending" ? (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => handleResolve(pr.id, true)}
                    >
                      <Check size={13} />
                      {tr.actions.approve}
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => handleResolve(pr.id, false)}
                    >
                      <X size={13} />
                      {tr.actions.deny}
                    </button>
                  </div>
                ) : (
                  <span
                    className={`badge ${
                      pr.status === "approved" ? "badge-mint" : "badge-rose"
                    }`}
                  >
                    {pr.status}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Standing tool grants: explicit persistent decisions for routine tools */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <ShieldAlert size={18} color="var(--accent-mint)" />
          {pt ? "Autonomia por Ferramenta" : "Standing Tool Grants"}
        </h3>
        <p style={{ marginTop: 0, fontSize: "0.8rem", color: "var(--text-muted)" }}>
          {pt
            ? "Aprovações no chat valem apenas uma vez. Aqui você define autorizações persistentes e revogáveis para ferramentas rotineiras. Ações sensíveis, externas, sobrescritas, agendamentos e comandos destrutivos continuam sempre exigindo confirmação."
            : "Chat approvals apply once. Here you manage persistent, revocable grants for routine tools. Sensitive, outbound, overwrite, schedule and destructive actions always require confirmation."}
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {[...new Set([...ROUTINE_GRANT_TOOLS, ...Object.keys(grants)])].map((tool) => {
            const decision = grants[tool] || "ask";
            return (
              <div
                key={tool}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                  padding: "10px 12px",
                  borderRadius: "var(--radius-xs)",
                  background: "var(--bg-surface-subtle)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <code>{tool}</code>
                  <span
                    className={`badge ${
                      decision === "allow"
                        ? "badge-mint"
                        : decision === "deny"
                        ? "badge-rose"
                        : "badge-lavender"
                    }`}
                  >
                    {decision === "allow"
                      ? pt ? "permitir rotina" : "allow routine"
                      : decision === "deny"
                      ? pt ? "bloqueado" : "blocked"
                      : pt ? "padrão do modo" : "mode default"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className={`btn btn-sm ${decision === "allow" ? "btn-primary" : ""}`}
                    onClick={() => handleGrant(tool, "allow")}
                  >
                    {pt ? "Permitir" : "Allow"}
                  </button>
                  <button
                    className={`btn btn-sm ${decision === "ask" ? "btn-soft" : ""}`}
                    onClick={() => handleGrant(tool, "ask")}
                  >
                    {pt ? "Perguntar" : "Ask"}
                  </button>
                  <button
                    className={`btn btn-sm ${decision === "deny" ? "btn-danger" : ""}`}
                    onClick={() => handleGrant(tool, "deny")}
                  >
                    {pt ? "Bloquear" : "Block"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Cognitive Memory, Identity & Heartbeat */}
      <section className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Brain size={18} color="var(--accent-lavender)" />
            {pt ? "Memória Cognitiva, Identidade & Heartbeat" : "Cognitive Memory, Identity & Heartbeat"}
          </h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className={`btn btn-sm ${memoryOff ? "btn-danger" : "btn-soft"}`}
              aria-pressed={memoryOff}
              onClick={async () => {
                const next = await nubiRpc<boolean>("memory_privacy", { disabled: !memoryOff });
                setMemoryOff(next === true);
              }}
            >
              {memoryOff
                ? pt ? "Memória pausada" : "Memory paused"
                : pt ? "Memória ativa" : "Memory active"}
            </button>
            <button className="btn btn-sm btn-soft" disabled={busyMem} onClick={handleConsolidate}>
              <Sparkles size={13} />
              {pt ? "Consolidar" : "Consolidate"}
            </button>
            <button className="btn btn-sm btn-soft" disabled={busyMem} onClick={handleExportMemory}>
              <Download size={13} />
              {pt ? "Exportar .md" : "Export .md"}
            </button>
            <button className="btn btn-sm btn-primary" disabled={busyMem} onClick={handleRunHeartbeat}>
              <HeartPulse size={13} />
              {pt ? "Executar Heartbeat" : "Run Heartbeat"}
            </button>
          </div>
        </div>
        {memNotice && (
          <div role="status" style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginBottom: 10, padding: "8px 10px", borderRadius: "var(--radius-xs)", background: "var(--bg-surface-subtle)" }}>
            {memNotice}
          </div>
        )}
        <div className="grid-stats" style={{ marginBottom: 12 }}>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{pt ? "Semântica" : "Semantic"}</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 750 }}>{memoryProfile?.semanticKnowledge?.length ?? 0}</div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{pt ? "Episódica" : "Episodic"}</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 750 }}>{memoryProfile?.episodicHighlights?.length ?? 0}</div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{pt ? "Procedural" : "Procedural"}</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 750 }}>{memoryProfile?.proceduralSkills?.length ?? 0}</div>
          </div>
          <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{pt ? "Monitores / Objetivos" : "Monitors / Goals"}</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 750 }}>
              {(heartbeat?.monitoringTargets?.length ?? 0)} / {(heartbeat?.activeGoals?.length ?? 0)}
            </div>
          </div>
        </div>
        <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
          {pt
            ? "Exportação gera MEMORY.md, USER.md, AGENTS.md, TOOLS.md, SOUL.md e HEARTBEAT.md sem incluir credenciais."
            : "Export writes MEMORY.md, USER.md, AGENTS.md, TOOLS.md, SOUL.md and HEARTBEAT.md without storing credentials."}
        </div>
      </section>

      {/* Action History & Immutable Security Audit Log */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>
          {locale === "pt-BR" ? "Histórico e Auditoria de Ações" : "Action History & Security Audit Log"} (
          {audits.length})
        </h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 320, overflowY: "auto" }}>
          {audits.map((log) => (
            <div
              key={log.id}
              style={{
                display: "grid",
                gridTemplateColumns: "155px 110px 160px 1fr",
                gap: 10,
                padding: "7px 10px",
                borderRadius: "var(--radius-xs)",
                background: "var(--bg-surface-subtle)",
                fontSize: "0.78rem",
                alignItems: "center",
              }}
            >
              <span style={{ color: "var(--text-muted)" }}>
                {new Date(log.createdAt).toLocaleTimeString()}
              </span>
              <strong>{log.actor}</strong>
              <span
                className={`badge ${
                  log.severity === "security"
                    ? "badge-amber"
                    : log.severity === "warn"
                    ? "badge-rose"
                    : "badge-lavender"
                }`}
              >
                {log.action}
              </span>
              <span style={{ color: "var(--text-secondary)" }}>
                {log.target} — {log.details}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

interface RemoteAccessPanelProps {
  locale: Locale;
  onNotify: (msg: string) => void;
}

export const RemoteAccessPanel: React.FC<RemoteAccessPanelProps> = ({
  locale,
  onNotify,
}) => {
  const [status, setStatus] = useState<RemoteAccessStatus | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  const loadStatus = async () => {
    const s = await nubiRpc<RemoteAccessStatus>("get_remote_access_status");
    setStatus(s);
  };

  useEffect(() => {
    loadStatus();
  }, []);

  return (
    <div className="animate-in">
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Radio size={18} color="var(--accent-lavender)" />
          {locale === "pt-BR"
            ? "Gateway de Acesso Remoto Autenticado (HTTP + WebSocket)"
            : "Authenticated Remote Access Gateway (HTTP + WebSocket)"}
        </h3>
        <p style={{ fontSize: "0.84rem", color: "var(--text-secondary)" }}>
          {locale === "pt-BR"
            ? "Acesse sua equipe Nubi remotamente de outro dispositivo usando autenticação Bearer criptográfica sobre WebSocket em tempo real."
            : "Connect to your local Nubi agent team remotely over authenticated Bearer HTTP & real-time WebSocket streams."}
        </p>

        {status && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            <div className="grid-stats">
              <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Gateway State</div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>
                  {status.enabled ? "Active & Protected" : "Disabled"}
                </div>
              </div>
              <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>WebSocket Endpoint</div>
                <code style={{ fontSize: "0.84rem" }}>{status.wsUrl}</code>
              </div>
              <div className="card" style={{ background: "var(--bg-surface-subtle)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Connected WS Clients</div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>{status.connectedClients}</div>
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: "var(--radius-sm)",
                background: "var(--bg-surface-subtle)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                  Bearer Access Token
                </div>
                <code style={{ fontSize: "0.88rem" }}>
                  {revealedToken || status.accessTokenPreview}
                </code>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    const res = await nubiRpc<{ token: string }>("reveal_remote_token");
                    setRevealedToken(res.token);
                  }}
                >
                  <KeyRound size={13} />
                  {locale === "pt-BR" ? "Revelar Token" : "Reveal Token"}
                </button>
                <button
                  className="btn btn-sm btn-soft"
                  onClick={async () => {
                    const res = await nubiRpc<{ token: string }>("rotate_remote_token");
                    setRevealedToken(res.token);
                    await loadStatus();
                    onNotify("Remote access token rotated.");
                  }}
                >
                  <RefreshCw size={13} />
                  {locale === "pt-BR" ? "Rotacionar Token" : "Rotate Token"}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    const nextHost = status.bindHost === "127.0.0.1" ? "0.0.0.0" : "127.0.0.1";
                    await nubiRpc("configure_remote_access", {
                      enabled: status.enabled,
                      bindHost: nextHost,
                    });
                    await loadStatus();
                  }}
                >
                  Bind: {status.bindHost}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
