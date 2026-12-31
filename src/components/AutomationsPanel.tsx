import React, { useCallback, useEffect, useState } from "react";
import {
  AgentProfile,
  AutomationWorkflow,
  ChatRoom,
  CreateWorkflowInput,
  Notify,
  ProviderConfig,
  ReusableTemplate,
  WorkflowBlueprintResponse,
  WorkflowConditionKind,
  WorkflowOnError,
  WorkflowRunRecord,
  WorkflowStep,
  WorkflowStepKind,
  WorkflowTriggerKind,
  ScheduledJob,
} from "../types/nubi";
import { isEvent, nubiRpc, subscribeNubiEvents } from "../api/bridge";
import { Locale, t } from "../i18n/translations";
import { MascotActivity, NubiMascot } from "./NubiMascot";
import { AutomationAndComputerPanel } from "./AutomationAndGovernancePanels";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BookmarkPlus,
  CalendarClock,
  CheckCircle2,
  History,
  LayoutTemplate,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  Workflow,
} from "lucide-react";

interface WorkflowStepEvent {
  workflowId: string;
  runId: string;
  stepId: string;
  stepIndex: number;
  agentId: string;
  activity: MascotActivity;
  status: string;
}

interface AutomationsPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  rooms: ChatRoom[];
  providers: ProviderConfig[];
  initialGoal?: string;
  initialTab?: TabId;
  initialWorkflowId?: string | null;
  onClearInitialGoal?: () => void;
  onClearInitialSelection?: () => void;
  onRefreshCore: () => Promise<void>;
  onOpenCreatorWithPrompt: (prompt: string) => void;
  onNotify: Notify;
}

type TabId = "builder" | "runs" | "templates" | "classic";

const emptyStep = (agentId: string, idx: number): WorkflowStep => ({
  id: `step-${Date.now()}-${idx}`,
  name: `Passo ${idx + 1}`,
  kind: "agent_task",
  agentId,
  instructions: "",
  conditionKind: "always",
  conditionValue: "",
  maxRetries: 1,
  onError: "stop",
  fallbackAgentId: null,
  requireApproval: false,
  notePath: "nota-automacao.md",
});

const emptyDraft = (agentId: string, roomId: string | null): CreateWorkflowInput => ({
  name: "",
  description: "",
  goal: "",
  triggerKind: "manual",
  triggerConfig: { intervalSeconds: 86400, eventTopic: "on_message", filterKeyword: "" },
  roomId,
  steps: [emptyStep(agentId, 0)],
  enabled: false,
  proactive: true,
  generatedBy: "manual",
});

export const AutomationsPanel: React.FC<AutomationsPanelProps> = ({
  locale,
  agents,
  rooms,
  providers,
  initialGoal,
  initialTab,
  initialWorkflowId,
  onClearInitialGoal,
  onClearInitialSelection,
  onRefreshCore,
  onOpenCreatorWithPrompt,
  onNotify,
}) => {
  const tr = t(locale);
  const [tab, setTab] = useState<TabId>(initialTab ?? "builder");
  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [templates, setTemplates] = useState<ReusableTemplate[]>([]);
  const [schedulesCount, setSchedulesCount] = useState(0);

  const defaultAgentId = agents[0]?.id ?? "";
  const defaultRoomId = rooms[0]?.id ?? null;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CreateWorkflowInput>(() =>
    emptyDraft(defaultAgentId, defaultRoomId)
  );
  const [nlGoal, setNlGoal] = useState(initialGoal ?? "");
  const [generating, setGenerating] = useState(false);
  const [generationMeta, setGenerationMeta] = useState<{
    generatedBy: string;
    modelUsed?: string | null;
    explanation: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [liveStepState, setLiveStepState] = useState<
    Record<string, { activity: MascotActivity; status: string }>
  >({});

  useEffect(() => {
    if (!defaultAgentId) return;
    setDraft((prev) => {
      const needsFix = prev.steps.some((s) => !s.agentId || !agents.some((a) => a.id === s.agentId));
      if (!needsFix) return prev;
      return {
        ...prev,
        steps: prev.steps.map((s) =>
          !s.agentId || !agents.some((a) => a.id === s.agentId)
            ? { ...s, agentId: defaultAgentId }
            : s,
        ),
      };
    });
  }, [defaultAgentId, agents]);

  useEffect(() => {
    if (initialGoal && initialGoal.trim()) {
      setNlGoal(initialGoal);
      setTab("builder");
      onClearInitialGoal?.();
    }
  }, [initialGoal, onClearInitialGoal]);

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
    if (initialWorkflowId && workflows.length > 0) {
      const found = workflows.find((w) => w.id === initialWorkflowId);
      if (found) {
        selectWorkflow(found);
        setTab("builder");
        onClearInitialSelection?.();
      }
    } else if (initialTab && !initialWorkflowId) {
      onClearInitialSelection?.();
    }
  }, [initialTab, initialWorkflowId, workflows, onClearInitialSelection]);

  const loadAll = useCallback(async () => {
    try {
      const [wf, rn, tpl, sch] = await Promise.all([
        nubiRpc<AutomationWorkflow[]>("list_workflows"),
        nubiRpc<WorkflowRunRecord[]>("list_workflow_runs", { limit: 40 }),
        nubiRpc<ReusableTemplate[]>("list_templates"),
        nubiRpc<ScheduledJob[]>("list_schedules").catch(() => [] as ScheduledJob[]),
      ]);
      const safeWf = Array.isArray(wf) ? wf : [];
      setWorkflows(safeWf);
      setRuns(Array.isArray(rn) ? rn : []);
      setTemplates(Array.isArray(tpl) ? tpl : []);
      setSchedulesCount(Array.isArray(sch) ? sch.length : 0);
      if (!selectedId && safeWf.length > 0) {
        const first = initialWorkflowId
          ? safeWf.find((w) => w.id === initialWorkflowId) ?? safeWf[0]
          : safeWf[0];
        setSelectedId(first.id);
        setDraft({
          name: first.name,
          description: first.description,
          goal: first.goal,
          triggerKind: first.triggerKind,
          triggerConfig: first.triggerConfig ?? {},
          roomId: first.roomId ?? null,
          steps: first.steps,
          enabled: first.enabled,
          proactive: first.proactive,
          generatedBy: first.generatedBy,
        });
      }
    } catch (err) {
      onNotify(String(err), "error");
    }
  }, [onNotify, selectedId, initialWorkflowId]);

  useEffect(() => {
    void loadAll();
    const unsub = subscribeNubiEvents((ev) => {
      const stepEv = isEvent<WorkflowStepEvent>(ev, "workflow.step");
      if (stepEv?.stepId) {
        setLiveStepState((prev) => ({
          ...prev,
          [stepEv.stepId]: { activity: stepEv.activity, status: stepEv.status },
        }));
        return;
      }
      if (
        ev.topic === "workflow.updated" ||
        ev.topic === "schedule.updated" ||
        ev.topic === "schedule.executed"
      ) {
        void loadAll();
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectWorkflow = (wf: AutomationWorkflow) => {
    setSelectedId(wf.id);
    setLiveStepState({});
    setGenerationMeta(null);
    setDraft({
      name: wf.name,
      description: wf.description,
      goal: wf.goal,
      triggerKind: wf.triggerKind,
      triggerConfig: wf.triggerConfig ?? {},
      roomId: wf.roomId ?? null,
      steps: wf.steps,
      enabled: wf.enabled,
      proactive: wf.proactive,
      generatedBy: wf.generatedBy,
    });
  };

  const startNewWorkflow = () => {
    setSelectedId(null);
    setLiveStepState({});
    setGenerationMeta(null);
    setDraft(emptyDraft(defaultAgentId, defaultRoomId));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlGoal.trim() || generating) return;
    setGenerating(true);
    try {
      const resp = await nubiRpc<WorkflowBlueprintResponse>("generate_workflow_blueprint", {
        goal: nlGoal.trim(),
        locale,
        providerId: providers.find((p) => p.lastStatus === "ready")?.id ?? null,
        roomId: defaultRoomId,
      });
      setSelectedId(null);
      setLiveStepState({});
      setDraft(resp.workflow);
      setGenerationMeta({
        generatedBy: resp.generatedBy,
        modelUsed: resp.modelUsed,
        explanation: resp.explanation,
      });
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async (): Promise<string | null> => {
    if (!draft.name.trim() || draft.steps.length === 0 || saving) return null;
    setSaving(true);
    try {
      let saved: AutomationWorkflow;
      if (selectedId) {
        saved = await nubiRpc<AutomationWorkflow>("update_workflow", {
          id: selectedId,
          input: draft,
        });
      } else {
        saved = await nubiRpc<AutomationWorkflow>("create_workflow", draft as unknown as Record<string, unknown>);
      }
      setSelectedId(saved.id);
      onNotify(tr.automations.workflowSaved, "success");
      await loadAll();
      return saved.id;
    } catch (err) {
      onNotify(String(err), "error");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    if (running) return;
    let id = selectedId;
    if (!id) {
      if (!draft.name.trim()) return;
      id = await handleSave();
      if (!id) return;
    }
    setRunning(true);
    setLiveStepState({});
    try {
      const run = await nubiRpc<WorkflowRunRecord>("run_workflow_now", { id });
      const nextState: Record<string, { activity: MascotActivity; status: string }> = {};
      for (const sr of run.stepResults) {
        nextState[sr.stepId] = {
          activity:
            sr.status === "failed"
              ? "alert"
              : sr.status === "awaiting_approval"
                ? "curious"
                : sr.status === "skipped"
                  ? "idle"
                  : "done",
          status: sr.status,
        };
      }
      setLiveStepState(nextState);
      await loadAll();
      await onRefreshCore();
      onNotify(
        `${run.workflowName}: ${tr.automations.statuses[run.status as keyof typeof tr.automations.statuses] ?? run.status}`,
        run.status === "failed" ? "error" : "success"
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setRunning(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    if (!draft.name.trim()) return;
    try {
      const lead = agents.find((a) => a.id === draft.steps[0]?.agentId);
      await nubiRpc("create_template", {
        kind: "workflow",
        name: draft.name.trim(),
        description: draft.description.trim() || draft.goal.trim() || draft.name.trim(),
        category: "custom",
        iconSpecies: lead?.avatarVariant ?? "cloud",
        accentColor: lead?.accentColor ?? "#8B76F6",
        payloadJson: JSON.stringify(draft),
      });
      await loadAll();
      onNotify(tr.automations.templateSaved, "success");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleUseTemplate = async (tpl: ReusableTemplate) => {
    try {
      const payload = JSON.parse(tpl.payloadJson) as Record<string, unknown>;
      if (tpl.kind === "team" && typeof payload.prompt === "string") {
        onOpenCreatorWithPrompt(payload.prompt);
        return;
      }
      if (tpl.kind === "agent") {
        const readyProv = providers.find((p) => p.enabled && p.lastStatus === "ready");
        await nubiRpc("create_agent", {
          name: String(payload.name ?? tpl.name),
          role: String(payload.role ?? tpl.description),
          personality: String(payload.personality ?? tpl.description),
          avatarVariant: String(payload.avatarVariant ?? tpl.iconSpecies),
          avatarAccessory: String(payload.avatarAccessory ?? "none"),
          avatarEyes: String(payload.avatarEyes ?? "round"),
          accentColor: String(payload.accentColor ?? tpl.accentColor),
          providerId: readyProv?.id ?? "auto",
          model: "",
          inheritProviderModel: true,
          autonomyLevel: String(payload.autonomyLevel ?? "balanced"),
          allowedTools: Array.isArray(payload.allowedTools)
            ? payload.allowedTools
            : ["delegate_task", "remember_fact", "read_file"],
        });
        await onRefreshCore();
        onNotify(tr.toasts.agentCreated(String(payload.name ?? tpl.name)), "success");
        return;
      }
      // Workflow template -> load straight into visual builder
      const rawSteps = Array.isArray(payload.steps) ? (payload.steps as WorkflowStep[]) : [];
      const mappedSteps = rawSteps.map((s, idx) => ({
        ...emptyStep(defaultAgentId, idx),
        ...s,
        agentId: agents.some((a) => a.id === s.agentId) ? s.agentId : defaultAgentId,
      }));
      setSelectedId(null);
      setDraft({
        name: String(payload.name ?? tpl.name),
        description: String(payload.description ?? tpl.description),
        goal: String(payload.goal ?? tpl.description),
        triggerKind: (String(payload.triggerKind ?? "manual") as WorkflowTriggerKind),
        triggerConfig: (payload.triggerConfig as CreateWorkflowInput["triggerConfig"]) ?? {},
        roomId: defaultRoomId,
        steps: mappedSteps.length > 0 ? mappedSteps : [emptyStep(defaultAgentId, 0)],
        enabled: false,
        proactive: payload.proactive !== false,
        generatedBy: "template",
      });
      setTab("builder");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const updateStep = (idx: number, patch: Partial<WorkflowStep>) => {
    setDraft((prev) => {
      const next = [...prev.steps];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, steps: next };
    });
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    setDraft((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.steps.length) return prev;
      const next = [...prev.steps];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, steps: next };
    });
  };

  const statusBadgeClass = (st: string) =>
    st === "completed"
      ? "badge-mint"
      : st === "recovered" || st === "awaiting_approval"
        ? "badge-amber"
        : st === "failed"
          ? "badge-rose"
          : "badge-lavender";

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Workflow size={20} color="var(--accent-lavender-strong)" aria-hidden="true" />
            {tr.automations.title}
          </h2>
          <p>{tr.automations.intro}</p>
        </div>
        <div className="seg-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === "builder"}
            data-testid="tab-automations-builder"
            className={`seg-tab ${tab === "builder" ? "active" : ""}`}
            onClick={() => setTab("builder")}
          >
            <Wand2 size={14} aria-hidden="true" />
            {tr.automations.tabBuilder}
          </button>
          <button
            role="tab"
            aria-selected={tab === "runs"}
            data-testid="tab-automations-runs"
            className={`seg-tab ${tab === "runs" ? "active" : ""}`}
            onClick={() => setTab("runs")}
          >
            <History size={14} aria-hidden="true" />
            {tr.automations.tabRuns} ({runs.length})
          </button>
          <button
            role="tab"
            aria-selected={tab === "templates"}
            data-testid="tab-automations-templates"
            className={`seg-tab ${tab === "templates" ? "active" : ""}`}
            onClick={() => setTab("templates")}
          >
            <LayoutTemplate size={14} aria-hidden="true" />
            {tr.automations.tabTemplates}
          </button>
          <button
            role="tab"
            aria-selected={tab === "classic"}
            className={`seg-tab ${tab === "classic" ? "active" : ""}`}
            onClick={() => setTab("classic")}
          >
            <CalendarClock size={14} aria-hidden="true" />
            {tr.automations.tabClassic} ({schedulesCount})
          </button>
        </div>
      </div>

      {tab === "builder" && (
        <>
          {/* Natural-language workflow generator */}
          <form className="launcher-quick-bar" onSubmit={handleGenerate}>
            <Sparkles size={18} color="var(--accent-lavender-strong)" aria-hidden="true" />
            <input
              className="launcher-quick-input"
              data-testid="workflow-nl-input"
              value={nlGoal}
              onChange={(e) => setNlGoal(e.target.value)}
              placeholder={tr.automations.nlPlaceholder}
              aria-label={tr.automations.nlPlaceholder}
            />
            <button
              type="submit"
              className="btn btn-primary"
              data-testid="btn-generate-workflow"
              disabled={generating || !nlGoal.trim()}
            >
              {generating ? <RefreshCw size={14} className="spin-soft" /> : <Wand2 size={14} />}
              {generating ? tr.automations.generating : tr.automations.generate}
            </button>
          </form>

          {generationMeta && (
            <div className="card card-static" style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span className={`badge ${generationMeta.generatedBy === "ai" ? "badge-mint" : "badge-amber"}`}>
                <Sparkles size={11} aria-hidden="true" />
                {generationMeta.generatedBy === "ai"
                  ? tr.automations.sourceAi(generationMeta.modelUsed || "AI")
                  : tr.automations.sourceLocal}
              </span>
              <span style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
                {generationMeta.explanation}
              </span>
            </div>
          )}

          <div className="workflow-layout">
            {/* Saved workflows list */}
            <aside className="workflow-sidebar">
              <button
                type="button"
                className="btn btn-soft"
                data-testid="btn-new-workflow"
                onClick={startNewWorkflow}
                style={{ width: "100%", justifyContent: "center" }}
              >
                <Plus size={15} />
                {tr.automations.newWorkflow}
              </button>

              {workflows.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  className={`workflow-list-item ${selectedId === wf.id ? "active" : ""}`}
                  data-testid={`workflow-item-${wf.id}`}
                  onClick={() => selectWorkflow(wf)}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <strong style={{ fontSize: "0.85rem" }}>{wf.name}</strong>
                    <span className={`badge ${statusBadgeClass(wf.lastStatus)}`}>
                      {tr.automations.statuses[wf.lastStatus as keyof typeof tr.automations.statuses] ?? wf.lastStatus}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                    {wf.triggerKind} · {wf.steps.length} {locale === "pt-BR" ? "passos" : "steps"}
                  </div>
                </button>
              ))}
            </aside>

            {/* Visual flow canvas */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="card card-static" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <input
                    className="input"
                    data-testid="workflow-name-input"
                    style={{ flex: "1 1 260px", fontWeight: 700, fontSize: "1rem" }}
                    placeholder={locale === "pt-BR" ? "Nome da automação" : "Automation name"}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm" onClick={handleSaveAsTemplate} disabled={!draft.name.trim()}>
                      <BookmarkPlus size={14} />
                      {tr.automations.saveTemplate}
                    </button>
                    {selectedId && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          await nubiRpc("delete_workflow", { id: selectedId });
                          startNewWorkflow();
                          await loadAll();
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-soft"
                      data-testid="btn-save-workflow"
                      onClick={() => void handleSave()}
                      disabled={saving || !draft.name.trim()}
                    >
                      <Save size={14} />
                      {tr.automations.saveWorkflow}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid="btn-run-workflow"
                      onClick={() => void handleRunNow()}
                      disabled={running || !draft.name.trim()}
                    >
                      {running ? <RefreshCw size={14} className="spin-soft" /> : <Play size={14} />}
                      {running ? tr.automations.running : tr.automations.runNow}
                    </button>
                  </div>
                </div>
                <input
                  className="input"
                  style={{ fontSize: "0.84rem" }}
                  placeholder={locale === "pt-BR" ? "Objetivo ou resumo (opcional)" : "Goal or description (optional)"}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>

              <div className="workflow-canvas">
                {/* Trigger Node */}
                <div className="workflow-node is-trigger">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <strong style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.9rem" }}>
                      <CalendarClock size={16} color="var(--accent-lavender-strong)" aria-hidden="true" />
                      {tr.automations.triggerTitle}
                    </strong>
                    <div style={{ display: "flex", gap: 12, fontSize: "0.8rem" }}>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                        {tr.automations.enabledLabel}
                      </label>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={draft.proactive}
                          onChange={(e) => setDraft({ ...draft, proactive: e.target.checked })}
                        />
                        <Bell size={13} aria-hidden="true" />
                        {tr.automations.proactiveLabel}
                      </label>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
                    <select
                      className="select"
                      aria-label={tr.automations.triggerTitle}
                      value={draft.triggerKind}
                      onChange={(e) =>
                        setDraft({ ...draft, triggerKind: e.target.value as WorkflowTriggerKind })
                      }
                    >
                      <option value="manual">{tr.automations.triggerManual}</option>
                      <option value="schedule">{tr.automations.triggerSchedule}</option>
                      <option value="event">{tr.automations.triggerEvent}</option>
                    </select>

                    {draft.triggerKind === "schedule" && (
                      <select
                        className="select"
                        aria-label={tr.automations.intervalLabel}
                        value={draft.triggerConfig.intervalSeconds ?? 86400}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            triggerConfig: {
                              ...draft.triggerConfig,
                              intervalSeconds: Number(e.target.value),
                            },
                          })
                        }
                      >
                        <option value={900}>15 min</option>
                        <option value={3600}>1h</option>
                        <option value={21600}>6h</option>
                        <option value={86400}>24h</option>
                      </select>
                    )}

                    {draft.triggerKind === "event" && (
                      <>
                        <select
                          className="select"
                          aria-label={tr.automations.eventLabel}
                          value={draft.triggerConfig.eventTopic ?? "on_message"}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              triggerConfig: { ...draft.triggerConfig, eventTopic: e.target.value },
                            })
                          }
                        >
                          <option value="on_message">on_message</option>
                        </select>
                        <input
                          className="input"
                          placeholder={tr.automations.keywordLabel}
                          value={draft.triggerConfig.filterKeyword ?? ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              triggerConfig: {
                                ...draft.triggerConfig,
                                filterKeyword: e.target.value,
                              },
                            })
                          }
                        />
                      </>
                    )}

                    <select
                      className="select"
                      aria-label={tr.automations.targetRoom}
                      value={draft.roomId ?? ""}
                      onChange={(e) => setDraft({ ...draft, roomId: e.target.value || null })}
                    >
                      <option value="">{tr.automations.noRoom}</option>
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Step nodes */}
                {draft.steps.map((step, idx) => {
                  const agent = agents.find((a) => a.id === step.agentId) ?? agents[0];
                  const live = liveStepState[step.id];
                  const nodeStateClass =
                    live?.status === "running"
                      ? "is-running"
                      : live?.status === "completed" || live?.status === "recovered"
                        ? "is-done"
                        : live?.status === "failed"
                          ? "is-fail"
                          : "";
                  const activity: MascotActivity =
                    live?.activity ?? (step.kind === "delegate_handoff" ? "collaborating" : "idle");

                  return (
                    <React.Fragment key={step.id}>
                      <div className="workflow-connector" aria-hidden="true">
                        <div className="workflow-connector-line" />
                        <ArrowDown size={14} />
                      </div>

                      <div className={`workflow-node ${nodeStateClass}`} data-testid={`workflow-step-${idx}`}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                          <NubiMascot
                            size={44}
                            variant={agent?.avatarVariant ?? "cloud"}
                            accessory={agent?.avatarAccessory}
                            eyes={agent?.avatarEyes}
                            accentColor={agent?.accentColor ?? "#8B76F6"}
                            activity={activity}
                            animated={Boolean(live) || step.kind === "delegate_handoff"}
                            label={agent ? `${agent.name} avatar` : "Agent"}
                          />
                          <input
                            className="input"
                            style={{ flex: "1 1 180px", fontWeight: 700, minHeight: 34 }}
                            aria-label="Step name"
                            value={step.name}
                            onChange={(e) => updateStep(idx, { name: e.target.value })}
                          />
                          {live && (
                            <span className={`badge ${statusBadgeClass(live.status)}`}>
                              {tr.automations.statuses[live.status as keyof typeof tr.automations.statuses] ?? live.status}
                            </span>
                          )}
                          <div style={{ display: "flex", gap: 4 }}>
                            <button type="button" className="btn btn-sm btn-icon" onClick={() => moveStep(idx, -1)} disabled={idx === 0} aria-label="Move up">
                              <ArrowUp size={13} />
                            </button>
                            <button type="button" className="btn btn-sm btn-icon" onClick={() => moveStep(idx, 1)} disabled={idx === draft.steps.length - 1} aria-label="Move down">
                              <ArrowDown size={13} />
                            </button>
                            {draft.steps.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-sm btn-icon btn-danger"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    steps: prev.steps.filter((_, i) => i !== idx),
                                  }))
                                }
                                aria-label="Delete step"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
                          <select
                            className="select"
                            value={step.kind}
                            onChange={(e) => updateStep(idx, { kind: e.target.value as WorkflowStepKind })}
                          >
                            {(Object.keys(tr.automations.stepKind) as WorkflowStepKind[]).map((k) => (
                              <option key={k} value={k}>
                                {tr.automations.stepKind[k]}
                              </option>
                            ))}
                          </select>

                          <select
                            className="select"
                            value={step.agentId}
                            onChange={(e) => updateStep(idx, { agentId: e.target.value })}
                          >
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>
                                @{a.name} ({a.role})
                              </option>
                            ))}
                          </select>

                          <select
                            className="select"
                            value={step.conditionKind}
                            onChange={(e) =>
                              updateStep(idx, { conditionKind: e.target.value as WorkflowConditionKind })
                            }
                          >
                            {(Object.keys(tr.automations.conditions) as WorkflowConditionKind[]).map((ck) => (
                              <option key={ck} value={ck}>
                                {tr.automations.conditions[ck]}
                              </option>
                            ))}
                          </select>

                          {(step.conditionKind === "previous_contains" ||
                            step.conditionKind === "previous_not_contains") && (
                            <input
                              className="input"
                              placeholder="palavra..."
                              value={step.conditionValue}
                              onChange={(e) => updateStep(idx, { conditionValue: e.target.value })}
                            />
                          )}
                        </div>

                        {step.kind === "write_note" && (
                          <input
                            className="input"
                            placeholder={tr.automations.notePath}
                            value={step.notePath ?? ""}
                            onChange={(e) => updateStep(idx, { notePath: e.target.value })}
                          />
                        )}

                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          <textarea
                            className="textarea"
                            style={{ minHeight: 62, fontSize: "0.84rem" }}
                            value={step.instructions}
                            onChange={(e) => updateStep(idx, { instructions: e.target.value })}
                            placeholder={locale === "pt-BR" ? "O que este agente deve fazer..." : "What this agent should do..."}
                          />
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                updateStep(idx, {
                                  instructions: `${step.instructions}${step.instructions ? " " : ""}{{prev_output}}`,
                                })
                              }
                            >
                              {tr.automations.insertPrev}
                            </button>

                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: "0.78rem" }}>
                              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                {tr.automations.retriesLabel}:
                                <select
                                  className="select"
                                  style={{ width: 64, minHeight: 28, padding: "2px 20px 2px 6px" }}
                                  value={step.maxRetries}
                                  onChange={(e) => updateStep(idx, { maxRetries: Number(e.target.value) })}
                                >
                                  {[0, 1, 2, 3].map((n) => (
                                    <option key={n} value={n}>{n}</option>
                                  ))}
                                </select>
                              </label>
                              <select
                                className="select"
                                style={{ width: "auto", minHeight: 28, fontSize: "0.76rem", padding: "2px 24px 2px 8px" }}
                                value={step.onError}
                                onChange={(e) => updateStep(idx, { onError: e.target.value as WorkflowOnError })}
                              >
                                {(Object.keys(tr.automations.onErrors) as WorkflowOnError[]).map((oe) => (
                                  <option key={oe} value={oe}>
                                    {tr.automations.onErrors[oe]}
                                  </option>
                                ))}
                              </select>
                              {step.onError === "fallback_agent" && (
                                <select
                                  className="select"
                                  style={{ width: "auto", minHeight: 28, fontSize: "0.76rem", padding: "2px 24px 2px 8px" }}
                                  value={step.fallbackAgentId ?? ""}
                                  onChange={(e) => updateStep(idx, { fallbackAgentId: e.target.value || null })}
                                >
                                  <option value="">{tr.automations.fallbackAgent}</option>
                                  {agents.map((a) => (
                                    <option key={a.id} value={a.id}>@{a.name}</option>
                                  ))}
                                </select>
                              )}
                              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                                <input
                                  type="checkbox"
                                  checked={step.requireApproval}
                                  onChange={(e) => updateStep(idx, { requireApproval: e.target.checked })}
                                />
                                <ShieldAlert size={12} aria-hidden="true" />
                                {tr.automations.requireApproval}
                              </label>
                            </div>
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}

                <div className="workflow-connector" aria-hidden="true">
                  <div className="workflow-connector-line" />
                </div>
                <button
                  type="button"
                  className="btn"
                  data-testid="btn-add-workflow-step"
                  style={{ alignSelf: "center" }}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      steps: [...prev.steps, emptyStep(defaultAgentId, prev.steps.length)],
                    }))
                  }
                >
                  <Plus size={15} />
                  {tr.automations.addStep}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === "runs" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {runs.length === 0 ? (
            <div className="empty-state">
              <NubiMascot size={76} mood="curious" animated={false} label={tr.mascot.label} />
              <div>{tr.automations.noRuns}</div>
            </div>
          ) : (
            runs.map((run) => (
              <div key={run.id} className="card card-static" data-testid={`workflow-run-${run.id}`}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                  <div>
                    <strong>{run.workflowName}</strong>
                    <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                      {run.triggerReason} · {new Date(run.startedAt).toLocaleString()}
                    </div>
                  </div>
                  <span className={`badge ${statusBadgeClass(run.status)}`}>
                    {tr.automations.statuses[run.status as keyof typeof tr.automations.statuses] ?? run.status}
                  </span>
                </div>
                {run.summary && (
                  <p style={{ fontSize: "0.82rem", color: "var(--text-secondary)", margin: "0 0 10px" }}>
                    {run.summary}
                  </p>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {run.stepResults.map((sr, i) => (
                    <div
                      key={`${sr.stepId}-${i}`}
                      style={{
                        padding: "8px 10px",
                        borderRadius: "var(--radius-xs)",
                        background: "var(--bg-surface-subtle)",
                        fontSize: "0.78rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <span>
                          <strong>{sr.stepName}</strong> · @{sr.agentName} ({sr.attempts}x)
                        </span>
                        <span className={`badge ${statusBadgeClass(sr.status)}`}>
                          {tr.automations.statuses[sr.status as keyof typeof tr.automations.statuses] ?? sr.status}
                        </span>
                      </div>
                      {(sr.error || sr.output) && (
                        <div style={{ marginTop: 4, color: sr.error ? "var(--accent-rose-text)" : "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                          {sr.error ?? sr.output}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "templates" && (
        <div className="template-grid">
          {templates.map((tpl) => (
            <div key={tpl.id} className="template-card" data-testid={`template-card-${tpl.id}`}>
              <div className="template-card-head">
                <NubiMascot size={42} variant={tpl.iconSpecies} accentColor={tpl.accentColor} animated={false} label="" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="template-card-title">{tpl.name}</div>
                  <span className="badge badge-lavender">{tpl.kind}</span>
                </div>
              </div>
              <div className="template-card-desc">{tpl.description}</div>
              <div style={{ display: "flex", gap: 8, width: "100%", marginTop: "auto" }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void handleUseTemplate(tpl)}
                >
                  <CheckCircle2 size={13} />
                  {tr.automations.useTemplate}
                </button>
                {!tpl.builtin && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      await nubiRpc("delete_template", { id: tpl.id });
                      await loadAll();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "classic" && (
        <AutomationAndComputerPanel
          locale={locale}
          agents={agents}
          rooms={rooms}
          onRefreshCore={onRefreshCore}
          onNotify={(m) => onNotify(m, "info")}
        />
      )}
    </div>
  );
};

export default AutomationsPanel;
