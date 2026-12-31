import { useEffect, useState } from "react";
import { MascotActivity, MascotMood } from "../components/NubiMascot";

/** The last turn lifecycle event the app saw, used for short-lived mascot reactions. */
export interface TurnPulse {
  agentId?: string;
  phase: "started" | "paused" | "completed" | "failed" | "stopped";
  at: number;
}

/** How the mascot should look right now. */
export interface AppLook {
  mood: MascotMood;
  activity: MascotActivity;
  /** Key of the caption under the mascot (see `translations.mascot`). */
  statusKey: "listening" | "thinking" | "working" | "alert" | "done" | "resting" | "idle";
}

const ALERT_WINDOW_MS = 9_000;
const DONE_WINDOW_MS = 3_200;
const REST_AFTER_MS = 120_000;
const TICK_MS = 1_500;

function computeLook(
  busy: "none" | "thinking" | "working",
  typing: boolean,
  pulse: TurnPulse | null,
  interactedAt: number,
  now: number
): AppLook {
  if (typing) return { mood: "listening", activity: "listening", statusKey: "listening" };
  if (busy === "thinking") return { mood: "thinking", activity: "thinking", statusKey: "thinking" };
  if (busy === "working") return { mood: "working", activity: "working", statusKey: "working" };
  if (pulse && pulse.phase === "paused") {
    return { mood: "sleepy", activity: "resting", statusKey: "resting" };
  }
  if (pulse && pulse.phase === "failed" && now - pulse.at < ALERT_WINDOW_MS) {
    return { mood: "alert", activity: "alert", statusKey: "alert" };
  }
  if (pulse && pulse.phase === "completed" && now - pulse.at < DONE_WINDOW_MS) {
    return { mood: "excited", activity: "done", statusKey: "done" };
  }
  if (now - interactedAt > REST_AFTER_MS) {
    return { mood: "sleepy", activity: "resting", statusKey: "resting" };
  }
  return { mood: "happy", activity: "idle", statusKey: "idle" };
}

/**
 * Derives the mascot's expression from what the team is doing. Timed reactions (a short
 * celebration, a brief alert, dozing off when nothing happens) wake this hook's host up
 * exactly when they change — never the whole app.
 */
export function useAppMood(
  busy: "none" | "thinking" | "working",
  typing: boolean,
  pulse: TurnPulse | null
): AppLook {
  const [now, setNow] = useState(() => Date.now());
  // Starting the app counts as something happening: the mascot wakes up awake.
  const [typedAt, setTypedAt] = useState(() => Date.now());

  // The moment something last happened is worked out while rendering, so a new event
  // counts immediately instead of one render late.
  useEffect(() => {
    if (typing) setTypedAt(Date.now());
  }, [typing]);
  const interactedAt = Math.max(typedAt, pulse?.at ?? 0);

  const look = computeLook(busy, typing, pulse, interactedAt, now);
  const celebrating = look.statusKey === "done";
  const alerting = look.statusKey === "alert";

  // A reaction ends by itself: wake up as soon as its window has closed.
  useEffect(() => {
    if (!pulse || !(celebrating || alerting)) return;
    const span = celebrating ? DONE_WINDOW_MS : ALERT_WINDOW_MS;
    const remaining = Math.max(0, span - (Date.now() - pulse.at));
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 20);
    return () => window.clearTimeout(timer);
  }, [celebrating, alerting, pulse]);

  // Falling asleep is the one change nothing else triggers, so it gets its own alarm:
  // a few slow ticks carry the clock across the threshold, then it stops.
  useEffect(() => {
    const restAt = interactedAt + REST_AFTER_MS;
    let ticker = 0;
    const alarm = window.setTimeout(
      () => {
        let ticksLeft = 3;
        ticker = window.setInterval(() => {
          setNow(Date.now());
          ticksLeft -= 1;
          if (ticksLeft === 0) window.clearInterval(ticker);
        }, TICK_MS);
      },
      Math.max(0, restAt - 2 * TICK_MS - Date.now())
    );
    return () => {
      window.clearTimeout(alarm);
      window.clearInterval(ticker);
    };
  }, [interactedAt]);

  return look;
}

/** Localised time-of-day greeting. */
export function greeting(locale: "pt-BR" | "en"): string {
  const hour = new Date().getHours();
  if (locale === "pt-BR") {
    return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  }
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}
