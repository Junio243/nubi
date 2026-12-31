import { createPortal } from "react-dom";
import React, { useEffect, useState } from "react";
import { AgentProfile, CreateAgentInput, Notify, ProviderConfig } from "../types/nubi";
import {
  ACCESSORY_OPTIONS,
  ACCENT_PALETTE,
  AccessoryKind,
  AvatarVariant,
  CHARACTER_PRESETS,
  EYE_OPTIONS, faceParts, faceStyle,
  EyeStyle,
  MascotActivity,
  NubiMascot,
  SPECIES_OPTIONS,
  describeAvatar,
} from "./NubiMascot";
import { AgentAvatar } from "./MascotWidgets";
import { Locale, t } from "../i18n/translations";
import { FolderLock, MessageSquare, Pencil, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2 } from "lucide-react";

const TOOL_OPTIONS = [
  "delegate_task",
  "remember_fact",
  "read_file",
  "write_file",
  "terminal_exec",
  "browser_inspect",
  "mcp_call",
  "github_action",
  "create_team",
  "automation",
  "gmail_api",
  "calendar_api",
  "drive_api",
  "github_api",
  "telegram_api",
  "discord_api",
  "gmail_labels",
  "calendar_next",
  "telegram_identity",
  "discord_identity",
];

/** What the customizer edits: the agent's look, by the picker's own names. */
interface AvatarForm {
  species: AvatarVariant;
  accessory: AccessoryKind;
  eyes: EyeStyle;
  color: string;
}

const DEFAULT_TOOLS = [
  "delegate_task",
  "remember_fact",
  "read_file",
  "write_file",
  "terminal_exec",
  "browser_inspect",
];

const PREVIEW_CYCLE: MascotActivity[] = [
  "birth",
  "idle",
  "thinking",
  "working",
  "collaborating",
  "done",
  "resting",
];

interface AgentsPanelProps {
  initialEdit?: AgentProfile;
  locale: Locale;
  agents: AgentProfile[];
  providers: ProviderConfig[];
  onCreateAgent: (input: CreateAgentInput) => Promise<void>;
  onUpdateAgent: (id: string, input: CreateAgentInput) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
  onStartDirectChat: (agent: AgentProfile) => Promise<void>;
  onOpenCreator?: () => void;
  onNotify: Notify;
}

export const AgentsPanel: React.FC<AgentsPanelProps> = ({
  locale,
  agents,
  providers,
  initialEdit,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  onStartDirectChat,
  onOpenCreator,
  onNotify,
}) => {
  const tr = t(locale);
  const pick = (label: { pt: string; en: string }) => (locale === "pt-BR" ? label.pt : label.en);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [previewActivity, setPreviewActivity] = useState<MascotActivity | null>(null);
  const [form, setForm] = useState<CreateAgentInput>({
    name: "",
    role: "",
    personality: "",
    avatarVariant: "cloud",
    avatarAccessory: "headphones",
    avatarEyes: "round",
    accentColor: "#8B76F6",
    providerId: providers.find((p) => p.enabled && p.lastStatus === "ready")?.id || "auto",
    model: "",
    inheritProviderModel: true,
    autonomyLevel: "balanced",
    allowedTools: DEFAULT_TOOLS,
  });

  const defaults = () => {
    const ready = providers.find((p) => p.enabled && p.lastStatus === "ready");
    return {
      providerId: ready?.id ?? "auto",
      model: ready?.defaultModel ?? "",
      inheritProviderModel: true,
    };
  };

  const openCreate = () => {
    setEditingId(null);
    setPreviewActivity(null);
    setForm({
      name: "",
      role: locale === "pt-BR" ? "Especialista Full-Stack" : "Full-Stack Specialist",
      personality:
        locale === "pt-BR"
          ? "Colaborativo, objetivo, cuidadoso com testes e segurança."
          : "Collaborative, concise, thorough with testing and security.",
      avatarVariant: "cloud",
      avatarAccessory: "headphones",
      avatarEyes: "round",
      accentColor: ACCENT_PALETTE[agents.length % ACCENT_PALETTE.length].color,
      ...defaults(),
      autonomyLevel: "balanced",
      allowedTools: DEFAULT_TOOLS,
    });
    setModalOpen(true);
  };

  const openEdit = (ag: AgentProfile) => {
    setEditingId(ag.id);
    setPreviewActivity(null);
    const look = describeAvatar(ag.avatarVariant, ag.avatarAccessory, ag.avatarEyes);
    const inherit = ag.inheritProviderModel ?? (ag.providerId === "auto" || !ag.model.trim());
    setForm({
      name: ag.name,
      role: ag.role,
      personality: ag.personality,
      avatarVariant: look.species,
      avatarAccessory: look.accessory,
      avatarEyes: look.eyes,
      accentColor: ag.accentColor,
      providerId: ag.providerId,
      model: inherit ? "" : ag.model,
      inheritProviderModel: inherit,
      autonomyLevel: ag.autonomyLevel,
      allowedTools: ag.allowedTools,
    });
    setModalOpen(true);
  };

  useEffect(() => {
    if (initialEdit) openEdit(initialEdit);
  }, [initialEdit]);
  const [iris, mouth] = faceParts(form.avatarEyes);

  // The animation preview walks through every state so the look can be judged in motion.
  useEffect(() => {
    if (!previewActivity) return;
    const index = PREVIEW_CYCLE.indexOf(previewActivity);
    const timer = window.setTimeout(() => {
      setPreviewActivity(PREVIEW_CYCLE[(index + 1) % PREVIEW_CYCLE.length]);
    }, 1700);
    return () => window.clearTimeout(timer);
  }, [previewActivity]);

  // The picker speaks about the look; the saved profile speaks its own field names.
  const setAvatar = (patch: Partial<AvatarForm>) =>
    setForm((prev) => ({
      ...prev,
      ...(patch.species !== undefined && { avatarVariant: patch.species }),
      ...(patch.accessory !== undefined && { avatarAccessory: patch.accessory }),
      ...(patch.eyes !== undefined && { avatarEyes: patch.eyes }),
      ...(patch.color !== undefined && { accentColor: patch.color }),
    }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || saving) return;
    setSaving(true);
    const inherit = Boolean(form.inheritProviderModel || form.providerId === "auto" || !form.model.trim());
    const payload: CreateAgentInput = {
      ...form,
      inheritProviderModel: inherit,
      model: inherit ? "" : form.model.trim(),
    };
    try {
      if (editingId) {
        await onUpdateAgent(editingId, payload);
        onNotify(tr.agents.updated(payload.name), "success");
      } else {
        await onCreateAgent(payload);
      }
      setModalOpen(false);
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  // Deleting is a two-step press: the trash button turns into an explicit confirmation.
  const handleDelete = async (id: string) => {
    setConfirmDeleteId(null);
    try {
      await onDeleteAgent(id);
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const toggleTool = (tool: string) => {
    setForm((prev) => ({
      ...prev,
      allowedTools: prev.allowedTools.includes(tool)
        ? prev.allowedTools.filter((t) => t !== tool)
        : [...prev.allowedTools, tool],
    }));
  };

  const visibleAgents = agents.filter((ag) => {
    const needle = search.trim().toLowerCase();
    return !needle || ag.name.toLowerCase().includes(needle) || ag.role.toLowerCase().includes(needle);
  });

  const statusBadge = (ag: AgentProfile) => {
    const busy = ag.status === "thinking" || ag.status === "working";
    const key = busy ? ag.status : ag.status === "waiting_approval" ? "waiting_approval" : "idle";
    return (
      <span className={`badge badge-status ${busy ? "badge-lavender is-busy" : "badge-mint"}`}>
        {tr.status[key]}
      </span>
    );
  };

  return (
    <div className="animate-in">
      <div className="page-head">
        <div>
          <h2>{tr.agents.title}</h2>
          <p>{tr.agents.intro}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {onOpenCreator && (
            <button className="btn btn-soft" onClick={onOpenCreator} data-testid="btn-open-creator-from-agents">
              <Sparkles size={15} />
              {locale === "pt-BR" ? "Criar equipe com IA" : "Create team with AI"}
            </button>
          )}
          <button className="btn btn-primary" onClick={openCreate} data-testid="btn-new-agent">
            <Plus size={16} />
            {tr.actions.newAgent}
          </button>
        </div>
      </div>

      <div className="input" style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: 340, marginBottom: 16 }}>
        <Search size={15} aria-hidden="true" />
        <input
          className="input"
          style={{ border: 0, padding: 0, background: "transparent", boxShadow: "none", minHeight: 0 }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={locale === "pt-BR" ? "Encontrar um agente…" : "Find an agent…"}
          aria-label={locale === "pt-BR" ? "Encontrar um agente" : "Find an agent"}
        />
      </div>

      <div className="grid-2">
        {visibleAgents.map((ag) => (
          <div key={ag.id} className="card agent-tile" data-testid={`agent-card-${ag.name}`}>
            <AgentAvatar agent={ag} size={76} />
            <div className="agent-tile-main">
              <div className="agent-tile-name">
                {ag.name}
                {statusBadge(ag)}
              </div>
              <div className="agent-tile-role">{ag.role}</div>
              <div className="agent-tile-meta">
                {ag.providerId} · {ag.model}
              </div>
            </div>
            {confirmDeleteId === ag.id ? (
              <div
                className="agent-tile-confirm"
                role="group"
                aria-label={tr.agents.confirmDelete(ag.name)}
                data-testid={`confirm-delete-${ag.name}`}
              >
                <button className="btn btn-sm btn-danger" onClick={() => handleDelete(ag.id)}>
                  {tr.agents.deleteYes}
                </button>
                <button className="btn btn-sm" onClick={() => setConfirmDeleteId(null)}>
                  {tr.actions.cancel}
                </button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn btn-sm btn-icon"
                  title={tr.agents.edit}
                  aria-label={tr.agents.edit}
                  onClick={() => openEdit(ag)}
                >
                  <Pencil size={14} />
                </button>
                {agents.length > 1 && (
                  <button
                    className="btn btn-sm btn-icon btn-danger"
                    title={tr.agents.confirmDelete(ag.name)}
                    aria-label={tr.agents.confirmDelete(ag.name)}
                    onClick={() => setConfirmDeleteId(ag.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {agents.length > 0 && visibleAgents.length === 0 && (
        <div className="empty-state">
          <NubiMascot size={72} mood="curious" animated={false} label={tr.mascot.label} />
          <div>{locale === "pt-BR" ? "Nenhum agente com esse nome." : "No agent matches that name."}</div>
        </div>
      )}

      <div className="grid-2" style={{ marginTop: 16 }}>
        {visibleAgents.map((ag) => (
          <div key={`${ag.id}-detail`} className="card card-static" data-testid={`agent-detail-${ag.name}`}>
            <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)", lineHeight: 1.55, margin: "0 0 12px" }}>
              {ag.personality}
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
              <span className="badge badge-lavender">
                {ag.providerId} · {ag.model || (locale === "pt-BR" ? "padrão" : "default")}
                {" "}
                <span style={{ opacity: 0.72, fontSize: "0.7em" }}>
                  ({(ag.inheritProviderModel ?? (ag.providerId === "auto" || !ag.model.trim()))
                    ? (locale === "pt-BR" ? "padrão" : "default")
                    : "custom"})
                </span>
              </span>
              <span className="badge badge-sky">
                <ShieldCheck size={12} aria-hidden="true" />
                {tr.labels[`autonomy${ag.autonomyLevel.charAt(0).toUpperCase()}${ag.autonomyLevel.slice(1)}` as "autonomySupervised" | "autonomyBalanced" | "autonomyAutonomous"]}
              </span>
            </div>

            <div
              style={{
                fontSize: "0.74rem",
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
              <FolderLock size={13} aria-hidden="true" />
              <span>{ag.workspacePath}</span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }} aria-label={tr.agents.tools}>
                {ag.allowedTools.slice(0, 4).map((tool) => (
                  <span key={tool} className="badge">
                    {tool}
                  </span>
                ))}
                {ag.allowedTools.length > 4 && <span className="badge">+{ag.allowedTools.length - 4}</span>}
              </div>
              <button className="btn btn-sm btn-soft" onClick={() => onStartDirectChat(ag)}>
                <MessageSquare size={13} />
                {tr.agents.chat}
              </button>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && createPortal(
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div
            className="modal-panel modal-wide agent-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={editingId ? tr.agents.configure : tr.actions.newAgent}
            onClick={(e) => e.stopPropagation()}
          >
            <h3>{editingId ? tr.agents.configure : tr.actions.newAgent}</h3>
            <form onSubmit={handleSubmit}>
              <div className="agent-fields">
              <div className="avatar-picker">
                <div className="avatar-preview">
                  <NubiMascot
                    size={108}
                    variant={form.avatarVariant as AvatarVariant}
                    accessory={form.avatarAccessory as never}
                    eyes={form.avatarEyes as never}
                    accentColor={form.accentColor}
                    activity={previewActivity ?? "idle"}
                    label={form.name ? `${form.name} avatar` : tr.mascot.label}
                  />
                  <button
                    type="button"
                    className={`btn btn-sm ${previewActivity ? "btn-soft" : ""}`}
                    aria-pressed={Boolean(previewActivity)}
                    onClick={() => setPreviewActivity((current) => (current ? null : "idle"))}
                  >
                    {tr.agents.previewActivity}
                  </button>
                  {previewActivity && (
                    <span className="activity-text" role="status">
                      {tr.agents.activity[previewActivity]}
                    </span>
                  )}
                </div>

                <div>
                  <div className="field-label">{locale === "pt-BR" ? "Personagens prontos" : "Character presets"}</div>
                  <div className="preset-strip" role="group" aria-label={locale === "pt-BR" ? "Personagens prontos" : "Character presets"}>
                    {CHARACTER_PRESETS.map((preset) => (
                      <button
                        type="button"
                        key={preset.id}
                        className="preset-pill"
                        onClick={() => {
                          setAvatar({
                            species: preset.species,
                            accessory: preset.accessory,
                            eyes: preset.eyes,
                            color: preset.accentColor,
                          });
                          if (!editingId && !form.name.trim()) {
                            setForm((prev) => ({
                              ...prev,
                              name: preset.name,
                              avatarVariant: preset.species,
                              avatarAccessory: preset.accessory,
                              avatarEyes: preset.eyes,
                              accentColor: preset.accentColor,
                            }));
                          }
                        }}
                      >
                        <NubiMascot
                          size={30}
                          variant={preset.species}
                          accessory={preset.accessory}
                          eyes={preset.eyes}
                          accentColor={preset.accentColor}
                          animated={false}
                          label=""
                        />
                        <span>
                          <strong>{preset.name}</strong>
                          <span>{pick(preset.tagline)}</span>
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="field-label">{tr.agents.species}</div>
                  <div className="choice-grid" role="group" aria-label={tr.agents.species}>
                    {SPECIES_OPTIONS.map((species) => (
                      <button
                        type="button"
                        key={species.id}
                        className="choice-btn"
                        aria-pressed={form.avatarVariant === species.id}
                        aria-label={pick(species.label)}
                        title={pick(species.label)}
                        onClick={() => setAvatar({ species: species.id })}
                      >
                        <NubiMascot size={38} variant={species.id} accessory="none" accentColor={form.accentColor} animated={false} label="" />
                      </button>
                    ))}
                  </div>

                  <div className="field-label">{tr.agents.accessory}</div>
                  <div className="choice-grid" role="group" aria-label={tr.agents.accessory}>
                    {ACCESSORY_OPTIONS.map((accessory) => (
                      <button
                        type="button"
                        key={accessory.id}
                        className="choice-btn"
                        aria-pressed={form.avatarAccessory === accessory.id}
                        aria-label={pick(accessory.label)}
                        title={pick(accessory.label)}
                        onClick={() => setAvatar({ accessory: accessory.id })}
                      >
                        <NubiMascot
                          size={38}
                          variant="cloud"
                          accessory={accessory.id}
                          eyes={form.avatarEyes as never}
                          accentColor={form.accentColor}
                          animated={false}
                          label=""
                        />
                      </button>
                    ))}
                  </div>

                  <div className="field-label">{tr.agents.eyes}</div>
                  <div className="choice-grid" role="group" aria-label={tr.agents.eyes}>
                    {EYE_OPTIONS.map((eye) => (
                      <button
                        type="button"
                        key={eye.id}
                        className="choice-btn"
                        style={{ padding: "6px 8px", minHeight: 34 }}
                        aria-pressed={iris === eye.id}
                        onClick={() => setAvatar({ eyes: faceStyle(eye.id, mouth) })}
                      >
                        {pick(eye.label)}
                      </button>
                    ))}
                  </div>

                  <div className="field-label">{locale === "en" ? "Expression" : "Expressão"}</div>
                  <div className="choice-grid">
                    {(["smile","joy","wonder","pout"] as const).map((item, index) =>
                      <button key={item} type="button" className="choice-btn" aria-pressed={item === mouth}
                        onClick={() => setAvatar({eyes: faceStyle(iris,item)})}>
                        {(locale === "en" ? ["Smile","Joy","Wonder","Pout"] : ["Sorriso","Alegria","Surpresa","Biquinho"])[index]}
                      </button>)}
                  </div>
                  <div className="field-label">{tr.agents.color}</div>
                  <div className="choice-grid" role="group" aria-label={tr.agents.color}>
                    {ACCENT_PALETTE.map((swatch) => (
                      <button
                        type="button"
                        key={swatch.color}
                        className="choice-btn"
                        style={{ minHeight: 40 }}
                        aria-pressed={form.accentColor === swatch.color}
                        aria-label={pick(swatch.label)}
                        title={pick(swatch.label)}
                        onClick={() => setAvatar({ color: swatch.color })}
                      >
                        <span className="swatch" style={{ background: swatch.color }} />
                      </button>
                    ))}
                    <label
                      className="choice-btn"
                      style={{ minHeight: 40, position: "relative", cursor: "pointer" }}
                      title={tr.agents.customColor}
                    >
                      <span
                        className="swatch"
                        style={{
                          background: ACCENT_PALETTE.some((s) => s.color === form.accentColor)
                            ? "var(--bg-surface-subtle)"
                            : form.accentColor,
                        }}
                      />
                      <span className="visually-hidden">{tr.agents.customColor}</span>
                      <input
                        type="color"
                        value={form.accentColor}
                        onChange={(e) => setAvatar({ color: e.target.value.toUpperCase() })}
                        style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
                        aria-label={tr.agents.customColor}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="agent-name">
                    {tr.agents.name}
                  </label>
                  <input
                    id="agent-name"
                    className="input"
                    required
                    data-testid="input-agent-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Nova"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="agent-role">
                    {tr.agents.role}
                  </label>
                  <input
                    id="agent-role"
                    className="input"
                    required
                    data-testid="input-agent-role"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="agent-personality">
                  {tr.agents.personality}
                </label>
                <textarea
                  id="agent-personality"
                  className="textarea"
                  required
                  value={form.personality}
                  onChange={(e) => setForm({ ...form, personality: e.target.value })}
                />
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="agent-provider">
                    {tr.agents.provider}
                  </label>
                  <select
                    id="agent-provider"
                    className="select"
                    value={form.providerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const prov = providers.find((p) => p.id === nextId);
                      const nextInherit = nextId === "auto" ? true : Boolean(form.inheritProviderModel ?? true);
                      setForm({
                        ...form,
                        providerId: nextId,
                        inheritProviderModel: nextInherit,
                        model: nextInherit ? "" : prov?.defaultModel || form.model,
                      });
                    }}
                  >
                    <option value="auto">
                      {locale === "pt-BR" ? "Automático (provedor pronto)" : "Automatic (ready provider)"}
                    </option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="agent-model">
                    {tr.agents.model}
                  </label>
                  <input
                    id="agent-model"
                    className="input"
                    data-testid="input-agent-model"
                    disabled={Boolean(form.inheritProviderModel || form.providerId === "auto")}
                    placeholder={
                      providers.find((p) => p.id === form.providerId)?.defaultModel ||
                      (locale === "pt-BR" ? "Padrão do provedor" : "Provider default")
                    }
                    value={
                      form.inheritProviderModel || form.providerId === "auto"
                        ? providers.find((p) => p.id === form.providerId)?.defaultModel || ""
                        : form.model
                    }
                    onChange={(e) =>
                      setForm({
                        ...form,
                        inheritProviderModel: false,
                        model: e.target.value,
                      })
                    }
                  />
                  {form.providerId !== "auto" && (
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: "0.76rem",
                        color: "var(--text-secondary)",
                        marginTop: 6,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid="toggle-inherit-model"
                        checked={Boolean(form.inheritProviderModel)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          const prov = providers.find((p) => p.id === form.providerId);
                          setForm({
                            ...form,
                            inheritProviderModel: checked,
                            model: checked ? "" : prov?.defaultModel || form.model,
                          });
                        }}
                      />
                      <span>
                        {locale === "pt-BR"
                          ? "Usar modelo padrão do provedor (herdar)"
                          : "Use provider default model (inherit)"}
                      </span>
                    </label>
                  )}
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="agent-autonomy">
                  {tr.agents.autonomy}
                </label>
                <select
                  id="agent-autonomy"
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
                    {tr.labels.autonomySupervised} — {tr.agents.autonomyHelp.supervised}
                  </option>
                  <option value="balanced">
                    {tr.labels.autonomyBalanced} — {tr.agents.autonomyHelp.balanced}
                  </option>
                  <option value="autonomous">
                    {tr.labels.autonomyAutonomous} — {tr.agents.autonomyHelp.autonomous}
                  </option>
                </select>
              </div>

              <div className="form-group">
                <span className="form-label">{tr.agents.tools}</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }} role="group" aria-label={tr.agents.tools}>
                  {TOOL_OPTIONS.map((tool) => (
                    <button
                      type="button"
                      key={tool}
                      aria-pressed={form.allowedTools.includes(tool)}
                      className={`btn btn-sm ${form.allowedTools.includes(tool) ? "btn-soft" : ""}`}
                      onClick={() => toggleTool(tool)}
                    >
                      {tool}
                    </button>
                  ))}
                </div>
              </div>

              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                  {tr.actions.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  data-testid="btn-save-agent"
                  disabled={saving || !form.name.trim()}
                >
                  {saving ? <RefreshCw size={15} className="spin-soft" aria-hidden="true" /> : null}
                  {tr.actions.save}
                </button>
              </div>
            </form>
          </div>
        </div>, document.body
      )}
    </div>
  );
};

export default AgentsPanel;
