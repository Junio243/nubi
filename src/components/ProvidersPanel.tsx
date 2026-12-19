import React, { useState } from "react";
import { ProviderConfig, ProviderHealthReport } from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import { nubiRpc } from "../api/bridge";
import {
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Terminal,
  ExternalLink,
  RefreshCw,
  Trash2,
} from "lucide-react";

interface ProvidersPanelProps {
  locale: Locale;
  providers: ProviderConfig[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({
  locale,
  providers,
  onRefresh,
  onNotify,
}) => {
  const tr = t(locale);
  const [reports, setReports] = useState<Record<string, ProviderHealthReport>>({});
  const [probingId, setProbingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [secretInput, setSecretInput] = useState("");

  const handleProbe = async (id: string) => {
    setProbingId(id);
    try {
      const report = await nubiRpc<ProviderHealthReport>("probe_provider", { id });
      setReports((prev) => ({ ...prev, [id]: report }));
      await onRefresh();
    } catch (err) {
      onNotify(String(err));
    } finally {
      setProbingId(null);
    }
  };

  const handleProbeAll = async () => {
    for (const p of providers) {
      await handleProbe(p.id);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    await nubiRpc("update_provider", {
      id: editing.id,
      authMode: editing.authMode,
      baseUrl: editing.baseUrl,
      binaryCommand: editing.binaryCommand,
      defaultModel: editing.defaultModel,
      enabled: editing.enabled,
      apiSecret: secretInput.trim() ? secretInput.trim() : null,
    });
    setSecretInput("");
    setEditing(null);
    await onRefresh();
    onNotify(
      locale === "pt-BR"
        ? "Configuração salva com segurança no cofre criptografado."
        : "Provider saved securely in encrypted credential vault."
    );
  };

  const handleClearSecret = async (id: string) => {
    await nubiRpc("clear_provider_secret", { id });
    await onRefresh();
    onNotify(
      locale === "pt-BR" ? "Chave removida do cofre." : "Credential cleared from vault."
    );
  };

  return (
    <div className="animate-in">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.2rem" }}>
            {locale === "pt-BR"
              ? "Adaptadores Oficiais de IA (12 Provedores)"
              : "Official AI Provider Adapters (12 Integrations)"}
          </h2>
          <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--text-muted)" }}>
            {locale === "pt-BR"
              ? "Use suas próprias assinaturas via CLI oficial (ACP/stdio), instâncias locais sem custo ou chaves de API armazenadas no Keychain/AES-256-GCM."
              : "Use your own subscriptions via official CLIs (ACP/stdio), local runtimes, or API keys encrypted via OS Keychain / AES-256-GCM."}
          </p>
        </div>
        <button className="btn btn-soft" onClick={handleProbeAll} data-testid="btn-probe-all">
          <RefreshCw size={15} />
          {locale === "pt-BR" ? "Verificar Todos" : "Verify All Interfaces"}
        </button>
      </div>

      <div className="grid-2">
        {providers.map((prov) => {
          const rep = reports[prov.id];
          return (
            <div key={prov.id} className="card" data-testid={`provider-card-${prov.id}`}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: "1rem" }}>{prov.displayName}</h3>
                    <span
                      className={`badge ${
                        prov.lastStatus === "ready"
                          ? "badge-mint"
                          : prov.lastStatus === "needs_auth"
                          ? "badge-amber"
                          : "badge-lavender"
                      }`}
                    >
                      {prov.lastStatus}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginTop: 3 }}>
                    {prov.category === "local_runtime"
                      ? locale === "pt-BR"
                        ? "Execução Local (Sem Nuvem)"
                        : "Local Runtime (Zero-Cloud)"
                      : prov.category === "cli_agent"
                      ? "CLI / ACP Harness + API"
                      : "Official Cloud REST API"}
                  </div>
                </div>

                <a
                  href={prov.officialDocsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-icon"
                  title="Official Documentation"
                >
                  <ExternalLink size={14} />
                </a>
              </div>

              <div style={{ margin: "12px 0", display: "flex", flexWrap: "wrap", gap: 6 }}>
                <span className="badge">
                  <KeyRound size={11} />
                  {prov.authMode}
                </span>
                {prov.binaryCommand && (
                  <span className="badge badge-sky">
                    <Terminal size={11} />
                    {prov.binaryCommand}
                  </span>
                )}
                <span className="badge">{prov.defaultModel}</span>
                {prov.hasSecret && (
                  <span className="badge badge-mint">
                    <CheckCircle2 size={11} />
                    {locale === "pt-BR" ? "Chave no Cofre" : "Vault Key Stored"}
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
                >
                  <div style={{ fontWeight: 650, display: "flex", alignItems: "center", gap: 6 }}>
                    {rep.reachable && rep.authReady ? (
                      <CheckCircle2 size={14} color="var(--accent-mint)" />
                    ) : (
                      <AlertCircle size={14} color="var(--accent-amber)" />
                    )}
                    <span>{rep.protocol}</span>
                  </div>
                  <div style={{ color: "var(--text-secondary)", marginTop: 4 }}>{rep.summary}</div>
                  {rep.availableModels.length > 0 && (
                    <div style={{ color: "var(--text-muted)", marginTop: 4 }}>
                      Models: {rep.availableModels.slice(0, 5).join(", ")}
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <button
                  className="btn btn-sm"
                  disabled={probingId === prov.id}
                  onClick={() => handleProbe(prov.id)}
                >
                  <RefreshCw size={13} />
                  {probingId === prov.id ? "..." : tr.actions.testConnection}
                </button>
                <div style={{ display: "flex", gap: 6 }}>
                  {prov.hasSecret && (
                    <button
                      className="btn btn-sm btn-danger"
                      title={locale === "pt-BR" ? "Remover chave salva" : "Remove stored key"}
                      onClick={() => handleClearSecret(prov.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setEditing({ ...prov });
                      setSecretInput("");
                    }}
                  >
                    {locale === "pt-BR" ? "Configurar Conta / Chave" : "Configure Account / Key"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{editing.displayName}</h3>
            <form onSubmit={handleSaveProvider}>
              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Modo de Autenticação Oficial" : "Official Auth Mode"}
                </label>
                <select
                  className="select"
                  value={editing.authMode}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      authMode: e.target.value as ProviderConfig["authMode"],
                    })
                  }
                >
                  <option value="cli_account">
                    CLI Account / Subscription Login (ACP or CLI harness)
                  </option>
                  <option value="api_key">Official API Key (OS Keychain / Encrypted Vault)</option>
                  <option value="github_account">GitHub Account (`gh auth`) / GitHub Token</option>
                  <option value="local_no_auth">Local Server (No Auth Required)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Base URL</label>
                <input
                  className="input"
                  value={editing.baseUrl}
                  onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                />
              </div>

              <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Binário CLI (Opcional)" : "CLI Binary (Optional)"}
                  </label>
                  <input
                    className="input"
                    value={editing.binaryCommand}
                    onChange={(e) => setEditing({ ...editing, binaryCommand: e.target.value })}
                    placeholder="e.g. claude, codex, gemini"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">
                    {locale === "pt-BR" ? "Modelo Padrão" : "Default Model"}
                  </label>
                  <input
                    className="input"
                    value={editing.defaultModel}
                    onChange={(e) => setEditing({ ...editing, defaultModel: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR"
                    ? "Chave de API / Token (Criptografado no Cofre)"
                    : "API Key / Personal Token (Encrypted in Vault)"}
                </label>
                <input
                  type="password"
                  className="input"
                  value={secretInput}
                  onChange={(e) => setSecretInput(e.target.value)}
                  placeholder={
                    editing.hasSecret
                      ? "•••••••••••••••• (leave blank to keep current)"
                      : "sk-... / AIza... / ghp_..."
                  }
                />
                <span className="form-hint">
                  {locale === "pt-BR"
                    ? "Jamais salva em texto puro no SQLite. Protegida pelo Keychain nativo + AES-256-GCM."
                    : "Never stored in plaintext SQLite. Protected via native OS Keychain + AES-256-GCM."}
                </span>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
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
      )}
    </div>
  );
};
