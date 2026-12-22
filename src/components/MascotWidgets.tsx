import React from "react";
import { MessageSquare, Plug } from "lucide-react";
import { MascotActivity, MascotMood, NubiMascot } from "./NubiMascot";
import { Locale, TranslationTable } from "../i18n/translations";
import { AppLook, TurnPulse, greeting, useAppMood } from "../hooks/useAppMood";
import type { AgentProfile, ProviderConfig } from "../types/nubi";

/** The most demanding thing the team is doing right now. */
export function teamBusy(agents: AgentProfile[]): "none" | "thinking" | "working" {
  if (agents.some((agent) => agent.status === "working")) return "working";
  if (agents.some((agent) => agent.status === "thinking")) return "thinking";
  return "none";
}

/** One agent's avatar, with its expression following what the agent is doing. */
export const AgentAvatar: React.FC<{
  agent: AgentProfile;
  size?: number;
  /** Defaults to animating only agents that are busy. */
  animated?: boolean;
  activity?: MascotActivity;
  mood?: MascotMood;
}> = React.memo(({ agent, size = 40, animated, activity, mood }) => {
  const busy: MascotActivity =
    agent.status === "working" ? "working" : agent.status === "thinking" ? "thinking" : "idle";
  const live = activity ?? (busy === "idle" && agent.mood === "alert" ? "alert" : busy);
  const expression =
    mood ??
    (live === "resting" ? "sleepy" : live === "done" ? "excited" : live === "idle"
      ? "happy"
      : live === "alert"
        ? "alert"
        : live === "birth"
          ? "excited"
          : live === "collaborating"
            ? "happy"
            : (live as MascotMood));
  return (
    <NubiMascot
      size={size}
      variant={agent.avatarVariant}
      accessory={agent.avatarAccessory}
      eyes={agent.avatarEyes}
      accentColor={agent.accentColor}
      mood={expression}
      activity={live}
      animated={animated ?? live !== "idle"}
      label={`${agent.name} avatar`}
    />
  );
});

/** Sidebar identity: the mascot reacts to the whole team, the caption says why. */
export const SidebarBrand: React.FC<{
  agents: AgentProfile[];
  pulse: TurnPulse | null;
  typing: boolean;
  tr: TranslationTable;
}> = React.memo(({ agents, pulse, typing, tr }) => {
  const look = useAppMood(teamBusy(agents), typing, pulse);
  return (
    <div className="brand-card">
      <NubiMascot size={54} mood={look.mood} activity={look.activity} label={tr.mascot.label} />
      <div style={{ minWidth: 0 }}>
        <h1 className="brand-title">Nubi</h1>
        <p className="brand-slogan">{tr.slogan}</p>
        <span className="brand-status">
          <span className="brand-status-dot" aria-hidden="true" />
          {tr.mascot[look.statusKey]}
        </span>
      </div>
    </div>
  );
});

/** Overview hero: a stage for the mascot and a speech bubble with one useful thing to say. */
export const HeroCard: React.FC<{
  locale: Locale;
  tr: TranslationTable;
  agents: AgentProfile[];
  providers: ProviderConfig[];
  pulse: TurnPulse | null;
  typing: boolean;
  onOpenRooms: () => void;
  onOpenProviders: () => void;
}> = React.memo(({ locale, tr, agents, providers, pulse, typing, onOpenRooms, onOpenProviders }) => {
  const busy = teamBusy(agents);
  const look = useAppMood(busy, typing, pulse);
  const [hearts, pet] = React.useReducer((count: number) => count + 1, 0);
  return (
    <section className="home-welcome" aria-labelledby="nubi-hero-title">
      <button type="button" className="mascot-stage" aria-label={locale.startsWith("pt") ? "Fazer carinho no Nubi" : "Pet Nubi"} onClick={pet}>
        <span className="mascot-halo" />
        <span className="mascot-puff puff-a" />
        <span className="mascot-puff puff-b" />
        <span className="mascot-puff puff-c" />
        <NubiMascot size={84} mood={look.mood} activity={look.activity} label={tr.mascot.label} />
        {hearts > 0 && <span key={hearts} className="nubi-hearts" aria-hidden="true">{hearts % 3 ? "♡ ♥ ♡" : "✦ ★ ✦"}</span>}
      </button>
      <div className="hero-copy">
        <h2 id="nubi-hero-title">
          {greeting(locale)}! {locale === "en" ? "Welcome home" : "Boas-vindas ao Nubi"}
        </h2>
        <p>{providers.some(p=>p.lastStatus==="ready" || p.hasSecret) ? tr.overview.tipReady : tr.overview.tipNoProvider}</p>
      </div>
      <div className="welcome-actions">
          <button className="btn btn-primary" onClick={onOpenRooms} data-testid="btn-open-team-room">
            <MessageSquare size={15} />
            {tr.overview.openRoom}
          </button>
          <button className="btn" onClick={onOpenProviders} data-testid="btn-connect-ai">
            <Plug size={15} />
            {tr.overview.connectAi}
          </button>
      </div>
    </section>
  );
});

export type { AppLook };
