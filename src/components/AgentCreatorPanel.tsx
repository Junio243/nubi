import React, { useEffect, useState } from "react";
import {
  ActivateBlueprintResult,
  BlueprintAgentSpec,
  Notify,
  ProviderConfig,
  TeamBlueprint,
} from "../types/nubi";
import { nubiRpc } from "../api/bridge";
import { Locale, t } from "../i18n/translations";
import {
  ACCENT_PALETTE,
  NubiMascot,
  SPECIES_OPTIONS,
} from "./NubiMascot";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Cpu,
  Plug,
  Puzzle,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";

interface AgentCreatorPanelProps {
  onStepChange?: (step: CreatorStep) => void;
  locale: Locale;
  providers: ProviderConfig[];
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
  onTeamActivated: (result: ActivateBlueprintResult) => Promise<void>;
  onOpenProviders: () => void;
  onNotify: Notify;
}

type CreatorStep = "describe" | "generating" | "review";

export const AgentCreatorPanel: React.FC<AgentCreatorPanelProps> = ({
  locale,
  providers,
  onStepChange,
  initialPrompt,
  onClearInitialPrompt,
  onTeamActivated,
  onOpenProviders,
  onNotify,
}) => {
  const tr = t(locale);
  const [step, setStep] = useState<CreatorStep>("describe");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    onStepChange?.(step);
    if (step !== "generating") return;
    const start = Date.now();
    const tick = window.setInterval(()=>setElapsed(Math.floor((Date.now()-start)/1000)),1000);
    return ()=>window.clearInterval(tick);
  }, [step, onStepChange]);
  const [goal, setGoal] = useState(initialPrompt ?? "");
  const [providerId, setProviderId] = useState<string>("");
  const [blueprint, setBlueprint] = useState<TeamBlueprint | null>(null);
  const [activateAutomations, setActivateAutomations] = useState(false);
  const [activating, setActivating] = useState(false);

  useEffect(() => {
    if (step === "describe" && initialPrompt && initialPrompt.trim()) {
      setGoal(initialPrompt);
      onClearInitialPrompt?.();
    }
  }, [initialPrompt, onClearInitialPrompt, step]);

  const starterChips = [
    tr.launcher.templates.ecommerce,
    tr.launcher.templates.content,
    tr.launcher.templates.study,
    tr.launcher.templates.ops,
  ];

  const handleGenerate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!goal.trim()) return;
    setError("");
    setReason("");
    setElapsed(0);
    setActivateAutomations(false);
    setStep("generating");
    try {
      const generated = await nubiRpc<TeamBlueprint & {fallbackReason?: string}>("generate_team_blueprint", {
        goal: goal.trim(),
        locale,
        providerId: providerId || null,
        model: null,
      });
      setReason(generated.fallbackReason ?? "");
      setBlueprint(generated);
      setStep("review");
    } catch (err) {
      setError(String(err));
      onNotify(String(err), "error");
      setStep("describe");
    }
  };

  const updateAgent = (index: number, patch: Partial<BlueprintAgentSpec>) => {
    setBlueprint((prev) => {
      if (!prev) return prev;
      const next = [...prev.agents];
      next[index] = { ...next[index], ...patch };
      return { ...prev, agents: next };
    });
  };

  const removeAgent = (index: number) => {
    setBlueprint((prev) => {
      if (!prev || prev.agents.length <= 1) return prev;
      return { ...prev, agents: prev.agents.filter((_, i) => i !== index) };
    });
  };

  const handleActivate = async () => {
    if (!blueprint || activating || blueprint.agents.length === 0) return;
    setActivating(true);
    try {
      const result = await nubiRpc<ActivateBlueprintResult>("activate_team_blueprint", {
        blueprint,
        activateAutomations,
      });
      onNotify(tr.creator.activatedToast(blueprint.teamName, result.agents.length), "success");
      setStep("describe");
      setBlueprint(null);
      setGoal("");
      await onTeamActivated(result);
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setActivating(false);
    }
  };

  const readyProviders = providers.filter((p) => p.enabled);

  return (
    <div className="creator-stage animate-in">
      <div className="page-head" style={{ marginBottom: 4 }}>
        <div>
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Wand2 size={20} color="var(--accent-lavender-strong)" aria-hidden="true" />
            {tr.creator.title}
          </h2>
          <p>{tr.creator.intro}</p>
        </div>
      </div>

      {error && <p className="chat-error" role="alert">{error}</p>}
      <div className="creator-steps" aria-label={tr.creator.title}>
        <span className={`creator-step-pill ${step === "describe" ? "active" : "done"}`}>
          {step !== "describe" && <CheckCircle2 size={13} aria-hidden="true" />}
          {tr.creator.stepDescribe}
        </span>
        <span className={`creator-step-pill ${step === "review" ? "active" : step === "generating" ? "active" : ""}`}>
          {tr.creator.stepReview}
        </span>
        <span className={`creator-step-pill ${activating ? "active" : ""}`}>
          {tr.creator.stepActivate}
        </span>
      </div>

      {step === "describe" && (
        <form className="creator-prompt-box" onSubmit={handleGenerate}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <NubiMascot
              size={72}
              mood="curious"
              activity="curious"
              label={tr.mascot.label}
            />
            <div style={{ flex: 1, minWidth: 220 }}>
              <label className="form-label" htmlFor="creator-goal-input" style={{ fontSize: "0.95rem" }}>
                {tr.creator.promptLabel}
              </label>
              <div className="form-hint" style={{ marginTop: 4 }}>
                {locale === "pt-BR"
                  ? "Não precisa escrever termos técnicos nem JSON. Escreva do seu jeito!"
                  : "No technical jargon or JSON needed. Just describe it in your own words!"}
              </div>
            </div>
          </div>

          <textarea
            id="creator-goal-input"
            className="textarea"
            data-testid="creator-goal-input"
            style={{ minHeight: 112, fontSize: "0.96rem" }}
            placeholder={tr.creator.promptPlaceholder}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            required
          />

          <div className="creator-chips" role="group" aria-label={tr.launcher.templatesTitle}>
            {starterChips.map((chip) => (
              <button
                type="button"
                key={chip.title}
                className="creator-chip"
                onClick={() => setGoal(chip.prompt)}
              >
                <Sparkles size={13} aria-hidden="true" />
                {chip.title}
              </button>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              marginTop: 4,
            }}
          >
            <div style={{ minWidth: 260, flex: "0 1 320px" }}>
              <label className="form-label" htmlFor="creator-provider-select">
                {tr.creator.providerLabel}
              </label>
              <select
                id="creator-provider-select"
                className="select"
                style={{ marginTop: 6 }}
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
              >
                <option value="">{tr.creator.autoProvider}</option>
                <option value="local-template">{tr.creator.localTemplate}</option>
                {readyProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} ({p.defaultModel})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              data-testid="btn-generate-blueprint"
              disabled={!goal.trim()}
              style={{ minHeight: 42, padding: "0 20px" }}
            >
              <Sparkles size={16} aria-hidden="true" />
              {tr.creator.generate}
            </button>
          </div>
        </form>
      )}

      {step === "generating" && (
        <div className="card card-static creator-generating" role="status" aria-live="polite">
          <NubiMascot size={116} mood="thinking" activity="thinking" label={tr.creator.generatingTitle} />
          <h3 style={{ margin: 0 }}>{tr.creator.generatingTitle}</h3>
          <p style={{ margin: 0, color: "var(--text-secondary)", maxWidth: "46ch" }}>
            {locale === "pt-BR" ? "Você pode mudar de tela e voltar aqui. A equipe só será ativada após sua revisão." : "You can switch panels and return here. The team needs your review before activation."}
            <br/><span role="timer" aria-live="off">{elapsed}s</span>
            {elapsed >= 15 && (locale === "pt-BR" ? " · Ainda aguardando a proposta." : " · Still waiting for the proposal.")}
          </p>
        </div>
      )}

      {step === "review" && blueprint && (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card card-static">
            {reason && <p className="chat-error" role="status">
              {locale === "pt-BR" ? ({
                no_provider:"Não encontrei uma conexão de IA disponível.",
                invalid_response:"A IA respondeu sem uma proposta válida.",
                provider_error:"A consulta ao provedor falhou.",
                timeout:"O provedor não concluiu a proposta em dois minutos."
              } as Record<string,string>)[reason] : ({
                no_provider:"No AI provider is available.", invalid_response:"The provider did not return a valid proposal.",
                provider_error:"The provider request failed.", timeout:"The provider did not finish within two minutes."
              } as Record<string,string>)[reason]}
              {locale === "pt-BR" ? " Esta sugestão foi montada localmente. Nenhum agente foi ativado." : " This draft was prepared locally. No agents were activated."}
            </p>}
            <div className="blueprint-header">
              <div style={{ flex: 1, minWidth: 240, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span
                    className={`badge ${blueprint.generatedBy === "ai" ? "badge-mint" : "badge-amber"}`}
                    data-testid="blueprint-source-badge"
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {blueprint.generatedBy === "ai"
                      ? tr.creator.sourceAi(blueprint.modelUsed || blueprint.providerUsed || "AI")
                      : tr.creator.sourceTemplate}
                  </span>
                  {blueprint.generatedBy !== "ai" && (
                    <button type="button" className="btn btn-sm btn-soft" onClick={onOpenProviders}>
                      <Plug size={12} aria-hidden="true" />
                      {tr.creator.connectProvider}
                    </button>
                  )}
                </div>

                <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="bp-team-name">
                      {tr.creator.teamName}
                    </label>
                    <input
                      id="bp-team-name"
                      className="input"
                      data-testid="blueprint-team-name"
                      value={blueprint.teamName}
                      onChange={(e) => setBlueprint({ ...blueprint, teamName: e.target.value })}
                    />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="bp-room-title">
                      {tr.creator.roomTitle}
                    </label>
                    <input
                      id="bp-room-title"
                      className="input"
                      value={blueprint.roomTitle}
                      onChange={(e) => setBlueprint({ ...blueprint, roomTitle: e.target.value })}
                    />
                  </div>
                </div>

                <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  {blueprint.summary}
                </p>

                {blueprint.collaborationPlan && (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--accent-lavender-soft)",
                      color: "var(--accent-lavender-text)",
                      fontSize: "0.82rem",
                      lineHeight: 1.45,
                    }}
                  >
                    <strong>{tr.creator.collaborationPlan}:</strong> {blueprint.collaborationPlan}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setStep("describe")}
                  disabled={activating}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  {tr.creator.regenerate}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="btn-activate-team"
                  onClick={handleActivate}
                  disabled={activating || blueprint.agents.length === 0}
                >
                  {activating ? (
                    <RefreshCw size={15} className="spin-soft" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 size={15} aria-hidden="true" />
                  )}
                  {activating ? tr.creator.activating : tr.creator.activateTeam}
                </button>
              </div>
            </div>
          </section>

          <section aria-labelledby="bp-agents-heading">
            <h3 id="bp-agents-heading" className="section-title">
              {tr.creator.agentsHeading(blueprint.agents.length)}
            </h3>
            <div className="blueprint-grid">
              {blueprint.agents.map((ag, idx) => (
                <article
                  key={`${ag.name}-${idx}`}
                  className="blueprint-agent-card"
                  data-testid={`blueprint-agent-${idx}`}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <NubiMascot
                      size={72}
                      variant={ag.avatarVariant}
                      accessory={ag.avatarAccessory}
                      eyes={ag.avatarEyes}
                      accentColor={ag.accentColor}
                      activity="birth"
                      label={`${ag.name} avatar`}
                    />
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                      <input
                        className="input"
                        style={{ minHeight: 32, padding: "4px 10px", fontWeight: 700 }}
                        aria-label={tr.creator.nameField}
                        value={ag.name}
                        onChange={(e) => updateAgent(idx, { name: e.target.value })}
                      />
                      <input
                        className="input"
                        style={{ minHeight: 30, padding: "4px 10px", fontSize: "0.78rem" }}
                        aria-label={tr.creator.roleField}
                        value={ag.role}
                        onChange={(e) => updateAgent(idx, { role: e.target.value })}
                      />
                    </div>
                    {blueprint.agents.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon btn-danger"
                        title={tr.creator.removeAgent}
                        aria-label={tr.creator.removeAgent}
                        onClick={() => removeAgent(idx)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div>
                    <div className="field-label" style={{ marginTop: 0 }}>{tr.agents.species}</div>
                    <div className="blueprint-mini-picker">
                      {SPECIES_OPTIONS.slice(0, 10).map((sp) => (
                        <button
                          type="button"
                          key={sp.id}
                          className="choice-btn"
                          style={{ width: 34, height: 34, minHeight: 34, padding: 2 }}
                          aria-pressed={ag.avatarVariant === sp.id}
                          aria-label={locale === "pt-BR" ? sp.label.pt : sp.label.en}
                          title={locale === "pt-BR" ? sp.label.pt : sp.label.en}
                          onClick={() => updateAgent(idx, { avatarVariant: sp.id })}
                        >
                          <NubiMascot size={24} variant={sp.id} accessory="none" accentColor={ag.accentColor} animated={false} label="" />
                        </button>
                      ))}
                    </div>
                    <div className="blueprint-mini-picker" style={{ marginTop: 6 }}>
                      {ACCENT_PALETTE.slice(0, 8).map((sw) => (
                        <button
                          type="button"
                          key={sw.color}
                          className="palette-dot"
                          style={{ background: sw.color }}
                          aria-pressed={ag.accentColor.toUpperCase() === sw.color.toUpperCase()}
                          aria-label={locale === "pt-BR" ? sw.label.pt : sw.label.en}
                          title={locale === "pt-BR" ? sw.label.pt : sw.label.en}
                          onClick={() => updateAgent(idx, { accentColor: sw.color })}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor={`bp-agent-pers-${idx}`}>
                      {tr.creator.personalityField}
                    </label>
                    <textarea
                      id={`bp-agent-pers-${idx}`}
                      className="textarea"
                      style={{ minHeight: 62, fontSize: "0.8rem" }}
                      value={ag.personality}
                      onChange={(e) => updateAgent(idx, { personality: e.target.value })}
                    />
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <span className="badge badge-lavender">
                      <Cpu size={11} aria-hidden="true" />
                      {ag.recommendedProviderId} · {ag.recommendedModel}
                    </span>
                    <select
                      className="select"
                      style={{ width: "auto", minHeight: 30, fontSize: "0.75rem", padding: "2px 26px 2px 8px" }}
                      aria-label={tr.creator.autonomyField}
                      value={ag.autonomyLevel}
                      onChange={(e) =>
                        updateAgent(idx, {
                          autonomyLevel: e.target.value as BlueprintAgentSpec["autonomyLevel"],
                        })
                      }
                    >
                      <option value="supervised">{tr.labels.autonomySupervised}</option>
                      <option value="balanced">{tr.labels.autonomyBalanced}</option>
                      <option value="autonomous">{tr.labels.autonomyAutonomous}</option>
                    </select>
                  </div>

                  {ag.modelReason && (
                    <div className="form-hint">
                      <strong>{tr.creator.modelReasonLabel}:</strong> {ag.modelReason}
                    </div>
                  )}

                  {ag.initialMemories.length > 0 && (
                    <div style={{ fontSize: "0.76rem", color: "var(--text-secondary)" }}>
                      <strong>{tr.creator.memoriesLabel}:</strong>
                      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                        {ag.initialMemories.map((mem, mIdx) => (
                          <li key={mIdx}>{mem}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {ag.recommendedSkills.map((sk) => (
                      <span key={sk} className="badge badge-mint">
                        <Puzzle size={10} aria-hidden="true" />
                        {sk}
                      </span>
                    ))}
                    {ag.allowedTools.slice(0, 4).map((tool) => (
                      <span key={tool} className="badge">
                        {tool}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>

          {blueprint.automations.length > 0 && (
            <section className="card card-static" aria-labelledby="bp-autos-heading">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                <h3 id="bp-autos-heading" className="section-title" style={{ margin: 0 }}>
                  <CalendarClock size={17} color="var(--accent-lavender-strong)" aria-hidden="true" />
                  {tr.creator.automationsHeading}
                </h3>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: "0.82rem", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    data-testid="activate-schedules"
                    checked={activateAutomations}
                    onChange={(e) => setActivateAutomations(e.target.checked)}
                  />
                  {tr.creator.activateAutomations}
                </label>
              </div>
              <div className="grid-2">
                {blueprint.automations.map((auto, i) => (
                  <div key={`${auto.name}-${i}`} className="blueprint-automation-card">
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>{auto.name}</div>
                      <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: 3 }}>
                        {auto.description || auto.prompt}
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                        <span className="badge badge-lavender">@{auto.agentName}</span>
                        <span className="badge badge-sky">{tr.creator.everyInterval(auto.intervalSeconds)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default AgentCreatorPanel;
