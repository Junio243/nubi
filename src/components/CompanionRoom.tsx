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
import { mountRoomEnvironment } from "./room3d";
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
  const sceneHost = useRef<HTMLCanvasElement>(null);
  const look = useAppMood("none", Boolean(wave), pulse);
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

  useEffect(() => {
    if (!wave) return;
    const timer = setTimeout(() => setWave(""), 1200);
    return () => clearTimeout(timer);
  }, [wave]);

  useEffect(() => {
    if (!sceneHost.current) return;
    return mountRoomEnvironment(sceneHost.current);
  }, []);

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
      <canvas ref={sceneHost} className="room-scene" aria-hidden="true" />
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
          const working = busy.has(a);
          const activity = working
            ? (counts.get(liveRooms[id]) ?? 0) > 1
              ? "collaborating"
              : a.status === "thinking"
                ? "thinking"
                : "working"
            : a.status === "waiting_approval"
              ? "alert"
              : wave === id
                ? "birth"
                : pulse?.agentId === id &&
                    (look.activity === "done" || look.activity === "alert")
                  ? look.activity
                  : look.activity === "resting"
                    ? "resting"
                    : "idle";
          return (
            <div
              key={id}
              className="room-seat"
              data-testid={`overview-agent-${a.name}`}
            >
              <button
                type="button"
                aria-pressed={selected === id}
                className={"room-friend" + (moving === id ? " moving" : "")}
                title={a.role + " · " + a.providerId + " · " + a.model}
                aria-label={a.name + ", " + tr.status[a.status]}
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
                  size={164}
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
