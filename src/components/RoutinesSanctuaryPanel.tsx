import React, { useCallback, useEffect, useState } from "react";
import { CalendarClock, Pause, Play, Plus, SlidersHorizontal, Trash2, Zap } from "lucide-react";
import { nubiRpc } from "../api/bridge";
import type { Notify, ScheduledJob } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface RoutinesSanctuaryPanelProps {
  locale: Locale;
  agentId?: string | null;
  roomId?: string | null;
  fallbackSchedules?: ScheduledJob[];
  onOpenFullAutomations: () => void;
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
  onNotify,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale).nubi2.routines;
  const [jobs, setJobs] = useState<ScheduledJob[]>(fallbackSchedules);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState(86400);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (fallbackSchedules.length > 0) {
      setJobs((prev) => (prev.length === 0 ? fallbackSchedules : prev));
    }
  }, [fallbackSchedules]);

  const loadJobs = useCallback(async () => {
    try {
      const list = await nubiRpc<ScheduledJob[]>("list_schedules");
      if (Array.isArray(list)) {
        setJobs(list.length > 0 ? list : fallbackSchedules);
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
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await nubiRpc("delete_schedule", { id });
      await loadJobs();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleRunNow = async (id: string) => {
    setBusy(true);
    try {
      await nubiRpc("run_schedule_now", { id });
      await loadJobs();
      onNotify(pt ? "Rotina executada!" : "Routine ran!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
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
        <button type="button" className="btn btn-soft btn-sm" onClick={onOpenFullAutomations}>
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

      {jobs.length === 0 ? (
        <div className="nubi2-empty-card">{tr.empty}</div>
      ) : (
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
      )}
    </section>
  );
};
