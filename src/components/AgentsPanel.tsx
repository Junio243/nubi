import React, { useState } from "react";
import {
  AgentProfile,
  CreateAgentInput,
  ProviderConfig,
} from "../types/nubi";
import { AvatarVariant, NubiMascot } from "./NubiMascot";
import { Locale, t } from "../i18n/translations";
import { Plus, Trash2, Edit3, FolderLock, ShieldCheck } from "lucide-react";

const AVATAR_OPTIONS: Array<{ id: AvatarVariant; label: string; color: string }> = [
  { id: "nubi-core", label: "Nubi Cloud Core", color: "#8B76F6" },
  { id: "aurora-coder", label: "Aurora Dev Headset", color: "#66B2FF" },
  { id: "atlas-architect", label: "Atlas Twin Antenna", color: "#9C7CF8" },
  { id: "lyra-researcher", label: "Lyra Star Halo", color: "#4BC29F" },
  { id: "pixel-designer", label: "Pixel Pastel Crest", color: "#F59376" },
  { id: "sentinel-auditor", label: "Sentinel Shield", color: "#EC6D98" },
];

const TOOL_OPTIONS = [
  "delegate_task",
  "remember_fact",
  "read_file",
  "write_file",
  "terminal_exec",
  "browser_inspect",
  "mcp_call",
  "github_action",
];

interface AgentsPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  providers: ProviderConfig[];
  onCreateAgent: (input: CreateAgentInput) => Promise<void>;
  onUpdateAgent: (id: string, input: CreateAgentInput) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
  onStartDirectChat: (agent: AgentProfile) => Promise<void>;
}

export const AgentsPanel: React.FC<AgentsPanelProps> = ({
  locale,
  agents,
  providers,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  onStartDirectChat,
}) => {
  const tr = t(locale);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CreateAgentInput>({
    name: "",
    role: "",
    personality: "",
    avatarVariant: "nubi-core",
    accentColor: "#8B76F6",
    providerId: providers[0]?.id || "ollama",
    model: providers[0]?.defaultModel || "llama3.2",
    autonomyLevel: "balanced",
    allowedTools: ["delegate_task", "remember_fact", "read_file", "write_file"],
  });

  const openCreate = () => {
    setEditingId(null);
    setForm({
      name: "",
      role: locale === "pt-BR" ? "Especialista Full-Stack" : "Full-Stack Specialist",
      personality:
        locale === "pt-BR"
          ? "Colaborativo, objetivo, cuidadoso com testes e segurança."
          : "Collaborative, concise, thorough with testing and security.",
      avatarVariant: "aurora-coder",
      accentColor: "#8B76F6",
      providerId: providers[0]?.id || "ollama",
      model: providers[0]?.defaultModel || "llama3.2",
      autonomyLevel: "balanced",
      allowedTools: ["delegate_task", "remember_fact", "read_file", "write_file"],
    });
    setModalOpen(true);
  };

  const openEdit = (ag: AgentProfile) => {
    setEditingId(ag.id);
    setForm({
      name: ag.name,
      role: ag.role,
      personality: ag.personality,
      avatarVariant: ag.avatarVariant,
      accentColor: ag.accentColor,
      providerId: ag.providerId,
      model: ag.model,
      autonomyLevel: ag.autonomyLevel,
      allowedTools: ag.allowedTools,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (editingId) {
      await onUpdateAgent(editingId, form);
    } else {
      await onCreateAgent(form);
    }
    setModalOpen(false);
  };

  const toggleTool = (tool: string) => {
    setForm((prev) => ({
      ...prev,
      allowedTools: prev.allowedTools.includes(tool)
        ? prev.allowedTools.filter((t) => t !== tool)
        : [...prev.allowedTools, tool],
    }));
  };

  return (
    <div className="animate-in">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.2rem" }}>
            {locale === "pt-BR" ? "Sua Pequena Equipe de Agentes" : "Your Little Team of AI Agents"}
          </h2>
          <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--text-muted)" }}>
            {locale === "pt-BR"
              ? "Cada agente possui identidade própria, personalidade configurável, provedor dedicado e espaço de trabalho isolado."
              : "Every agent has its own visual identity, configurable personality, AI provider, and isolated workspace folder."}
          </p>
        </div>
        <button className="btn btn-primary" onClick={openCreate} data-testid="btn-new-agent">
          <Plus size={16} />
          {tr.actions.newAgent}
        </button>
      </div>

      <div className="grid-2">
        {agents.map((ag) => (
          <div key={ag.id} className="card" data-testid={`agent-card-${ag.name}`}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <NubiMascot
                  size={54}
                  variant={ag.avatarVariant}
                  accentColor={ag.accentColor}
                  mood={ag.mood}
                  label={`${ag.name} avatar`}
                />
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: "1.04rem" }}>{ag.name}</h3>
                    <span
                      className={`badge ${
                        ag.status === "idle" ? "badge-mint" : "badge-lavender"
                      }`}
                    >
                      {ag.status}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.81rem", color: "var(--text-secondary)", marginTop: 2 }}>
                    {ag.role}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn btn-sm btn-icon"
                  title={locale === "pt-BR" ? "Editar personalidade e modelo" : "Edit personality & model"}
                  onClick={() => openEdit(ag)}
                >
                  <Edit3 size={14} />
                </button>
                {agents.length > 1 && (
                  <button
                    className="btn btn-sm btn-icon btn-danger"
                    title={tr.actions.delete}
                    onClick={() => onDeleteAgent(ag.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            <p style={{ fontSize: "0.84rem", color: "var(--text-secondary)", lineHeight: 1.5, margin: "12px 0" }}>
              {ag.personality}
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
              <span className="badge badge-lavender">
                {ag.providerId} · {ag.model}
              </span>
              <span className="badge badge-sky">
                <ShieldCheck size={12} />
                {ag.autonomyLevel}
              </span>
            </div>

            <div
              style={{
                fontSize: "0.73rem",
                color: "var(--text-muted)",
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "7px 10px",
                borderRadius: "var(--radius-xs)",
                background: "var(--bg-surface-subtle)",
                marginBottom: 12,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={ag.workspacePath}
            >
              <FolderLock size={13} />
              <span>{ag.workspacePath}</span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {ag.allowedTools.slice(0, 4).map((tool) => (
                  <span key={tool} className="badge">
                    {tool}
                  </span>
                ))}
              </div>
              <button className="btn btn-sm btn-soft" onClick={() => onStartDirectChat(ag)}>
                {locale === "pt-BR" ? "Conversar 1:1" : "Chat 1:1"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              {editingId
                ? locale === "pt-BR"
                  ? "Configurar Agente"
                  : "Configure Agent"
                : tr.actions.newAgent}
            </h3>
            <form onSubmit={handleSubmit}>
              <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 16 }}>
                <NubiMascot
                  size={64}
                  variant={form.avatarVariant}
                  accentColor={form.accentColor}
                  mood="happy"
                />
                <div style={{ flex: 1 }}>
                  <label className="form-label">
                    {locale === "pt-BR" ? "Avatar Robótico & Cor" : "Cloud-Bot Avatar & Accent"}
                  </label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    {AVATAR_OPTIONS.map((opt) => (
                      <button
                        type="button"
                        key={opt.id}
                        className={`btn btn-sm ${
                          form.avatarVariant === opt.id ? "btn-soft" : ""
                        }`}
                        onClick={() =>
                          setForm({ ...form, avatarVariant: opt.id, accentColor: opt.color })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Nome do Agente" : "Agent Name"}
                  </label>
                  <input
                    className="input"
                    required
                    data-testid="input-agent-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Nova"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Especialidade / Cargo" : "Role / Specialty"}
                  </label>
                  <input
                    className="input"
                    required
                    data-testid="input-agent-role"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Personalidade e Instruções" : "Personality & System Prompt"}
                </label>
                <textarea
                  className="textarea"
                  required
                  value={form.personality}
                  onChange={(e) => setForm({ ...form, personality: e.target.value })}
                />
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Provedor de IA" : "AI Provider"}
                  </label>
                  <select
                    className="select"
                    value={form.providerId}
                    onChange={(e) => {
                      const prov = providers.find((p) => p.id === e.target.value);
                      setForm({
                        ...form,
                        providerId: e.target.value,
                        model: prov?.defaultModel || form.model,
                      });
                    }}
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Modelo Padrão" : "Default Model"}
                  </label>
                  <input
                    className="input"
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Nível de Autonomia e Permissões" : "Autonomy & Permission Tier"}
                </label>
                <select
                  className="select"
                  value={form.autonomyLevel}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      autonomyLevel: e.target.value as CreateAgentInput["autonomyLevel"],
                    })
                  }
                >
                  <option value="supervised">
                    {tr.labels.autonomySupervised} — {locale === "pt-BR" ? "Pede aprovação antes de gravar/executar" : "Requests approval before writing/executing"}
                  </option>
                  <option value="balanced">
                    {tr.labels.autonomyBalanced} — {locale === "pt-BR" ? "Livre no próprio workspace isolado, pede aprovação no terminal" : "Writes inside isolated workspace, asks before shell exec"}
                  </option>
                  <option value="autonomous">
                    {tr.labels.autonomyAutonomous} — {locale === "pt-BR" ? "Execução autônoma confinada ao workspace" : "Autonomous execution confined to isolated workspace"}
                  </option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Ferramentas Autorizadas" : "Authorized Capabilities"}
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {TOOL_OPTIONS.map((tool) => (
                    <button
                      type="button"
                      key={tool}
                      className={`btn btn-sm ${
                        form.allowedTools.includes(tool) ? "btn-soft" : ""
                      }`}
                      onClick={() => toggleTool(tool)}
                    >
                      {tool}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                  {tr.actions.cancel}
                </button>
                <button type="submit" className="btn btn-primary" data-testid="btn-save-agent">
                  {tr.actions.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
