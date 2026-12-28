import React, { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, Radar, Sparkles, SlidersHorizontal } from "lucide-react";
import { nubiRpc } from "../api/bridge";
import type { EnvironmentScanReport, ProviderConfig } from "../types/nubi";

interface QuickConnectCardProps {
  pt: boolean;
  providers: ProviderConfig[];
  onConnected: () => Promise<void>;
  onOpenAdvancedProviders: () => void;
  highlighted?: boolean;
}

const QUICK_OPTIONS = [
  { id: "gemini", label: "Gemini", needsKey: true, placeholderPt: "Cole sua chave do Google AI Studio", placeholderEn: "Paste your Google AI Studio key" },
  { id: "openai-compatible", label: "OpenAI", needsKey: true, placeholderPt: "Cole sua chave da OpenAI (sk-...)", placeholderEn: "Paste your OpenAI key (sk-...)" },
  { id: "ollama", label: "Ollama", needsKey: false, placeholderPt: "http://127.0.0.1:11434", placeholderEn: "http://127.0.0.1:11434" },
  { id: "lm-studio", label: "LM Studio", needsKey: false, placeholderPt: "http://127.0.0.1:1234/v1", placeholderEn: "http://127.0.0.1:1234/v1" },
] as const;

export const QuickConnectCard: React.FC<QuickConnectCardProps> = ({
  pt,
  onConnected,
  onOpenAdvancedProviders,
  highlighted = false,
}) => {
  const [selected, setSelected] = useState<(typeof QUICK_OPTIONS)[number]["id"]>("gemini");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "info" | "error"; text: string } | null>(null);

  const active = QUICK_OPTIONS.find((item) => item.id === selected) ?? QUICK_OPTIONS[0];

  const handleScan = async () => {
    setScanning(true);
    setFeedback(null);
    try {
      const report = await nubiRpc<EnvironmentScanReport>("scan_environment", {
        locale: pt ? "pt-BR" : "en",
      });
      await onConnected();
      if (report.readyProviderCount > 0) {
        setFeedback({
          kind: "ok",
          text: pt ? "Encontrei uma IA pronta! Nubi acordou." : "Found a ready AI! Nubi is awake.",
        });
      } else {
        setFeedback({
          kind: "info",
          text: pt
            ? "Não encontrei uma IA local ligada agora. Cole uma chave abaixo ou conecte o Ollama."
            : "No local AI is running right now. Paste a key below or connect Ollama.",
        });
      }
    } catch (err) {
      setFeedback({ kind: "error", text: String(err) });
    } finally {
      setScanning(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const args: Record<string, unknown> = { id: active.id };
      const trimmed = value.trim();
      if (active.needsKey) {
        if (!trimmed) {
          setFeedback({
            kind: "error",
            text: pt ? "Cole a chave para acordar o Nubi." : "Paste the key to wake Nubi up.",
          });
          setBusy(false);
          return;
        }
        args.apiSecret = trimmed;
      } else if (trimmed) {
        args.baseUrl = trimmed;
      }
      const res = await nubiRpc<{
        provider: ProviderConfig;
        report: { reachable: boolean; authReady: boolean; summary: string };
      }>("quick_connect_provider", args);
      await onConnected();
      if (res.provider.lastStatus === "ready" || res.provider.hasSecret || res.report.reachable) {
        setValue("");
        setFeedback({
          kind: "ok",
          text: pt
            ? `${res.provider.displayName} conectado! Já podemos conversar.`
            : `${res.provider.displayName} connected! Ready to chat.`,
        });
      } else {
        setFeedback({
          kind: "info",
          text: res.report.summary || (pt ? "Ainda não respondeu. Confira o endereço ou chave." : "Not reachable yet. Check address or key."),
        });
      }
    } catch (err) {
      setFeedback({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={`quick-connect-card ${highlighted ? "is-highlighted" : ""}`}
      data-testid="quick-connect-card"
      aria-label={pt ? "Acordar o Nubi" : "Wake Nubi up"}
    >
      <div className="quick-connect-head">
        <div>
          <h3>
            <Sparkles size={16} aria-hidden="true" />
            {pt ? "Acordar o Nubi em 1 passo" : "Wake Nubi up in 1 step"}
          </h3>
          <p>
            {pt
              ? "Sem configurar agentes nem modelos. Conecte uma IA e o Nubi coordena tudo sozinho."
              : "No agents or models to wire up. Connect one AI and Nubi coordinates the rest."}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          onClick={() => void handleScan()}
          disabled={scanning || busy}
          data-testid="btn-quick-autodetect"
        >
          {scanning ? <Loader2 size={14} className="spin-soft" aria-hidden="true" /> : <Radar size={14} aria-hidden="true" />}
          {pt ? "Detectar automaticamente" : "Auto-detect"}
        </button>
      </div>

      <div className="quick-connect-tabs" role="tablist" aria-label={pt ? "Opções rápidas de IA" : "Quick AI options"}>
        {QUICK_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={selected === opt.id}
            className={`quick-tab ${selected === opt.id ? "is-active" : ""}`}
            onClick={() => {
              setSelected(opt.id);
              setValue("");
              setFeedback(null);
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <form className="quick-connect-form" onSubmit={handleConnect}>
        <div className="quick-connect-input-wrap">
          {active.needsKey && <KeyRound size={15} aria-hidden="true" className="quick-input-icon" />}
          <input
            type={active.needsKey ? "password" : "url"}
            className="input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={pt ? active.placeholderPt : active.placeholderEn}
            aria-label={active.label}
            autoComplete="off"
            data-testid="quick-connect-input"
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy} data-testid="btn-quick-connect-submit">
          {busy ? <Loader2 size={15} className="spin-soft" aria-hidden="true" /> : null}
          {pt ? "Acordar Nubi" : "Wake Nubi"}
        </button>
      </form>

      {feedback && (
        <div className={`quick-connect-feedback is-${feedback.kind}`} role="status">
          {feedback.kind === "ok" && <CheckCircle2 size={14} aria-hidden="true" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="quick-connect-foot">
        <span>
          {pt ? "Suas chaves ficam guardadas no cofre local seguro." : "Your keys stay inside your secure local vault."}
        </span>
        <button type="button" className="btn btn-sm btn-plain" onClick={onOpenAdvancedProviders}>
          <SlidersHorizontal size={13} aria-hidden="true" />
          {pt ? "Mais opções" : "More options"}
        </button>
      </div>
    </section>
  );
};
