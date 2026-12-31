import React, { useEffect, useState } from "react";
import { Notify, ProviderConfig, ProviderHealthReport, ProviderTurnTest } from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import { nubiRpc } from "../api/bridge";
import { SmartSetupBanner } from "./SmartSetupBanner";
import { formatUserError } from "./chatFeedback";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  MessageSquareText,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";

/** Provider tests run under this scope in the backend, which is how Stop reaches them. */
const TEST_SCOPE = "provider-test";
const MIN_IDLE_SECS = 15;
const MAX_IDLE_SECS = 3600;

type TestState = { status: "running"; startedAt: number } | { status: "done"; result: ProviderTurnTest };

interface ProvidersPanelProps {
  locale: Locale;
  providers: ProviderConfig[];
  onRefresh: () => Promise<void>;
  onNotify: Notify;
}

const failedTest = (error: string): ProviderTurnTest => ({ ok: false, model: "", error, latencyMs: 0 });

export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({
  locale,
  providers,
  onRefresh,
  onNotify,
}) => {
  const tr = t(locale);
  const [reports, setReports] = useState<Record<string, ProviderHealthReport>>({});
  const [cachedModels, setCachedModels] = useState<Record<string, string[]>>({});
  const [probingId, setProbingId] = useState<string | null>(null);
  const [refreshingCatalogId, setRefreshingCatalogId] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [secretInput, setSecretInput] = useState("");
  const [idleInput, setIdleInput] = useState("");
  // Removing a saved key cannot be undone by the app, so the button asks for a second press.
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!confirmClearId) return;
    const timer = window.setTimeout(() => setConfirmClearId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmClearId]);

  // While a conversation test runs, the card shows how long it has been waiting.
  const waitingOn = Object.keys(tests).filter((id) => tests[id].status === "running");
  useEffect(() => {
    if (waitingOn.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waitingOn.length]);

  const handleProbe = async (id: string, quiet = false) => {
    setProbingId(id);
    try {
      const report = await nubiRpc<ProviderHealthReport>("probe_provider", { id });
      setReports((prev) => ({ ...prev, [id]: report }));
      if (report?.availableModels?.length) {
        setCachedModels((prev) => ({ ...prev, [id]: report.availableModels }));
      }
      await onRefresh();
    } catch (err) {
      if (!quiet) onNotify(String(err), "error");
    } finally {
      setProbingId(null);
    }
  };

  const handleRefreshCatalog = async (id: string) => {
    setRefreshingCatalogId(id);
    try {
      const res = await nubiRpc<{
        models?: string[];
        report?: ProviderHealthReport;
        summary?: string;
        catalogSupported?: boolean;
      }>("refresh_provider_models", { id });
      if (res?.report) {
        setReports((prev) => ({ ...prev, [id]: res.report! }));
      }
      const list = Array.isArray(res?.models)
        ? res.models
        : Array.isArray(res?.report?.availableModels)
          ? res.report.availableModels
          : [];
      setCachedModels((prev) => ({ ...prev, [id]: list }));
      await onRefresh();
      onNotify(
        locale === "pt-BR"
          ? list.length > 0
            ? `${list.length} modelo(s) atualizado(s).`
            : res?.summary || "Catálogo sem modelos disponíveis."
          : list.length > 0
            ? `${list.length} model(s) refreshed.`
            : res?.summary || "Catalog returned no available models.",
        list.length > 0 ? "success" : "info",
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setRefreshingCatalogId(null);
    }
  };

  const handleProbeAll = async () => {
    for (const p of providers) {
      await handleProbe(p.id, true);
    }
  };

  const handleTest = async (id: string) => {
    setTests((prev) => ({ ...prev, [id]: { status: "running", startedAt: Date.now() } }));
    let result: ProviderTurnTest;
    try {
      result = await nubiRpc<ProviderTurnTest>("test_provider_turn", { id });
    } catch (err) {
      result = failedTest(String(err));
    }
    setTests((prev) => ({ ...prev, [id]: { status: "done", result } }));
    onRefresh();
  };

  const handleStopTest = async () => {
    try {
      await nubiRpc("cancel_turns", { roomId: TEST_SCOPE });
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const openEditor = async (prov: ProviderConfig) => {
    setEditing({ ...prov });
    setSecretInput("");
    setIdleInput(String(prov.idleTimeoutSecs));
    void nubiRpc<{ models?: string[] }>("get_provider_models", { id: prov.id })
      .then((res) => {
        if (res && Array.isArray(res.models) && res.models.length > 0) {
          setCachedModels((prev) => ({ ...prev, [prov.id]: res.models! }));
        }
      })
      .catch(() => null);
    // The model field suggests what the provider actually offers.
    if (!reports[prov.id]) handleProbe(prov.id, true);
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const idle = Math.round(Number(idleInput));
    if (!Number.isFinite(idle) || idle < MIN_IDLE_SECS || idle > MAX_IDLE_SECS) {
      onNotify(
        locale === "pt-BR"
          ? `A espera deve ficar entre ${MIN_IDLE_SECS} e ${MAX_IDLE_SECS} segundos.`
          : `The wait must be between ${MIN_IDLE_SECS} and ${MAX_IDLE_SECS} seconds.`,
        "error"
      );
      return;
    }
    try {
      await nubiRpc("update_provider", {
        id: editing.id,
        authMode: editing.authMode,
        baseUrl: editing.baseUrl,
        binaryCommand: editing.binaryCommand,
        defaultModel: editing.defaultModel,
        enabled: editing.enabled,
        apiSecret: secretInput.trim() ? secretInput.trim() : null,
        idleTimeoutSecs: idle,
      });
      setSecretInput("");
      setEditing(null);
      await onRefresh();
      onNotify(tr.providers.saved, "success");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleClearSecret = async (id: string) => {
    setConfirmClearId(null);
    try {
      await nubiRpc("clear_provider_secret", { id });
      await onRefresh();
      onNotify(tr.providers.keyCleared, "info");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const statusLabel = (status: string) => {
    const key = status as keyof typeof tr.status;
    return tr.status[key] ?? tr.status.unverified;
  };

  const statusClass = (status: string) =>
    status === "ready"
      ? "badge-mint"
      : status === "billing_required" || status === "blocked" || status === "error" || status === "model_unavailable"
        ? "badge-rose"
        : status === "needs_auth" || status === "installed" || status === "authenticated"
          ? "badge-amber"
          : "badge-lavender";

  const categoryLabel = (prov: ProviderConfig) =>
    prov.category === "local_runtime"
      ? tr.providers.localRuntime
      : prov.category === "cli_agent"
        ? tr.providers.cliHarness
        : tr.providers.cloudApi;

  const testResult = (prov: ProviderConfig) => {
    const state = tests[prov.id];
    if (!state) return null;
    if (state.status === "running") {
      const waited = Math.max(0, Math.floor((now - state.startedAt) / 1000));
      return (
        <div className="provider-test" role="status" data-testid={`provider-test-running-${prov.id}`}>
          <div className="provider-test-head">
            <RefreshCw size={14} className="spin-soft" aria-hidden="true" />
            <span>
              {tr.actions.testing} {waited}s / {prov.idleTimeoutSecs}s
            </span>
          </div>
        </div>
      );
    }
    const { result } = state;
    // A test the user stopped is not a failure of the provider: say so, and calmly.
    const stopped = !result.ok && result.stopped === true;
    const rawReason = (result.error ?? "").replace(/^Provider error:\s*/, "");
    const reason = result.ok || stopped
      ? rawReason
      : formatUserError(rawReason, locale === "pt-BR", result.errorCode);
    const seconds = `${(result.latencyMs / 1000).toFixed(1)}s`;
    return (
      <div
        className={`provider-test ${result.ok ? "is-ok" : stopped ? "" : "is-fail"}`}
        role="status"
        data-testid={`provider-test-result-${prov.id}`}
      >
        <div className="provider-test-head">
          {result.ok ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : stopped ? (
            <Square size={12} aria-hidden="true" />
          ) : (
            <AlertCircle size={14} aria-hidden="true" />
          )}
          <span>{result.ok ? tr.providers.testOk : stopped ? tr.providers.testStopped : tr.providers.testFail}</span>
          <span style={{ marginLeft: "auto", opacity: 0.8 }}>
            {result.ok ? `${tr.providers.latency} ${seconds}` : `${tr.providers.after} ${seconds}`}
          </span>
        </div>
        <pre>{result.ok ? `“${(result.reply ?? "").trim()}”` : reason}</pre>
        {result.ok && (
          <div style={{ marginTop: 6, opacity: 0.8 }}>
            {result.model} · {result.transport}
            {typeof result.promptTokens === "number" && ` · ${result.promptTokens}+${result.completionTokens} tokens`}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="animate-in">
      <div className="page-head">
        <div>
          <h2>{tr.providers.title}</h2>
          <p>{tr.providers.intro}</p>
        </div>
        <button className="btn btn-soft" onClick={handleProbeAll} data-testid="btn-probe-all">
          <RefreshCw size={15} />
          {tr.providers.verifyAll}
        </button>
      </div>

      <SmartSetupBanner
        mode="providers"
        locale={locale}
        onRefresh={onRefresh}
        onSelectProvider={(providerId) => {
          const prov = providers.find((p) => p.id === providerId);
          if (prov) void openEditor(prov);
        }}
        onNotify={onNotify}
      />

      <div className="grid-2">
        {providers.map((prov) => {
          const rep = reports[prov.id];
          const running = tests[prov.id]?.status === "running";
          return (
            <div key={prov.id} className="card card-static" data-testid={`provider-card-${prov.id}`}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, fontSize: "1rem" }}>{prov.displayName}</h3>
                    <span className={`badge badge-status ${statusClass(prov.lastStatus)}`}>
                      {statusLabel(prov.lastStatus)}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginTop: 3 }}>
                    {categoryLabel(prov)}
                  </div>
                </div>

                <a
                  href={prov.officialDocsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-icon"
                  title={tr.providers.cloudApi}
                  aria-label={locale === "pt-BR" ? "Documentação oficial" : "Official documentation"}
                >
                  <ExternalLink size={14} />
                </a>
              </div>

              <div style={{ margin: "12px 0", display: "flex", flexWrap: "wrap", gap: 6 }}>
                <span className="badge">
                  <KeyRound size={11} aria-hidden="true" />
                  {prov.authMode}
                </span>
                {prov.binaryCommand && (
                  <span className="badge badge-sky">
                    <Terminal size={11} aria-hidden="true" />
                    {prov.binaryCommand}
                  </span>
                )}
                <span className="badge">{prov.defaultModel}</span>
                {prov.hasSecret && (
                  <span className="badge badge-mint">
                    <CheckCircle2 size={11} aria-hidden="true" />
                    {tr.providers.keyStored}
                  </span>
                )}
              </div>

              {rep && (
                <div
                  style={{
                    padding: "9px 11px",
                    borderRadius: "var(--radius-xs)",
                    background: "var(--bg-surface-subtle)",
                    fontSize: "0.78rem",
                    marginBottom: 12,
                  }}
                  data-testid={`provider-probe-${prov.id}`}
                >
                  <div style={{ fontWeight: 650, display: "flex", alignItems: "center", gap: 6 }}>
                    {rep.status === "ready" || (rep.reachable && rep.authReady) ? (
                      <CheckCircle2 size={14} color="var(--accent-mint)" aria-hidden="true" />
                    ) : (
                      <AlertCircle size={14} color="var(--accent-amber)" aria-hidden="true" />
                    )}
                    <span>{rep.protocol}</span>
                  </div>
                  <div
                    className="nubi2-provider-checks"
                    data-testid={`provider-checks-${prov.id}`}
                  >
                    {(
                      [
                        {
                          key: "installed",
                          label: locale === "pt-BR" ? "Instalação" : "Installed",
                          ok: rep.installed ?? (rep.reachable || Boolean(rep.binaryFound)),
                        },
                        {
                          key: "auth",
                          label: locale === "pt-BR" ? "Autenticação" : "Auth",
                          ok: rep.authenticated ?? rep.authReady,
                        },
                        {
                          key: "model",
                          label: locale === "pt-BR" ? "Modelo" : "Model",
                          ok: rep.modelAvailable ?? (rep.reachable && rep.authReady),
                        },
                        {
                          key: "inference",
                          label: locale === "pt-BR" ? "Inferência" : "Inference",
                          ok: rep.inferenceVerified ?? false,
                        },
                      ] as const
                    ).map((chk) => (
                      <span
                        key={chk.key}
                        className={`nubi2-provider-check ${chk.ok ? "is-ok" : "is-warn"}`}
                      >
                        {chk.ok ? (
                          <CheckCircle2 size={11} aria-hidden="true" />
                        ) : (
                          <AlertCircle size={11} aria-hidden="true" />
                        )}
                        {chk.label}
                      </span>
                    ))}
                  </div>
                  <div style={{ color: "var(--text-secondary)", marginTop: 4 }}>{rep.summary}</div>
                  {rep.availableModels.length > 0 && (
                    <div style={{ color: "var(--text-muted)", marginTop: 4 }}>
                      {tr.providers.models}: {rep.availableModels.slice(0, 5).join(", ")}
                    </div>
                  )}
                </div>
              )}

              {testResult(prov)}

              <div className="provider-actions">
                <button
                  className="btn btn-sm"
                  disabled={probingId === prov.id}
                  onClick={() => handleProbe(prov.id)}
                  title={tr.actions.testConnection}
                >
                  <RefreshCw size={13} className={probingId === prov.id ? "spin-soft" : undefined} />
                  {probingId === prov.id ? "…" : tr.actions.testConnection}
                </button>
                {(prov.category !== "cli_agent" || rep?.catalogSupported === true) && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={refreshingCatalogId === prov.id}
                    data-testid={`btn-refresh-models-${prov.id}`}
                    onClick={() => void handleRefreshCatalog(prov.id)}
                    title={locale === "pt-BR" ? "Atualizar modelos" : "Refresh models"}
                  >
                    <RefreshCw
                      size={13}
                      className={refreshingCatalogId === prov.id ? "spin-soft" : undefined}
                    />
                    {locale === "pt-BR" ? "Atualizar modelos" : "Refresh models"}
                  </button>
                )}
                {running ? (
                  <button className="btn btn-sm btn-danger" onClick={handleStopTest} data-testid={`btn-stop-test-${prov.id}`}>
                    <Square size={13} />
                    {tr.actions.stop}
                  </button>
                ) : (
                  <button
                    className="btn btn-sm btn-soft"
                    onClick={() => handleTest(prov.id)}
                    data-testid={`btn-test-turn-${prov.id}`}
                    title={tr.actions.testConversation}
                  >
                    <MessageSquareText size={13} />
                    {tr.actions.testConversation}
                  </button>
                )}
                <div className="provider-actions-end">
                  {prov.hasSecret && (
                    <button
                      className={`btn btn-sm ${confirmClearId === prov.id ? "btn-danger" : "btn-icon btn-danger"}`}
                      title={confirmClearId === prov.id ? tr.providers.confirmRemoveKey : tr.providers.removeKey}
                      aria-label={confirmClearId === prov.id ? tr.providers.confirmRemoveKey : tr.providers.removeKey}
                      aria-pressed={confirmClearId === prov.id}
                      onClick={() =>
                        confirmClearId === prov.id ? handleClearSecret(prov.id) : setConfirmClearId(prov.id)
                      }
                    >
                      <Trash2 size={13} />
                      {confirmClearId === prov.id ? tr.providers.confirmRemoveShort : null}
                    </button>
                  )}
                  <button className="btn btn-sm btn-primary" onClick={() => openEditor(prov)}>
                    {tr.providers.configure}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (() => {
        const modelOptions = Array.from(
          new Set([
            ...(reports[editing.id]?.availableModels ?? []),
            ...(cachedModels[editing.id] ?? []),
          ]),
        );
        const trimmedModel = editing.defaultModel.trim();
        const modelMatchesCatalog =
          modelOptions.length === 0 ||
          !trimmedModel ||
          modelOptions.some((m) => {
            const norm = (s: string) => s.trim().toLowerCase();
            const want = norm(trimmedModel);
            const have = norm(m);
            return (
              have === want ||
              (editing.id === "ollama" &&
                (have === `${want}:latest` || want === `${have}:latest`))
            );
          });
        const supportsCatalog =
          editing.category !== "cli_agent" || reports[editing.id]?.catalogSupported === true;
        return (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={editing.displayName}
            onClick={(e) => e.stopPropagation()}
          >
            <h3>{editing.displayName}</h3>
            <form onSubmit={handleSaveProvider}>
              <div className="form-group">
                <label className="form-label" htmlFor="provider-auth-mode">
                  {tr.providers.authMode}
                </label>
                <select
                  id="provider-auth-mode"
                  className="select"
                  value={editing.authMode}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      authMode: e.target.value as ProviderConfig["authMode"],
                    })
                  }
                >
                  <option value="cli_account">CLI Account / Subscription Login (ACP or CLI harness)</option>
                  <option value="api_key">Official API Key (OS Keychain / Encrypted Vault)</option>
                  <option value="github_account">GitHub Account (`gh auth`) / GitHub Token</option>
                  <option value="local_no_auth">Local Server (No Auth Required)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="provider-base-url">
                  Base URL
                </label>
                <input
                  id="provider-base-url"
                  className="input"
                  value={editing.baseUrl}
                  onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                />
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="provider-binary">
                    {tr.providers.binary}
                  </label>
                  <input
                    id="provider-binary"
                    className="input"
                    value={editing.binaryCommand}
                    onChange={(e) => setEditing({ ...editing, binaryCommand: e.target.value })}
                    placeholder="e.g. claude, codex, gemini"
                  />
                </div>
                <div className="form-group">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <label className="form-label" htmlFor="provider-model" style={{ marginBottom: 0 }}>
                      {tr.providers.defaultModel}
                    </label>
                    {supportsCatalog && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                        disabled={refreshingCatalogId === editing.id}
                        data-testid="btn-modal-refresh-models"
                        onClick={() => void handleRefreshCatalog(editing.id)}
                      >
                        <RefreshCw
                          size={11}
                          className={refreshingCatalogId === editing.id ? "spin-soft" : undefined}
                        />
                        {locale === "pt-BR" ? "Atualizar" : "Refresh"}
                      </button>
                    )}
                  </div>
                  <input
                    id="provider-model"
                    className="input"
                    list="provider-model-options"
                    value={editing.defaultModel}
                    onChange={(e) => setEditing({ ...editing, defaultModel: e.target.value })}
                  />
                  {/* What the provider itself lists when "Verify" or "Refresh models" knows it. */}
                  <datalist id="provider-model-options">
                    {modelOptions.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                  {!modelMatchesCatalog && (
                    <span
                      className="form-hint"
                      data-testid="provider-model-warning"
                      style={{ color: "var(--accent-rose-text, #a62642)" }}
                    >
                      {locale === "pt-BR"
                        ? "Este modelo não apareceu no catálogo atualizado. Escolha um modelo disponível."
                        : "This model was not found in the refreshed catalog. Pick an available model."}
                    </span>
                  )}
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="provider-secret">
                  {tr.providers.apiKey}
                </label>
                <input
                  id="provider-secret"
                  type="password"
                  className="input"
                  autoComplete="off"
                  value={secretInput}
                  onChange={(e) => setSecretInput(e.target.value)}
                  placeholder={editing.hasSecret ? tr.providers.keyKeep : tr.providers.keyPlaceholder}
                />
                <span className="form-hint">{tr.providers.keyHint}</span>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="provider-idle-timeout">
                  {tr.labels.idleTimeout}
                </label>
                <input
                  id="provider-idle-timeout"
                  className="input"
                  type="number"
                  min={MIN_IDLE_SECS}
                  max={MAX_IDLE_SECS}
                  step={15}
                  value={idleInput}
                  onChange={(e) => setIdleInput(e.target.value)}
                />
                <span className="form-hint">{tr.providers.idleHint}</span>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  {tr.actions.cancel}
                </button>
                <button type="submit" className="btn btn-primary">
                  {tr.actions.save}
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}
    </div>
  );
};

export default ProvidersPanel;
