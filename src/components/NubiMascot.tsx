import React from "react";

export type MascotMood =
  | "happy"
  | "thinking"
  | "working"
  | "curious"
  | "calm"
  | "alert";

export type AvatarVariant =
  | "nubi-core"
  | "aurora-coder"
  | "atlas-architect"
  | "lyra-researcher"
  | "pixel-designer"
  | "sentinel-auditor";

interface NubiMascotProps {
  size?: number;
  mood?: MascotMood;
  accentColor?: string;
  variant?: AvatarVariant;
  animated?: boolean;
  label?: string;
}

/**
 * Original Nubi robotic cloud mascot & personalized agent cloud-bot avatars.
 * Lightweight inline SVG with pastel gradients and fluid CSS micro-animations.
 */
export const NubiMascot: React.FC<NubiMascotProps> = ({
  size = 44,
  mood = "happy",
  accentColor = "#8B76F6",
  variant = "nubi-core",
  animated = true,
  label = "Nubi robotic cloud mascot",
}) => {
  const uid = React.useId().replace(/:/g, "");

  const renderEyes = () => {
    switch (mood) {
      case "thinking":
        return (
          <>
            <circle cx="42" cy="52" r="3.4" fill="#9EE6FF" />
            <path
              d="M55 52H63"
              stroke="#C5B8FF"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </>
        );
      case "working":
        return (
          <>
            <path
              d="M39 50L44 53L39 56"
              stroke="#9EE6FF"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M61 50L56 53L61 56"
              stroke="#A7F0DF"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        );
      case "alert":
        return (
          <>
            <circle cx="41" cy="53" r="4" fill="#FFD280" />
            <circle cx="59" cy="53" r="4" fill="#FFD280" />
          </>
        );
      case "curious":
        return (
          <>
            <circle cx="41" cy="53" r="4.2" fill="#9EE6FF" />
            <circle cx="42" cy="51.8" r="1.4" fill="#FFFFFF" />
            <circle cx="59" cy="53" r="3.1" fill="#C5B8FF" />
            <circle cx="60" cy="52" r="1.1" fill="#FFFFFF" />
          </>
        );
      default:
        return (
          <g className={animated ? "nubi-mascot-eye" : undefined}>
            <circle cx="41" cy="53" r="3.7" fill="#9EE6FF" />
            <circle cx="42.2" cy="51.7" r="1.3" fill="#FFFFFF" />
            <circle cx="59" cy="53" r="3.7" fill="#C5B8FF" />
            <circle cx="60.2" cy="51.7" r="1.3" fill="#FFFFFF" />
          </g>
        );
    }
  };

  const renderAccessory = () => {
    switch (variant) {
      case "aurora-coder":
        // Cute developer headset arc
        return (
          <path
            d="M24 50C24 33 36 23 50 23C64 23 76 33 76 50"
            stroke={accentColor}
            strokeWidth="3.2"
            strokeLinecap="round"
            fill="none"
          />
        );
      case "atlas-architect":
        // Twin antenna crown
        return (
          <>
            <path d="M40 28L36 18" stroke={accentColor} strokeWidth="2.8" strokeLinecap="round" />
            <circle cx="35" cy="16" r="3.2" fill={accentColor} />
            <path d="M60 28L64 18" stroke={accentColor} strokeWidth="2.8" strokeLinecap="round" />
            <circle cx="65" cy="16" r="3.2" fill="#7EC4FF" />
          </>
        );
      case "lyra-researcher":
        // Floating star halo
        return (
          <ellipse
            cx="50"
            cy="21"
            rx="16"
            ry="4"
            stroke={accentColor}
            strokeWidth="2.4"
            fill="none"
          />
        );
      case "pixel-designer":
        // Beret / pastel crest
        return (
          <path
            d="M36 28C40 20 58 19 65 27"
            stroke={accentColor}
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        );
      case "sentinel-auditor":
        // Shield badge on forehead
        return (
          <path
            d="M50 16L56 19V24C56 27.5 53.5 30 50 31C46.5 30 44 27.5 44 24V19L50 16Z"
            fill={accentColor}
          />
        );
      default:
        // Classic Nubi glowing cloud antenna
        return (
          <>
            <path
              d="M50 21V30"
              stroke={accentColor}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <circle
              className={animated ? "nubi-antenna-beacon" : undefined}
              cx="50"
              cy="18"
              r="4.5"
              fill={accentColor}
            />
          </>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      role="img"
      aria-label={label}
      className={animated ? "nubi-mascot-float" : undefined}
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={`bg-${uid}`} x1="8" y1="8" x2="92" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentColor} stopOpacity="0.24" />
          <stop offset="100%" stopColor="#8CC5FF" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id={`cloud-${uid}`} x1="20" y1="26" x2="80" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F3F0FF" />
        </linearGradient>
      </defs>

      <rect x="4" y="4" width="92" height="92" rx="26" fill={`url(#bg-${uid})`} />

      {renderAccessory()}

      {/* Side ear pods */}
      <rect x="14" y="50" width="6" height="13" rx="3" fill={accentColor} opacity="0.75" />
      <rect x="80" y="50" width="6" height="13" rx="3" fill="#7EC4FF" opacity="0.85" />

      {/* Fluffy cloud silhouette */}
      <path
        d="M30 72H70C78.284 72 85 65.284 85 57C85 49.49 79.48 43.27 72.27 42.17C69.72 32.89 61.22 26 51.1 26C40.66 26 31.94 33.31 29.76 43.1C29 42.95 28.22 42.87 27.42 42.87C19.46 42.87 13 49.4 13 57.44C13 65.48 21.72 72 30 72Z"
        fill={`url(#cloud-${uid})`}
        stroke={accentColor}
        strokeOpacity="0.38"
        strokeWidth="2.2"
      />

      {/* Robotic Visor */}
      <rect
        x="31"
        y="44"
        width="38"
        height="19"
        rx="9.5"
        fill="#231E3D"
        stroke={accentColor}
        strokeOpacity="0.55"
        strokeWidth="1.6"
      />

      {renderEyes()}

      {/* Mouth expression */}
      {mood === "thinking" || mood === "curious" ? (
        <circle cx="50" cy="58" r="1.7" fill="#A7F0DF" />
      ) : mood === "alert" ? (
        <path d="M46 58.5H54" stroke="#FFD280" strokeWidth="2" strokeLinecap="round" />
      ) : (
        <path
          d="M46.5 57.2C47.8 59.3 52.2 59.3 53.5 57.2"
          stroke="#A7F0DF"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}

      {/* Pastel Blush */}
      <ellipse cx="36" cy="57.5" rx="2.4" ry="1.3" fill="#FFB5D0" fillOpacity="0.7" />
      <ellipse cx="64" cy="57.5" rx="2.4" ry="1.3" fill="#FFB5D0" fillOpacity="0.7" />
    </svg>
  );
};
