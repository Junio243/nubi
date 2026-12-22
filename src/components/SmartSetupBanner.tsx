import React, { useState } from "react";
import {
  DependencyPlaybook,
  DiagnosticIssue,
  EcosystemDiscoveryReport,
  EnvironmentScanReport,
  Notify,
  SystemDiagnosticReport,
} from "../types/nubi";
import { nubiRpc } from "../api/bridge";
import { Locale, t } from "../i18n/translations";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Puzzle,
  RefreshCw,
  Server,
  Sparkles,
  Stethoscope,
  Terminal,
  Wrench,
} from "lucide-react";

interface SmartSetupBannerProps {
  mode: "providers" | "ecosystem";
  locale: Locale;
  onRefresh: () => Promise<void>;
  onSelectProvider?: (providerId: string) => void;
  onNotify: Notify;
}

export const SmartSetupBanner: React.FC<SmartSetupBannerProps> = ({
  mode,
  locale,
  onRefresh,
  onSelectProvider,
  onNotify,
}) => {
  const tr = t(locale);
  const [scanning, setScanning] = useState(false);
  const [envReport, setEnvReport] = useState<EnvironmentScanReport | null>(null);
  const [diagReport, setDiagReport] = useState<SystemDiagnosticReport | null>(null);
  const [ecoReport, setEcoReport] = useState<EcosystemDiscoveryReport | null>(null);
  const [showDeps, setShowDeps] = useState(false);
  const [confirmDep, setConfirmDep] = useState<DependencyPlaybook | null>(null);
  const [installing, setInstalling] = useState(false);

  const runProvidersScan = async () => {
    setScanning(true);
    try {
      const [env, diag, eco] = await Promise.all([
        nubiRpc<EnvironmentScanReport>("scan_environment", { locale }),
        nubiRpc<SystemDiagnosticReport>("diagnose_system", { locale }),
        nubiRpc<EcosystemDiscoveryReport>("discover_ecosystem", { locale }),
      ]);
      if (env && Array.isArray(env.clis)) setEnvReport(env);
      if (diag && Array.isArray(diag.issues)) setDiagReport(diag);
      if (eco && Array.isArray(eco.dependencyPlaybooks)) setEcoReport(eco);
      await onRefresh();
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setScanning(false);
    }
  };

  const runEcosystemScan = async () => {
    setScanning(true);
    try {
      const eco = await nubiRpc<EcosystemDiscoveryReport>("discover_ecosystem", { locale });
      if (eco && Array.isArray(eco.mcpRecipes)) setEcoReport(eco);
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setScanning(false);
    }
  };

  const applyFix = async (issue: DiagnosticIssue) => {
    if (!issue.fixAction) return;
    if (issue.fixAction === "probe_providers") {
      await runProvidersScan();
      return;
    }
    if (issue.fixAction === "open_permissions") {
      onNotify(
        locale === "pt-BR"
          ? "Abra Tokens, Permissões & Auditoria para aprovar."
          : "Open Tokens, Permissions & Audit to approve.",
        "info"
      );
      return;
    }
    try {
      await nubiRpc("apply_diagnostic_fix", {
        fixAction: issue.fixAction,
        fixTarget: issue.fixTarget ?? null,
      });
      onNotify(tr.smartSetup.fixApplied, "success");
      await runProvidersScan();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const confirmInstall = async () => {
    if (!confirmDep?.autoInstallPackage || installing) return;
    setInstalling(true);
    try {
      const res = await nubiRpc<{ exitCode: number; stderr: string }>("install_cli_dependency", {
        packageId: confirmDep.autoInstallPackage,
        confirmed: true,
      });
      if (res && res.exitCode === 0) {
        onNotify(`${confirmDep.title} ✓`, "success");
      } else {
        onNotify(res?.stderr || "Installation returned a non-zero exit code.", "error");
      }
      setConfirmDep(null);
      await runProvidersScan();
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setInstalling(false);
    }
  };

  if (mode === "ecosystem") {
    return (
      <section className="smart-setup-card" data-testid="ecosystem-discovery-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: "1rem" }}>
              <Sparkles size={17} color="var(--accent-lavender-strong)" aria-hidden="true" />
              {tr.smartSetup.ecoMcpHeading}
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="btn-discover-ecosystem"
            onClick={() => void runEcosystemScan()}
            disabled={scanning}
          >
            <RefreshCw size={13} className={scanning ? "spin-soft" : undefined} />
            {scanning ? tr.smartSetup.scanning : tr.smartSetup.scanBtn}
          </button>
        </div>

        {ecoReport && (
          <>
            <div className="grid-2">
              {ecoReport.mcpRecipes.map((rec) => (
                <div key={rec.id} className="card card-static" style={{ background: "var(--bg-surface-subtle)", padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.86rem" }}>
                      <Server size={14} aria-hidden="true" />
                      {rec.name}
                    </strong>
                    <span className={`badge ${rec.runtimeAvailable ? "badge-mint" : "badge-amber"}`}>
                      {rec.runtimeAvailable
                        ? tr.smartSetup.runtimeReady(rec.requiredRuntime)
                        : tr.smartSetup.runtimeMissing(rec.requiredRuntime)}
                    </span>
                  </div>
                  <p style={{ margin: "6px 0 10px", fontSize: "0.79rem", color: "var(--text-secondary)" }}>
                    {rec.description}
                  </p>
                  <button
                    type="button"
                    className={`btn btn-sm ${rec.alreadyAdded ? "btn-soft" : "btn-primary"}`}
                    disabled={rec.alreadyAdded}
                    data-testid={`btn-connect-mcp-${rec.id}`}
                    onClick={async () => {
                      await nubiRpc("add_mcp_server", {
                        name: rec.name,
                        transport: rec.transport,
                        commandOrUrl: rec.commandOrUrl,
                        args: rec.args,
                      });
                      await onRefresh();
                      await runEcosystemScan();
                      onNotify(`${rec.name} ✓`, "success");
                    }}
                  >
                    {rec.alreadyAdded ? tr.smartSetup.added : tr.smartSetup.connectMcp}
                  </button>
                </div>
              ))}
            </div>

            <h4 style={{ margin: "6px 0 0", display: "flex", alignItems: "center", gap: 7, fontSize: "0.92rem" }}>
              <Puzzle size={15} color="var(--accent-mint)" aria-hidden="true" />
              {tr.smartSetup.ecoSkillsHeading}
            </h4>
            <div className="grid-2">
              {ecoReport.skillPacks.map((sk) => (
                <div key={sk.slug} className="card card-static" style={{ background: "var(--bg-surface-subtle)", padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontSize: "0.86rem" }}>{sk.name}</strong>
                    <button
                      type="button"
                      className={`btn btn-sm ${sk.alreadyInstalled ? "btn-soft" : "btn-primary"}`}
                      disabled={sk.alreadyInstalled}
                      onClick={async () => {
                        await nubiRpc("create_skill", {
                          name: sk.name,
                          description: sk.description,
                          instructions: sk.instructions,
                          tags: sk.tags,
                        });
                        await onRefresh();
                        await runEcosystemScan();
                        onNotify(`${sk.name} ✓`, "success");
                      }}
                    >
                      {sk.alreadyInstalled ? tr.smartSetup.installedSkill : tr.smartSetup.installSkill}
                    </button>
                  </div>
                  <p style={{ margin: "6px 0 0", fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                    {sk.description}
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="smart-setup-card" data-testid="smart-setup-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: "1.02rem" }}>
            <Stethoscope size={18} color="var(--accent-lavender-strong)" aria-hidden="true" />
            {tr.smartSetup.title}
          </h3>
          <div style={{ fontSize: "0.81rem", color: "var(--text-secondary)", marginTop: 3 }}>
            {tr.smartSetup.subtitle}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {ecoReport && (
            <button type="button" className="btn btn-sm" onClick={() => setShowDeps((v) => !v)}>
              <Download size={13} />
              {tr.smartSetup.depsHeading}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="btn-smart-scan"
            onClick={() => void runProvidersScan()}
            disabled={scanning}
          >
            <RefreshCw size={13} className={scanning ? "spin-soft" : undefined} />
            {scanning ? tr.smartSetup.scanning : tr.smartSetup.scanBtn}
          </button>
        </div>
      </div>

      {envReport && (
        <>
          <div>
            <div className="field-label" style={{ marginTop: 0 }}>{tr.smartSetup.clisHeading}</div>
            <div className="cli-pill-grid">
              {envReport.localRuntimes.map((rt) => (
                <span key={rt.providerId} className={`badge ${rt.running ? "badge-mint" : ""}`}>
                  {rt.running ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}
                  {rt.name}: {rt.running ? tr.smartSetup.running : tr.smartSetup.offline}
                  {rt.models.length > 0 ? ` (${rt.models.length})` : ""}
                </span>
              ))}
              {envReport.clis
                .filter((c) => c.installed)
                .map((cli) => (
                  <span key={cli.id} className="badge badge-sky" data-testid={`detected-cli-${cli.id}`}>
                    <Terminal size={11} />
                    {cli.binary}
                  </span>
                ))}
            </div>
          </div>

          <div>
            <div className="field-label">{tr.smartSetup.recsHeading}</div>
            <div className="grid-2">
              {envReport.recommendations.map((rec) => (
                <div
                  key={rec.purpose}
                  className="card card-static"
                  data-testid={`model-rec-${rec.purpose}`}
                  style={{ background: "var(--bg-surface-subtle)", padding: 14 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.86rem" }}>{rec.title}</strong>
                    <span className={`badge ${rec.availability === "ready_now" ? "badge-mint" : "badge-amber"}`}>
                      {rec.availability === "ready_now" ? tr.smartSetup.readyNow : tr.smartSetup.needsSetup}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0" }}>
                    <span className="badge badge-lavender">{rec.providerName} · {rec.recommendedModel}</span>
                    <span className="badge">
                      {tr.smartSetup.costTier[rec.costTier as keyof typeof tr.smartSetup.costTier] ?? rec.costTier}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginBottom: onSelectProvider ? 8 : 0 }}>
                    {rec.reason}
                  </div>
                  {onSelectProvider && (
                    <button type="button" className="btn btn-sm btn-soft" onClick={() => onSelectProvider(rec.providerId)}>
                      {tr.smartSetup.needsSetup}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {diagReport && (
        <div>
          <div className="field-label" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>{tr.smartSetup.diagHeading}</span>
            <span className={`badge ${diagReport.healthy ? "badge-mint" : "badge-amber"}`}>
              {diagReport.healthy ? tr.smartSetup.healthyBadge : diagReport.issues.length}
            </span>
          </div>
          {diagReport.issues.length === 0 ? (
            <div style={{ fontSize: "0.82rem", color: "var(--accent-mint-text)" }}>
              {diagReport.summary}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {diagReport.issues.map((issue) => (
                <div
                  key={issue.id}
                  data-testid={`diag-issue-${issue.id}`}
                  className={`diag-item ${issue.severity === "critical" ? "is-critical" : issue.severity === "warning" ? "is-warning" : ""}`}
                >
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontWeight: 700, fontSize: "0.84rem" }}>{issue.title}</div>
                    <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: 2 }}>
                      {issue.explanation}
                    </div>
                    <div style={{ fontSize: "0.76rem", marginTop: 4, fontWeight: 600 }}>
                      {issue.suggestedFix}
                    </div>
                  </div>
                  {issue.fixAction && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid={`btn-fix-${issue.id}`}
                      onClick={() => void applyFix(issue)}
                    >
                      <Wrench size={13} />
                      {tr.smartSetup.fixNow}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showDeps && ecoReport && (
        <div>
          <div className="field-label">{tr.smartSetup.depsHeading}</div>
          <div className="grid-2">
            {ecoReport.dependencyPlaybooks.map((dep) => (
              <div key={dep.id} className="card card-static" style={{ background: "var(--bg-surface-subtle)", padding: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: "0.86rem" }}>{dep.title}</strong>
                  <span className={`badge ${dep.installed ? "badge-mint" : "badge-amber"}`}>
                    {dep.installed ? tr.smartSetup.installed : tr.smartSetup.missing}
                  </span>
                </div>
                <p style={{ margin: "6px 0 8px", fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                  {dep.summary}
                </p>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {dep.canAutoInstall && dep.autoInstallPackage && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid={`btn-dep-install-${dep.id}`}
                      onClick={() => setConfirmDep(dep)}
                    >
                      <Download size={12} />
                      {tr.smartSetup.installBtn}
                    </button>
                  )}
                  <a href={dep.docsUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
                    <ExternalLink size={12} />
                    {tr.smartSetup.openDocs}
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {confirmDep && (
        <div className="modal-backdrop" onClick={() => !installing && setConfirmDep(null)}>
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            data-testid="modal-confirm-dep-install"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>{tr.smartSetup.confirmInstallTitle}</h3>
            <p style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
              {tr.smartSetup.confirmInstallBody(confirmDep.autoInstallPackage || "")}
            </p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setConfirmDep(null)} disabled={installing}>
                {tr.actions.cancel}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="btn-confirm-dep-install-yes"
                onClick={() => void confirmInstall()}
                disabled={installing}
              >
                {installing && <RefreshCw size={14} className="spin-soft" />}
                {tr.smartSetup.confirmInstallYes}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default SmartSetupBanner;
