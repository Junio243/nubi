import { useState, useRef, useEffect } from "react";
import {
  ArrowLeft,
  ArrowRight,
  MessageCircle,
  Palette,
  GripHorizontal,
} from "lucide-react";
import type { AgentProfile } from "../types/nubi";
import type { Locale, TranslationTable } from "../i18n/translations";
import { AgentAvatar } from "./MascotWidgets";
import { TurnPulse, useAppMood } from "../hooks/useAppMood";
import { useRoomLife, type RoomMood } from "../hooks/useRoomLife";
import { describeAvatar, faceParts, type MascotActivity } from "./NubiMascot";
import { mountRoomEnvironment, type RoomStage, type StageCompanion } from "./room3d";
import "../styles/room.css";

interface RoomProps {
  liveRooms: Record<string,string>;
  agents: AgentProfile[];
  pulse: TurnPulse | null;
  locale: Locale;
  tr: TranslationTable;
  onChat: (a: AgentProfile) => void;
  onEdit: (a: AgentProfile) => void;
  completedTasks?: number;
}

function readOrder(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) && ids.every((id) => typeof id === "string")
      ? [...new Set<string>(ids)]
      : [];
  } catch {
    return [];
  }
}

/** How a companion's portrait shows what the house is doing. */
function portraitActivity(mood: RoomMood): MascotActivity {
  switch (mood) {
    case "working":
      return "working";
    case "thinking":
      return "thinking";
    case "talking":
      return "collaborating";
    case "listening":
      return "listening";
    case "celebrating":
      return "done";
    case "alert":
      return "alert";
    case "offering":
      return "collaborating";
    case "receiving":
      return "curious";
    case "sleeping":
      return "resting";
    default:
      return "idle";
  }
}

/** The companion the house should talk about first, so the caption is never empty. */
const HEADLINE_ORDER: RoomMood[] = [
  "alert",
  "offering",
  "receiving",
  "celebrating",
  "working",
  "thinking",
  "talking",
  "sleeping",
];

export function CompanionRoom({
  agents,
  liveRooms,
  pulse,
  locale,
  tr,
  onChat,
  onEdit,
  completedTasks = 0,
}: RoomProps) {
  const pt = locale === "pt-BR";
  const key =
    "nubi.room.v1:" + (sessionStorage.getItem("nubi_remote_url") ?? "desktop");
  const [order, setOrder] = useState(() => readOrder(key));
  const [selected, select] = useState("");
  const [wave, setWave] = useState("");
  const [moving, setMoving] = useState("");
  const drag = useRef<{
    id: string;
    x: number;
    target: HTMLButtonElement;
    moved: boolean;
  } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const sceneHost = useRef<HTMLDivElement>(null);
  const stage = useRef<RoomStage | null>(null);
  const look = useAppMood("none", Boolean(wave), pulse);
  // Every reaction below comes from an event the Rust core emitted; there is no idle timer.
  const life = useRoomLife(agents);
  const byId = new Map(agents.map((a) => [a.id, a]));
  const ids = [
    ...new Set([...order.filter((id) => byId.has(id)), ...byId.keys()]),
  ];
  const active = byId.get(selected);
  const busy = new Set(
    agents.filter((a) => a.status === "thinking" || a.status === "working"),
  );
  const counts = new Map<string, number>();
  for (const agent of busy) {
    const room = liveRooms[agent.id];
    if (room) counts.set(room, (counts.get(room) ?? 0) + 1);
  }
  const current = ids.indexOf(selected);

  const companions: StageCompanion[] = ids.map((id) => {
    const agent = byId.get(id)!;
    const described = describeAvatar(agent.avatarVariant, agent.avatarAccessory, agent.avatarEyes);
    const [, mouth] = faceParts(agent.avatarEyes ?? "");
    return {
      id: agent.id,
      name: agent.name,
      look: {
        species: described.species,
        color: agent.accentColor,
        eyes: described.eyes,
        mouth,
        accessory: described.accessory,
        activity: "idle",
        animated: true,
      },
    };
  });
  const companionKey = JSON.stringify(companions);
  const moodKey = JSON.stringify(life.moods);
  // The effects below only fire when the scene really changed; they read the latest value here.
  const latest = useRef({ companions, moods: life.moods });
  latest.current = { companions, moods: life.moods };

  function moodOf(id: string): RoomMood {
    return life.moods[id]?.mood ?? "idle";
  }

  function activityOf(agent: AgentProfile): MascotActivity {
    if (busy.has(agent) && (counts.get(liveRooms[agent.id]) ?? 0) > 1) return "collaborating";
    if (agent.status === "waiting_approval") return "alert";
    if (wave === agent.id) return "birth";
    if (pulse?.agentId === agent.id && (look.activity === "done" || look.activity === "alert")) {
      return look.activity;
    }
    return portraitActivity(moodOf(agent.id));
  }

  const headline = HEADLINE_ORDER.map((mood) => ({
    mood,
    agent: ids.map((id) => byId.get(id)!).find((a) => moodOf(a.id) === mood),
  })).find((entry) => entry.agent);

  function headlineText(): string {
    if (!headline || !headline.agent) return tr.room.calm;
    const name = headline.agent.name;
    const target = life.moods[headline.agent.id]?.targetId
      ? byId.get(life.moods[headline.agent.id].targetId!)?.name
      : undefined;
    switch (headline.mood) {
      case "alert":
        return tr.room.needsHelp(name);
      case "offering":
        return target ? tr.room.offers(name, target) : tr.room.calm;
      case "receiving":
        return target ? tr.room.receives(name, target) : tr.room.calm;
      case "celebrating":
        return tr.room.celebrates(name);
      case "working":
        return tr.room.working(name);
      case "thinking":
        return tr.room.thinking(name);
      case "talking":
        return tr.room.talking(name);
      case "sleeping":
        return tr.room.sleeping(name);
      default:
        return tr.room.calm;
    }
  }

  useEffect(() => {
    if (!wave) return;
    const timer = setTimeout(() => setWave(""), 1200);
    return () => clearTimeout(timer);
  }, [wave]);

  useEffect(() => {
    if (!sceneHost.current) return;
    const mounted = mountRoomEnvironment(sceneHost.current, {
      onSelect: (id) => {
        select(id);
        setWave(id);
      },
      onOpenChat: (id) => {
        const found = latest.current.companions.find((c) => c.id === id);
        if (found) {
          const agent = byId.get(id);
          if (agent) onChat(agent);
        }
      },
    });
    stage.current = mounted;
    return () => {
      mounted.dispose();
      stage.current = null;
    };
  }, []);

  useEffect(() => {
    stage.current?.setCompanions(latest.current.companions);
  }, [companionKey]);

  useEffect(() => {
    stage.current?.setMoods(latest.current.moods);
  }, [moodKey]);

  useEffect(() => {
    stage.current?.setSelected(selected);
  }, [selected]);

  function move(id: string, to: number) {
    if (!ids.includes(id) || to < 0 || to >= ids.length) return;
    const next = ids.filter((item) => item !== id);
    next.splice(to, 0, id);
    setOrder(next);
    select(id);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* session only */
    }
    requestAnimationFrame(() =>
      strip.current?.children[to]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      }),
    );
  }

  function finish(x?: number) {
    const held = drag.current;
    drag.current = null;
    setMoving("");
    if (!held) return;
    held.target.style.removeProperty("translate");
    if (!held.moved || x === undefined || !strip.current) return;
    const boxes = Array.from(strip.current.children, (child) =>
      child.getBoundingClientRect(),
    );
    const centers = boxes.map((box) => Math.abs(box.left + box.width / 2 - x));
    move(held.id, centers.indexOf(Math.min(...centers)));
  }

  if (!agents.length) return null;
  return (
    <section className="companion-room" aria-label={tr.overview.teamTitle}>
      <div className="room-stage">
        <div ref={sceneHost} className="room-scene" aria-hidden="true" />
        <p className="room-live" data-testid="room-live" aria-live="polite">
          {headlineText()}
        </p>
      </div>
      <div
        className={
          "room-floor living-world" +
          (completedTasks >= 3 ? " unlock-plant" : "") +
          (completedTasks >= 8 ? " unlock-lamp" : "")
        }
        data-hour={new Date().getHours()}
        ref={strip}
        tabIndex={0}
        role="group"
        aria-label={tr.overview.teamTitle}
      >
        {ids.map((id, index) => {
          const a = byId.get(id)!;
          const activity = activityOf(a);
          const working = activity === "working" || activity === "thinking" || activity === "collaborating";
          return (
            <div
              key={id}
              className="room-seat"
              data-mood={moodOf(id)}
              data-testid={`overview-agent-${a.name}`}
            >
              <button
                type="button"
                aria-pressed={selected === id}
                className={"room-friend" + (moving === id ? " moving" : "")}
                title={a.role + " · " + a.providerId + " · " + a.model}
                aria-label={a.name + ", " + tr.status[a.status] + " · " + tr.room.moodLabels[moodOf(id)]}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                onKeyDown={(event) => {
                  if (
                    event.altKey &&
                    ["ArrowLeft", "ArrowRight"].includes(event.key)
                  ) {
                    event.preventDefault();
                    move(id, index + (event.key === "ArrowLeft" ? -1 : 1));
                  }
                }}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0 || drag.current) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = {
                    id,
                    x: e.clientX,
                    target: e.currentTarget,
                    moved: false,
                  };
                }}
                onPointerMove={(e) => {
                  const held = drag.current;
                  if (!held || held.id !== id || !e.isPrimary) return;
                  const dx = e.clientX - held.x;
                  if (Math.abs(dx) < 6 && !held.moved) return;
                  held.moved = true;
                  setMoving(id);
                  held.target.style.translate = dx + "px -6px";
                }}
                onPointerCancel={() => finish()}
                onLostPointerCapture={() => {
                  if (drag.current?.id === id) finish();
                }}
                onPointerUp={(e) => finish(e.clientX)}
                onClick={() => {
                  select(id);
                  setWave(id);
                }}
              >
                <AgentAvatar
                  agent={a}
                  size={96}
                  animated={index < 6 || working || wave === id}
                  activity={activity}
                />
                <span className="agent-tile-name">{a.name}</span>
                {a.status !== "idle" && (
                  <span className="room-state">{tr.status[a.status]}</span>
                )}
              </button>
            </div>
          );
        })}
      </div>
      <div className="room-controls">
        {active ? (
          <>
            <span className="room-identity" aria-live="polite">
              <strong>{active.name}</strong> · {active.role}
            </span>
            <button
              className="btn btn-sm"
              disabled={current === 0}
              aria-label={pt ? "Mover para esquerda" : "Move left"}
              onClick={() => move(selected, current - 1)}
            >
              <ArrowLeft size={16} />
            </button>
            <button
              className="btn btn-sm"
              disabled={current === ids.length - 1}
              aria-label={pt ? "Mover para direita" : "Move right"}
              onClick={() => move(selected, current + 1)}
            >
              <ArrowRight size={16} />
            </button>
            <button className="btn btn-sm" onClick={() => onEdit(active)}>
              <Palette size={16} />
              {pt ? "Personalizar" : "Customize"}
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => onChat(active)}
            >
              <MessageCircle size={16} />
              {tr.overview.chat}
            </button>
          </>
        ) : (
          <>
            <GripHorizontal size={18} />
            {pt
              ? "Escolha um companheiro para conversar ou personalizar. Arraste para reorganizar."
              : "Pick a companion to chat or customize. Drag to rearrange."}
          </>
        )}
      </div>
    </section>
  );
}
