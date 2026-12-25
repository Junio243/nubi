import { useEffect, useRef, useState } from "react";
import { isEvent, subscribeNubiEvents, type AgentTurnPayload } from "../api/bridge";
import { parseMessageMeta, type AgentProfile, type RoomMessage } from "../types/nubi";

/**
 * What one companion is doing in the house right now. Every value except `sleeping` comes from
 * something the Rust core actually emitted; `sleeping` is the absence of those events for a while.
 */
export type RoomMood =
  | "idle"
  | "thinking"
  | "working"
  | "talking"
  | "listening"
  | "celebrating"
  | "alert"
  | "offering"
  | "receiving"
  | "sleeping";

/** One thing the core said, kept only as long as its reaction can still be showing. */
export interface RoomSignal {
  seq: number;
  kind: "turn" | "message" | "task";
  agentId: string;
  /** `completed`, `failed`, `stopped`, `running`… exactly what the core reported. */
  status?: string;
  /** `metadata.phase` of a tool-progress message. */
  phase?: string;
  /** Only kept so a mention of a teammate can be found; already user-facing text. */
  text?: string;
  at: number;
}

export interface RoomMoodState {
  mood: RoomMood;
  /** Who this companion is looking at or offering something to. */
  targetId?: string;
}

/** How long a reaction stays on screen after the event that caused it. */
const WINDOW = {
  talk: 7_000,
  celebrate: 7_000,
  alert: 9_000,
  offer: 11_000,
  /** No real event for this long and the house dozes off. */
  sleep: 120_000,
} as const;

const MAX_SIGNALS = 64;

/** A teammate named in a message — `@Nubi` always counts, a bare word only when it is a name. */
function mentions(text: string, name: string): boolean {
  const needle = name.trim().toLowerCase();
  if (needle.length < 3) return false;
  const source = text.toLowerCase();
  if (source.includes("@" + needle)) return true;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, "u").test(source);
}

/**
 * Turns the events the core emitted into one mood per companion. Pure on purpose: the house's
 * behaviour is testable without a browser, a canvas or a timer.
 */
export function deriveRoomMoods(
  agents: AgentProfile[],
  signals: RoomSignal[],
  now: number,
  lastActivityAt: number,
): Record<string, RoomMoodState> {
  const named = agents.map((agent) => ({ id: agent.id, name: agent.name }));
  const offering = new Map<string, string>();
  const receiving = new Map<string, string>();
  const finished = new Set<string>();
  const failed = new Set<string>();
  const speaking: string[] = [];

  for (const signal of signals) {
    const age = now - signal.at;
    if (age < 0) continue;
    if (signal.kind === "message") {
      if (age <= WINDOW.offer && signal.text && !offering.has(signal.agentId)) {
        const target = named.find(
          (other) => other.id !== signal.agentId && mentions(signal.text!, other.name),
        );
        if (target) {
          offering.set(signal.agentId, target.id);
          receiving.set(target.id, signal.agentId);
        }
      }
      if (age <= WINDOW.talk) speaking.push(signal.agentId);
    }
    if (age <= WINDOW.celebrate) {
      if (signal.status === "completed") finished.add(signal.agentId);
    }
    if (age <= WINDOW.alert) {
      if (signal.status === "failed" || signal.status === "stopped" || signal.phase === "failed") {
        failed.add(signal.agentId);
      }
    }
  }

  const speaker = speaking.length ? speaking[speaking.length - 1] : undefined;
  const moods: Record<string, RoomMoodState> = {};
  for (const agent of agents) {
    const id = agent.id;
    let mood: RoomMood;
    if (agent.status === "working") mood = "working";
    else if (agent.status === "thinking") mood = "thinking";
    else if (offering.has(id)) mood = "offering";
    else if (receiving.has(id)) mood = "receiving";
    else if (finished.has(id)) mood = "celebrating";
    else if (failed.has(id)) mood = "alert";
    else if (speaker === id) mood = "talking";
    else if (speaker) mood = "listening";
    else if (now - lastActivityAt > WINDOW.sleep) mood = "sleeping";
    else mood = "idle";
    const targetId = speaker && speaker !== id ? speaker : (offering.get(id) ?? receiving.get(id));
    moods[id] = targetId ? { mood, targetId } : { mood };
  }
  return moods;
}

/** The next moment one of those moods expires on its own. */
function nextExpiry(signals: RoomSignal[], lastActivityAt: number, now: number): number | null {
  const limits = [WINDOW.talk, WINDOW.celebrate, WINDOW.alert, WINDOW.offer, WINDOW.sleep];
  for (const signal of signals) {
    for (const limit of limits) {
      const at = signal.at + limit;
      if (at > now) return at;
    }
  }
  return lastActivityAt + WINDOW.sleep > now ? lastActivityAt + WINDOW.sleep : null;
}

/**
 * Subscribes to what the core reports about agents (`agent.turn`, `room.message` with its
 * `metadata.phase`, `task.updated`) and derives the house's state from it. Nothing here invents
 * activity: no event, no reaction.
 */
export function useRoomLife(agents: AgentProfile[]): {
  moods: Record<string, RoomMoodState>;
  lastActivityAt: number;
  signals: number;
} {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(mountedAt);
  const [version, setVersion] = useState(0);
  const signals = useRef<RoomSignal[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    const push = (signal: Omit<RoomSignal, "seq">) => {
      signals.current = [...signals.current, { ...signal, seq: ++seq.current }].slice(
        -MAX_SIGNALS,
      );
      // The clock has to move with the event, otherwise a just-arrived signal reads as future
      // and is ignored until some other timer happens to re-render the house.
      setNow(Date.now());
      setVersion((value) => value + 1);
    };
    return subscribeNubiEvents((event) => {
      const turn = isEvent<AgentTurnPayload>(event, "agent.turn");
      if (turn && turn.phase !== "started") {
        push({ kind: "turn", agentId: turn.agentId, status: turn.phase, at: Date.now() });
        return;
      }
      const message = isEvent<RoomMessage>(event, "room.message");
      if (message && message.senderId) {
        push({
          kind: "message",
          agentId: message.senderId,
          phase: parseMessageMeta(message.metadataJson).phase,
          text: message.senderKind === "agent" ? message.content.slice(0, 600) : undefined,
          at: Date.now(),
        });
        return;
      }
      const task = isEvent<{ taskId: string; agentId?: string; status?: string }>(
        event,
        "task.updated",
      );
      if (task?.agentId && task.status) {
        push({ kind: "task", agentId: task.agentId, status: task.status, at: Date.now() });
      }
    });
  }, []);

  const newest = signals.current.reduce((at, signal) => Math.max(at, signal.at), mountedAt);
  const lastActivityAt = Math.max(mountedAt, newest);

  // A reaction ends by itself: wake exactly when the next one expires, never on a fixed tick.
  useEffect(() => {
    void version;
    const at = nextExpiry(signals.current, lastActivityAt, now);
    if (at === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()) + 20);
    return () => window.clearTimeout(timer);
  }, [version, now, lastActivityAt]);

  return {
    moods: deriveRoomMoods(agents, signals.current, now, lastActivityAt),
    lastActivityAt,
    signals: version,
  };
}
