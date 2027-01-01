import React, { useCallback, useEffect, useState } from "react";
import { CalendarClock, Pause, Play, Plus, SlidersHorizontal, Trash2, Workflow, Zap } from "lucide-react";
import { nubiRpc, subscribeNubiEvents } from "../api/bridge";
import type { AutomationWorkflow, Notify, ScheduledJob } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface RoutinesSanctuaryPanelProps {
  locale: Locale;
  agentId?: string | null;
  roomId?: string | null;
  fallbackSchedules?: ScheduledJob[];
  onOpenFullAutomations: (target?: { tab?: "builder" | "classic"; workflowId?: string | null }) => void;
  onRefreshCore?: () => Promise<void>;
  onNotify: Notify;
}

const INTERVAL_OPTIONS = [
  { seconds: 3600, labelPt: "A cada 1 hora", labelEn: "Every 1 hour" },
  { seconds: 21600, labelPt: "A cada 6 horas", labelEn: "Every 6 hours" },
  { seconds: 86400, labelPt: "Todo dia", labelEn: "Daily" },
  { seconds: 604800, labelPt: "Toda semana", labelEn: "Weekly" },
];

export const RoutinesSanctuaryPanel: React.FC<RoutinesSanctuaryPanelProps> = ({
  locale,
  agentId,
  roomId,
  fallbackSchedules = [],
  onOpenFullAutomations,
  onRefreshCore,
  onNotify,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale).nubi2.routines;
  const [jobs, setJobs] = useState<ScheduledJob[]>(fallbackSchedules);
  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>([]);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState(86400);
  const [busy, setBusy] = useState(false);

  const loadJobs = useCallback(async () => {
    try {
      const [list, wfs] = await Promise.all([
        nubiRpc<ScheduledJob[]>("list_schedules"),
        nubiRpc<AutomationWorkflow[]>("list_workflows").catch(() => [] as AutomationWorkflow[]),
      ]);
      if (Array.isArray(list)) {
        setJobs(list);
      }
      if (Array.isArray(wfs)) {
        setWorkflows(wfs);
      }
    } catch (err) {
      if (fallbackSchedules.length > 0) {
        setJobs(fallbackSchedules);
      } else {
        onNotify(String(err), "error");
      }
    }
  }, [onNotify, fallbackSchedules]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    return subscribeNubiEvents((ev) => {
      if (
        ev.topic === "schedule.updated" ||
        ev.topic === "schedule.executed" ||
        ev.topic === "workflow.updated"
      ) {
        void loadJobs();
      }
    });
  }, [loadJobs]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || !agentId) {
      if (!agentId) onNotify(pt ? "Conecte uma IA primeiro no Início." : "Connect an AI on Home first.", "info");
      return;
    }
    setBusy(true);
    try {
      await nubiRpc("create_schedule", {
        name: name.trim() || cleanPrompt.slice(0, 42),
        cronExpr: intervalSeconds === 86400 ? "0 9 * * *" : "0 * * * *",
        intervalSeconds,
        agentId,
        roomId: roomId ?? null,
        prompt: cleanPrompt,
        proactive: true,
      });
      setName("");
      setPrompt("");
      await loadJobs();
      await onRefreshCore?.();
      onNotify(pt ? "Rotina criada!" : "Routine created!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (job: ScheduledJob) => {
    try {
      await nubiRpc("toggle_schedule", { id: job.id, enabled: !job.enabled });
      await loadJobs();
      await onRefreshCore?.();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await nubiRpc("delete_schedule", { id });
      await loadJobs();
      await onRefreshCore?.();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleRunNow = async (id: string) => {
    setBusy(true);
    try {
      await nubiRpc("run_schedule_now", { id });
      await loadJobs();
      await onRefreshCore?.();
      onNotify(pt ? "Rotina executada!" : "Routine ran!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWorkflow = async (wf: AutomationWorkflow) => {
    try {
      await nubiRpc("toggle_workflow", { id: wf.id, enabled: !wf.enabled });
      await loadJobs();
      await onRefreshCore?.();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleRunWorkflow = async (wf: AutomationWorkflow) => {
    setBusy(true);
    try {
      await nubiRpc("run_workflow_now", { id: wf.id });
      await loadJobs();
      await onRefreshCore?.();
      onNotify(pt ? "Fluxo executado!" : "Workflow ran!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWorkflow = async (id: string) => {
    try {
      await nubiRpc("delete_workflow", { id });
      await loadJobs();
      await onRefreshCore?.();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  return (
    <section className="nubi2-page" data-testid="routines-sanctuary-panel">
      <header className="nubi2-page-head">
        <div>
          <h2>
            <CalendarClock size={22} aria-hidden="true" />
            {tr.title}
          </h2>
          <p>{tr.subtitle}</p>
        </div>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          onClick={() => onOpenFullAutomations({ tab: jobs.length > 0 && workflows.length === 0 ? "classic" : "builder" })}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          {tr.openFullBtn}
        </button>
      </header>

      <form className="nubi2-routine-creator" onSubmit={handleCreate}>
        <div className="nubi2-routine-inputs">
          <input
            className="input nubi2-pill-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr.namePlaceholder}
          />
          <input
            className="input nubi2-pill-input"
            data-testid="routine-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={tr.promptPlaceholder}
          />
        </div>
        <div className="nubi2-routine-controls">
          <select
            className="input nubi2-select"
            value={intervalSeconds}
            onChange={(e) => setIntervalSeconds(Number(e.target.value))}
          >
            {INTERVAL_OPTIONS.map((opt) => (
              <option key={opt.seconds} value={opt.seconds}>
                {pt ? opt.labelPt : opt.labelEn}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary" disabled={busy || !prompt.trim()}>
            <Plus size={15} aria-hidden="true" />
            {tr.createBtn}
          </button>
        </div>
      </form>

      {jobs.length === 0 && workflows.length === 0 ? (
        <div className="nubi2-empty-card">{tr.empty}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {jobs.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "0.9rem" }}>
                  {pt ? `Rotinas agendadas (${jobs.length})` : `Scheduled routines (${jobs.length})`}
                </strong>
                <button
                  type="button"
                  className="btn btn-sm btn-plain"
                  onClick={() => onOpenFullAutomations({ tab: "classic" })}
                >
                  {pt ? "Ver no editor completo" : "Open in full editor"}
                </button>
              </div>
              <div className="nubi2-routine-grid">
                {jobs.map((job) => (
                  <article key={job.id} className={`nubi2-routine-card ${job.enabled ? "" : "is-paused"}`}>
                    <div className="nubi2-routine-card-head">
                      <div>
                        <strong>{job.name}</strong>
                        <span className="nubi2-routine-meta">
                          {tr.every(job.intervalSeconds)} · {job.enabled ? tr.active : tr.paused}
                        </span>
                      </div>
                      <span className={`nubi2-status-dot ${job.enabled ? "is-live" : ""}`} aria-hidden="true" />
                    </div>
                    <p className="nubi2-routine-prompt">{job.prompt}</p>
                    {job.lastResult && <div className="nubi2-routine-last">{job.lastResult.slice(0, 140)}</div>}
                    <div className="nubi2-card-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        disabled={busy}
                        onClick={() => void handleRunNow(job.id)}
                      >
                        <Zap size={13} aria-hidden="true" />
                        {pt ? "Executar" : "Run"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        aria-label={job.enabled ? (pt ? "Pausar" : "Pause") : (pt ? "Retomar" : "Resume")}
                        onClick={() => void handleToggle(job)}
                      >
                        {job.enabled ? <Pause size={14} /> : <Play size={14} />}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        aria-label={pt ? "Excluir" : "Delete"}
                        onClick={() => void handleDelete(job.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {workflows.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="routines-workflows-section">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "0.9rem", display: "flex", alignItems: "center", gap: 6 }}>
                  <Workflow size={15} aria-hidden="true" />
                  {pt ? `Fluxos visuais (${workflows.length})` : `Visual workflows (${workflows.length})`}
                </strong>
                <button
                  type="button"
                  className="btn btn-sm btn-plain"
                  onClick={() => onOpenFullAutomations({ tab: "builder" })}
                >
                  {pt ? "Abrir construtor" : "Open builder"}
                </button>
              </div>
              <div className="nubi2-routine-grid">
                {workflows.map((wf) => (
                  <article key={wf.id} className={`nubi2-routine-card ${wf.enabled ? "" : "is-paused"}`}>
                    <div className="nubi2-routine-card-head">
                      <div>
                        <strong>{wf.name}</strong>
                        <span className="nubi2-routine-meta">
                          {wf.steps.length} {pt ? "etapa(s)" : "step(s)"} · {wf.enabled ? tr.active : tr.paused}
                        </span>
                      </div>
                      <span className={`nubi2-status-dot ${wf.enabled ? "is-live" : ""}`} aria-hidden="true" />
                    </div>
                    <p className="nubi2-routine-prompt">{wf.description || wf.goal}</p>
                    <div className="nubi2-card-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        disabled={busy}
                        onClick={() => void handleRunWorkflow(wf)}
                      >
                        <Zap size={13} aria-hidden="true" />
                        {pt ? "Executar" : "Run"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        onClick={() => onOpenFullAutomations({ tab: "builder", workflowId: wf.id })}
                      >
                        <SlidersHorizontal size={13} aria-hidden="true" />
                        {pt ? "Editar" : "Edit"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        aria-label={wf.enabled ? (pt ? "Pausar" : "Pause") : (pt ? "Retomar" : "Resume")}
                        onClick={() => void handleToggleWorkflow(wf)}
                      >
                        {wf.enabled ? <Pause size={14} /> : <Play size={14} />}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-plain"
                        aria-label={pt ? "Excluir" : "Delete"}
                        onClick={() => void handleDeleteWorkflow(wf.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
