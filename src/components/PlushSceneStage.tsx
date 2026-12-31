import React, { useEffect, useMemo, useRef, useState } from "react";
import { Heart } from "lucide-react";

export type PlushMood =
  | "home"
  | "idle"
  | "resting"
  | "sleeping"
  | "sleepy"
  | "thinking"
  | "researching"
  | "working"
  | "coding"
  | "collaborating"
  | "approval"
  | "waiting_approval"
  | "error"
  | "alert"
  | "done"
  | "celebrating"
  | "happy";

interface PlushSceneStageProps {
  variant?: "home" | "workspace";
  mood: PlushMood | string;
  pt?: boolean;
  caption?: string;
  className?: string;
  onPet?: () => void;
}

interface SceneAsset {
  key: string;
  src: string;
  altPt: string;
  altEn: string;
  greetPt: string;
  greetEn: string;
}

const SCENES: Record<string, SceneAsset> = {
  home: {
    key: "home",
    src: "/plush/home-sanctuary.webp",
    altPt: "Nubi de pelúcia acenando em cima de uma almofada lavanda no quarto acolhedor ao pôr do sol",
    altEn: "Plush Nubi waving on a lavender cushion inside a cozy sunlit sunset room",
    greetPt: "Oba! Como posso ajudar hoje?",
    greetEn: "Hi! How can I help today?",
  },
  working: {
    key: "working",
    src: "/plush/state-working.webp",
    altPt: "Nubi de pelúcia trabalhando concentrado em seu notebook lavanda com sua ajudante coelhinha",
    altEn: "Plush Nubi focused and typing on a lavender cloud laptop with a pink bunny helper",
    greetPt: "Estou cuidando de tudo por aqui!",
    greetEn: "Working carefully on your task!",
  },
  researching: {
    key: "researching",
    src: "/plush/state-researching.webp",
    altPt: "Nubi de pelúcia pesquisando com uma lupa dourada e brilhos lavanda",
    altEn: "Plush Nubi researching with a golden magnifying glass and soft sparkles",
    greetPt: "Conferindo fontes oficiais!",
    greetEn: "Checking official sources!",
  },
  approval: {
    key: "approval",
    src: "/plush/state-approval.webp",
    altPt: "Nubi de pelúcia segurando um escudo dourado com fechadura aguardando autorização",
    altEn: "Plush Nubi politely holding a golden keyhole shield waiting for your approval",
    greetPt: "Preciso da sua autorização para continuar.",
    greetEn: "I need your approval to continue.",
  },
  celebrating: {
    key: "celebrating",
    src: "/plush/state-celebrating.webp",
    altPt: "Nubi de pelúcia comemorando com confetes em tons pastel e selo de verificado verde-menta",
    altEn: "Plush Nubi jumping joyfully with pastel confetti and a mint checkmark badge",
    greetPt: "Prontinho e verificado!",
    greetEn: "All done and verified!",
  },
  error: {
    key: "error",
    src: "/plush/state-error.webp",
    altPt: "Nubi de pelúcia segurando uma lanterna âmbar acolhedora indicando que algo precisa de revisão",
    altEn: "Plush Nubi gently holding a warm amber lantern while handling an error",
    greetPt: "Encontrei um obstáculo, vou ajudar a resolver.",
    greetEn: "Hit a snag — let's solve it together.",
  },
  resting: {
    key: "resting",
    src: "/plush/state-resting.webp",
    altPt: "Nubi de pelúcia descansando tranquilamente na almofada lavanda sob a luz da luminária de nuvem",
    altEn: "Plush Nubi resting peacefully on the lavender cushion beneath a glowing cloud lamp",
    greetPt: "Zzz… pronto para retomar quando você quiser.",
    greetEn: "Zzz… ready to resume whenever you want.",
  },
};

const ALL_URLS = Object.values(SCENES).map((s) => s.src);

function resolveSceneKey(mood: string, variant: "home" | "workspace"): string {
  const m = mood.toLowerCase();
  if (m === "approval" || m === "waiting_approval") return "approval";
  if (m === "error" || m === "alert" || m === "failed") return "error";
  if (m === "celebrating" || m === "done" || m === "happy") return "celebrating";
  if (m === "researching") return "researching";
  if (m === "working" || m === "coding" || m === "collaborating" || m === "thinking") return "working";
  if (m === "resting" || m === "sleeping" || m === "sleepy" || m === "paused") return "resting";
  if (variant === "home" || m === "home" || m === "idle") return "home";
  return "resting";
}

function shouldReduceMotion(): boolean {
  if (typeof window === "undefined") return false;
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const lowCores =
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    navigator.hardwareConcurrency <= 2;
  return media || lowCores;
}

export const PlushSceneStage: React.FC<PlushSceneStageProps> = ({
  variant = "home",
  mood,
  pt = true,
  caption,
  className = "",
  onPet,
}) => {
  const sceneKey = resolveSceneKey(mood, variant);
  const scene = SCENES[sceneKey] ?? SCENES.home;
  const [displayedKey, setDisplayedKey] = useState(sceneKey);
  const [prevKey, setPrevKey] = useState<string | null>(null);
  const [greeting, setGreeting] = useState<string | null>(null);
  const [heartBurst, setHeartBurst] = useState(0);
  const greetTimer = useRef<number | null>(null);
  const fadeTimer = useRef<number | null>(null);
  const reduced = useMemo(() => shouldReduceMotion(), []);

  useEffect(() => {
    for (const url of ALL_URLS) {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, []);

  useEffect(() => {
    if (sceneKey === displayedKey) return;
    setPrevKey(displayedKey);
    setDisplayedKey(sceneKey);
    if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
    fadeTimer.current = window.setTimeout(() => {
      setPrevKey(null);
      fadeTimer.current = null;
    }, 280);
  }, [sceneKey, displayedKey]);

  useEffect(() => {
    return () => {
      if (greetTimer.current !== null) window.clearTimeout(greetTimer.current);
      if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
    };
  }, []);

  const triggerPet = () => {
    const msg = pt ? scene.greetPt : scene.greetEn;
    setGreeting(msg);
    setHeartBurst((n) => n + 1);
    onPet?.();
    if (greetTimer.current !== null) window.clearTimeout(greetTimer.current);
    greetTimer.current = window.setTimeout(() => {
      setGreeting(null);
      greetTimer.current = null;
    }, 2600);
  };

  const prevScene = prevKey ? SCENES[prevKey] : null;
  const activeScene = SCENES[displayedKey] ?? scene;
  const ariaLabel = caption
    ? `${pt ? activeScene.altPt : activeScene.altEn} — ${caption}`
    : pt
    ? activeScene.altPt
    : activeScene.altEn;

  return (
    <div
      className={`plush-stage is-${variant} is-state-${displayedKey} ${reduced ? "is-reduced" : ""} ${className}`}
      data-testid="mascot-stage"
      data-companion-state={displayedKey}
      data-greeting={greeting ?? undefined}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={triggerPet}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          triggerPet();
        }
      }}
    >
      <div className="plush-stage-frame">
        {prevScene && (
          <img
            src={prevScene.src}
            alt=""
            aria-hidden="true"
            className="plush-stage-img is-outgoing"
            draggable={false}
          />
        )}
        <img
          key={activeScene.key}
          src={activeScene.src}
          alt={pt ? activeScene.altPt : activeScene.altEn}
          className="plush-stage-img is-current"
          draggable={false}
        />
        <div className="plush-stage-glow" aria-hidden="true" />
        <div className="plush-stage-vignette" aria-hidden="true" />
      </div>

      {greeting && (
        <div className="plush-greeting-bubble" role="status" aria-live="polite">
          {greeting}
        </div>
      )}

      {heartBurst > 0 && !reduced && (
        <span key={heartBurst} className="plush-heart-burst" aria-hidden="true">
          <Heart size={16} fill="#EC6D98" color="#EC6D98" />
        </span>
      )}

      {displayedKey === "celebrating" && !reduced && (
        <div className="plush-confetti-layer" aria-hidden="true">
          <span className="plush-confetti c1" />
          <span className="plush-confetti c2" />
          <span className="plush-confetti c3" />
          <span className="plush-confetti c4" />
        </div>
      )}
    </div>
  );
};
