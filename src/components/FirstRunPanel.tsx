import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RefreshCw, Sparkles, Plug, Heart } from "lucide-react";
import { nubiRpc } from "../api/bridge";
import type { AgentProfile, ProviderConfig } from "../types/nubi";
import type { Locale, TranslationTable } from "../i18n/translations";
import { NubiMascot } from "./NubiMascot";
import { FIRST_AGENT_TOOLS, draftFirstAgent } from "./firstRunDraft";
import "../styles/first-run.css";

interface FirstRunProps {
  setup?: { nickname: string; answer: string };
  onSetup?: (draft: { nickname: string; answer: string }) => void;
  locale: Locale;
  tr: TranslationTable;
  providers: ProviderConfig[];
  onOpenProviders: () => void;
  onCreated: (agent: AgentProfile, answer: string) => void;
}

type Step = "hello" | "provider" | "confirm";

/** A provider this machine can actually talk to right now. */
function usable(provider: ProviderConfig): boolean {
  return provider.enabled && provider.lastStatus === "ready";
}

/**
 * First access. Nubi introduces itself, asks what the person wants to do, walks them through
 * connecting an AI, and only then creates the first agent — from that conversation.
 */
export function FirstRunPanel({ locale, tr, providers, onOpenProviders, onCreated, setup, onSetup }: FirstRunProps) {
  const copy = tr.firstRun;
  const [step, setStep] = useState<Step>(setup ? "provider" : "hello");
  const [answer, setAnswer] = useState(setup?.answer ?? "");
  const [nickname, setNickname] = useState(setup?.nickname ?? "");
  const [greeting, setGreeting] = useState(false);
  const greetingTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(greetingTimer.current), []);

  function sayHello() {
    window.clearTimeout(greetingTimer.current);
    setGreeting(true);
    greetingTimer.current = window.setTimeout(() => setGreeting(false), 2400);
  }
  const [known, setKnown] = useState<ProviderConfig[] | null>(null);
  const [providerId, setProviderId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");

  const listed = known ?? providers;
  const ready = listed.filter(usable);
  const draft = draftFirstAgent(answer, locale);
  const chosen = ready.find((provider) => provider.id === providerId) ?? ready[0];

  async function scan() {
    setScanning(true);
    setError("");
    try {
      await nubiRpc("scan_environment", { locale });
      const fresh = await nubiRpc<ProviderConfig[]>("list_providers");
      setKnown(fresh);
    } catch (err) {
      setError(String(err));
    } finally {
      setScanning(false);
    }
  }

  // Only when the person reaches the provider step, and never again on later renders.
  useEffect(() => {
    if (step !== "provider") return;
    void scan();
  }, [step]);

  useEffect(() => {
    if (step === "confirm" && !name) setName(draft.name);
  }, [step, draft.name]);

  async function create() {
    if (!chosen) {
      setError(copy.noProviderError);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const agent = await nubiRpc<AgentProfile>("create_first_agent", {
        nickname: nickname.trim(),
        name: name.trim() || draft.name,
        role: draft.role,
        personality: draft.personality,
        avatarVariant: draft.species,
        avatarAccessory: draft.accessory,
        avatarEyes: draft.eyes,
        accentColor: draft.color,
        providerId: chosen.id,
        model: chosen.defaultModel,
        inheritProviderModel: true,
        autonomyLevel: "balanced",
        allowedTools: FIRST_AGENT_TOOLS,
      });
      onCreated(agent, answer.trim());
    } catch (err) {
      setError(typeof err === "string" ? err : copy.error);
    } finally {
      setBusy(false);
    }
  }

  const stepIndex = step === "hello" ? 1 : step === "provider" ? 2 : 3;

  return (
    <section className="first-run" aria-labelledby="first-run-title" data-testid="first-run">
      <div className="first-run-scene">
        <button className="first-run-nubi" type="button" data-testid="greet-nubi"
          aria-label={copy.greet} onClick={sayHello} data-greeting={greeting}>
          <svg className="first-run-sky" viewBox="0 0 320 320" aria-hidden="true">
            <path fill="currentColor" opacity=".28" d="M0 212Q40 176 72 201Q108 172 144 219Q190 186 226 214Q266 167 320 197V320H0Z"/>
            <path fill="currentColor" opacity=".55" d="M0 236Q32 200 68 222Q118 193 160 246Q225 212 252 232Q295 200 320 232V320H0Z"/>
            <path fill="currentColor" opacity=".75" d="M0 262Q52 237 83 254Q123 214 173 252Q208 237 233 254Q294 231 320 257V320H0Z"/>
            {[[58,94,1],[241,68,.64],[212,36,.38],[92,60,.42],[276,126,.47],[36,192,.5],[251,221,.94]].map(([x,y,s]) =>
              <path key={x} transform={`translate(${x} ${y}) scale(${s})`} fill={s>.7?"#ffda80":"white"}
                d="M0 -13 Q2 -2 11 0 Q2 2 0 13 Q-2 2 -11 0 Q-2 -2 0 -13Z"/>)}
          </svg>
          <NubiMascot size={270} mood="happy" activity={greeting ? "birth" : step === "hello" ? "listening" : "curious"} label="" />
          {greeting && <span className="greeting-hearts" aria-hidden="true">
            <Heart size={23} fill="currentColor"/><Heart size={16} fill="currentColor"/><Heart size={28} fill="currentColor"/>
          </span>}
        </button>
        <span className="greeting-caption" aria-live="polite">
          {greeting ? copy.greeted(nickname.trim()) : copy.greet}
        </span>
      </div>
      <div className="first-run-body">
        <p className="first-run-step">{copy.step(stepIndex, 3)}</p>

        {step === "hello" && (
          <>
            <h2 id="first-run-title">{copy.title}</h2>
            <p className="first-run-intro">{copy.intro}</p>
            <form
              className="first-run-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (answer.trim()) {
                  setName(draft.name);
                  setStep("provider");
                }
              }}
            >
              <label className="first-run-label" htmlFor="first-run-nickname">{copy.nickname}</label>
              <input id="first-run-nickname" data-testid="first-run-nickname" className="first-run-input"
                autoFocus maxLength={40} value={nickname} placeholder={copy.optional}
                onChange={event => setNickname(event.target.value)} />
              <label className="first-run-label" htmlFor="first-run-answer">
                {copy.question}
              </label>
              <input
                id="first-run-answer"
                data-testid="first-run-answer"
                className="first-run-input"
                value={answer}
                maxLength={1000}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder={copy.placeholder}
              />
              <div className="first-run-ideas">
                {copy.ideas.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => setAnswer(idea)}
                  >
                    {idea}
                  </button>
                ))}
              </div>
              <button className="btn btn-primary" type="submit" disabled={!answer.trim()}>
                {copy.continue}
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </form>
          </>
        )}

        {step === "provider" && (
          <>
            <h2 id="first-run-title">{copy.providerTitle}</h2>
            <p className="first-run-intro">{copy.providerIntro}</p>
            {error && <p role="alert" className="first-run-error">{error}</p>}
            {scanning ? <p role="status">{copy.providerScanning}</p> : ready.length === 0 ? (
              <p className="first-run-empty" data-testid="first-run-no-provider">
                {copy.providerEmpty}
              </p>
            ) : (
              <ul className="first-run-providers" data-testid="first-run-providers">
                {ready.map((provider) => (
                  <li key={provider.id}>
                    <label className="first-run-provider">
                      <input
                        type="radio"
                        name="first-provider"
                        value={provider.id}
                        checked={chosen?.id === provider.id}
                        onChange={() => setProviderId(provider.id)}
                      />
                      <span>
                        <strong>{provider.displayName}</strong>
                        <small>{provider.defaultModel}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="first-run-actions">
              <button className="btn btn-soft btn-sm" type="button" onClick={() => setStep("hello")}>
                <ArrowLeft size={14} aria-hidden="true" />
                {copy.back}
              </button>
              <button
                className="btn btn-soft btn-sm"
                type="button"
                onClick={() => void scan()}
                disabled={scanning}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {scanning ? copy.providerScanning : copy.providerScan}
              </button>
              <button className="btn btn-soft btn-sm" type="button" onClick={() => {
                onSetup?.({ nickname, answer });
                onOpenProviders();
              }}>
                <Plug size={14} aria-hidden="true" />
                {copy.providerOpen}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={scanning || !chosen}
                onClick={() => setStep("confirm")}
              >
                {copy.continue}
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        )}

        {step === "confirm" && (
          <>
            <h2 id="first-run-title">{copy.confirmTitle(name || draft.name)}</h2>
            <p className="first-run-intro">{copy.confirmIntro}</p>
            <p className="first-run-intro">{copy.tools}</p>
            <p className="first-run-goal">{answer.trim()}</p>
            <div className="first-run-card" data-testid="first-run-draft">
              <div className="first-run-draft-look" aria-hidden="true">
                <NubiMascot
                  size={92}
                  variant={draft.species}
                  accessory={draft.accessory}
                  eyes={draft.eyes}
                  accentColor={draft.color}
                  mood="happy"
                  animated={false}
                  label=""
                />
              </div>
              <div className="first-run-draft-fields">
                <label className="first-run-label" htmlFor="first-run-name">
                  {copy.nameLabel}
                </label>
                <input
                  id="first-run-name"
                  data-testid="first-run-name"
                  className="first-run-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <p className="first-run-role">{draft.role}</p>
                <p className="first-run-personality">{draft.personality}</p>
                <p className="first-run-model">
                  <Sparkles size={13} aria-hidden="true" />
                  {chosen ? `${chosen.displayName} · ${chosen.defaultModel}` : copy.noProviderError}
                </p>
              </div>
            </div>
            {error && (
              <p className="first-run-error" role="alert" data-testid="first-run-error">
                {error}
              </p>
            )}
            <div className="first-run-actions">
              <button
                className="btn btn-soft btn-sm"
                type="button"
                onClick={() => setStep("provider")}
                disabled={busy}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                {copy.back}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                data-testid="first-run-create"
                onClick={() => void create()}
                disabled={busy || !chosen}
              >
                {busy ? copy.creating : copy.create}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export default FirstRunPanel;
