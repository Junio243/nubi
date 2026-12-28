import React, { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { NubiMascot } from "./NubiMascot";
import {
  mountSanctuary3D,
  type CompanionLookConfig,
  type RoomThemeId,
  type SanctuaryDomain,
  type SanctuaryHelper,
  type SanctuaryMood,
  type SanctuaryStage,
  type TimeOfDayMode,
} from "./sanctuary3d";

interface NubiStage3DProps {
  variant: "home" | "workspace" | "showcase" | "hero" | "dock" | "strip";
  mood: SanctuaryMood;
  domain?: SanctuaryDomain;
  accentColor?: string;
  dark?: boolean;
  helpers?: SanctuaryHelper[];
  roomTheme?: RoomThemeId;
  timeOfDay?: TimeOfDayMode;
  look?: Partial<CompanionLookConfig>;
  hideFooter?: boolean;
  statusCaption?: string;
  pt: boolean;
  onPet?: () => void;
  onExpand?: () => void;
}

function moodToSvgMood(mood: SanctuaryMood) {
  switch (mood) {
    case "listening":
      return "listening" as const;
    case "thinking":
      return "thinking" as const;
    case "working":
    case "researching":
    case "coding":
    case "collaborating":
      return "working" as const;
    case "approval":
      return "curious" as const;
    case "celebrating":
    case "done":
      return "excited" as const;
    case "alert":
    case "error":
      return "alert" as const;
    case "sleeping":
      return "sleepy" as const;
    default:
      return "happy" as const;
  }
}

export const NubiStage3D: React.FC<NubiStage3DProps> = ({
  variant,
  mood,
  domain = "general",
  accentColor = "#8B76F6",
  dark = false,
  helpers = [],
  roomTheme = "cloud-room",
  timeOfDay = "auto",
  look,
  hideFooter = false,
  statusCaption,
  pt,
  onPet,
  onExpand,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<SanctuaryStage | null>(null);
  const onPetRef = useRef(onPet);
  onPetRef.current = onPet;
  const [webglReady, setWebglReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [petCount, setPetCount] = useState(0);

  const handlePet = () => {
    setPetCount((n) => n + 1);
    stageRef.current?.triggerPet();
    onPetRef.current?.();
  };

  useEffect(() => {
    if (variant === "strip") return;
    const host = hostRef.current;
    if (!host) return;
    const mounted = mountSanctuary3D(host, {
      onPet: () => {
        setPetCount((n) => n + 1);
        onPetRef.current?.();
      },
    });
    if (!mounted) {
      setWebglReady(false);
      return;
    }
    stageRef.current = mounted;
    setWebglReady(true);
    return () => {
      mounted.dispose();
      stageRef.current = null;
      setWebglReady(false);
    };
  }, [variant]);

  useEffect(() => {
    if (!stageRef.current) return;
    stageRef.current.update({
      mood,
      domain,
      accentColor,
      dark,
      helpers,
      variant,
      roomTheme,
      timeOfDay,
      look,
    });
  }, [mood, domain, accentColor, dark, helpers, variant, roomTheme, timeOfDay, look]);

  useEffect(() => {
    stageRef.current?.setPaused(paused);
  }, [paused]);

  if (variant === "strip") {
    return (
      <div className="presence-strip" data-testid="nubi-presence-strip">
        <button
          type="button"
          className="presence-strip-pet"
          data-testid="nubi-strip-pet"
          onClick={handlePet}
          aria-label={pt ? "Fazer carinho no Nubi" : "Pet Nubi"}
        >
          <NubiMascot
            size={36}
            mood={moodToSvgMood(mood)}
            accentColor={accentColor}
            animated={!paused}
            label=""
          />
        </button>
        <div className="presence-strip-copy">
          <strong>Nubi</strong>
          <span role="status" aria-live="polite">
            {statusCaption || (pt ? "Pronto para ajudar" : "Ready to help")}
          </span>
        </div>
        {helpers.length > 0 && (mood === "thinking" || mood === "working") && (
          <div className="presence-strip-helpers">
            {helpers.slice(0, 2).map((h) => (
              <span key={h.id} className="helper-chip" style={{ ["--helper-accent" as string]: h.accentColor }}>
                {h.name}
              </span>
            ))}
          </div>
        )}
        {onExpand && (
          <button type="button" className="btn btn-sm btn-soft" onClick={onExpand}>
            {pt ? "Ver Nubi" : "Show Nubi"}
          </button>
        )}
      </div>
    );
  }

  const stageTestId =
    variant === "home" || variant === "hero"
      ? "nubi-stage-hero"
      : `nubi-stage-${variant}`;
  const isBusyHelpers =
    helpers.length > 0 &&
    (mood === "thinking" ||
      mood === "working" ||
      mood === "researching" ||
      mood === "coding" ||
      mood === "collaborating");

  return (
    <div
      className={`nubi-stage-3d is-${variant} ${dark ? "is-dark" : ""}`}
      data-testid={stageTestId}
      data-mood={mood}
      data-room={roomTheme}
    >
      <div className="nubi-stage-viewport">
        <div ref={hostRef} className="nubi-stage-canvas-host" />
        {!webglReady && (
          <button
            type="button"
            className="nubi-stage-fallback"
            onClick={handlePet}
            aria-label={pt ? "Fazer carinho no Nubi" : "Pet Nubi"}
          >
            <NubiMascot
              size={variant === "home" || variant === "hero" || variant === "showcase" ? 188 : 138}
              mood={moodToSvgMood(mood)}
              accentColor={accentColor}
              animated={!paused}
              label="Nubi"
            />
          </button>
        )}
        {petCount > 0 && (
          <span key={petCount} className="stage-pet-burst" aria-hidden="true">
            {petCount % 2 === 0 ? "✦ ♥ ✦" : "♥ ✦ ♥"}
          </span>
        )}
        <button
          type="button"
          className="stage-pause-btn"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? (pt ? "Retomar animação 3D" : "Resume 3D animation") : (pt ? "Pausar animação 3D" : "Pause 3D animation")}
          title={paused ? (pt ? "Retomar animação" : "Resume animation") : (pt ? "Pausar animação" : "Pause animation")}
        >
          {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
        </button>
      </div>

      {!hideFooter && (
        <div className="nubi-stage-footer">
          <button
            type="button"
            className="stage-pet-pill"
            data-testid="nubi-stage-pet"
            onClick={handlePet}
          >
            {pt ? "Fazer carinho" : "Pet Nubi"}
          </button>
          {statusCaption && (
            <span className="stage-status-caption" role="status" aria-live="polite">
              {statusCaption}
            </span>
          )}
        </div>
      )}

      {isBusyHelpers && !hideFooter && (
        <div className="stage-helpers-row" aria-live="polite">
          {helpers.slice(0, 2).map((h) => (
            <span
              key={h.id}
              className="helper-chip"
              style={{ ["--helper-accent" as string]: h.accentColor }}
            >
              <span className="helper-dot" aria-hidden="true" />
              <strong>{h.name}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
