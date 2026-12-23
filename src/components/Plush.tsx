import type { Species } from "./NubiMascot";

const shells: Record<Species, string> = {
  cloud:
    "M27 83C7 84 1 60 12 49Q11 33 28 32C32 12 65 12 71 32Q88 32 88 49C101 63 90 86 72 83Q50 96 27 83Z",
  star: "M38 24Q50 1 62 24L68 34L82 36Q105 39 88 56L78 65L80 78Q83 99 64 90L50 83L36 90Q17 99 20 78L22 65L12 56Q-5 39 18 36L32 34Z",
  ghost:
    "M15 56C15 7 85 7 85 56Q85 71 91 78C97 88 82 92 74 85Q65 97 53 88Q41 99 29 86Q5 96 10 79Q15 70 15 56",
  jelly:
    "M11 56C13 5 87 5 89 56C95 69 84 74 75 69Q69 79 58 72Q50 79 41 72Q30 79 25 69Q4 74 11 56",
  cat: "M16 52L17 23Q18 10 30 18L42 26Q50 24 58 26L70 18Q82 10 83 23L84 52Q92 81 50 80Q8 81 16 52",
  fox: "M19 50Q11 6 26 15L42 27H58L74 15Q89 6 81 50L90 62Q85 77 50 80Q15 77 10 62Z",
  pebble: "M22 28Q50 14 78 28Q90 40 88 58Q86 84 50 86Q14 84 12 58Q10 40 22 28",
  bear: "M15 55C15 14 85 14 85 55Q89 78 50 78Q11 78 15 55",
  bunny: "M18 52C19 14 81 14 82 52Q85 77 50 77Q15 77 18 52",
  sprout: "M13 57C13 14 87 14 87 57Q87 89 50 89Q13 89 13 57",
};

export function Plush({
  kind,
  color,
  id,
  moving,
}: {
  kind: Species;
  color: string;
  id: string;
  moving: boolean;
}) {
  const fur = `url(#fur-${id})`;
  const milk = `url(#milk-${id})`;
  const pod = `url(#pod-${id})`;
  const pet = ["cat", "fox", "bunny", "bear"].includes(kind);
  const fluffy = kind === "cloud";
  const pair = (part: React.ReactNode) => (
    <>
      {part}
      <g transform="translate(100) scale(-1 1)">{part}</g>
    </>
  );
  return (
    <>
      <defs>
        {["fur", "milk", "pod"].map((type, i) => (
          <radialGradient
            key={type}
            id={type + "-" + id}
            cx=".44"
            cy=".29"
            r=".79"
          >
            <stop stopColor="white" />
            <stop
              offset=".55"
              stopColor={i === 1 ? "#fff7f3" : color}
              stopOpacity={i === 0 ? ".38" : "1"}
            />
            <stop offset=".96" stopColor={i === 1 ? "#e9d9f4" : color} />
            <stop offset="1" stopColor={i === 1 ? "#d0b9dc" : "#735493"} />
          </radialGradient>
        ))}
        <radialGradient id={"leaf-" + id} cx=".4" cy=".3" r=".7">
          <stop stopColor="#e0f6ac" />
          <stop offset="1" stopColor="#78b765" />
        </radialGradient>
        <linearGradient id={"visor-" + id} x2="0" y2="1">
          <stop stopColor="#685982" />
          <stop offset=".45" stopColor="#29203f" />
          <stop offset="1" stopColor="#463458" />
        </linearGradient>
      </defs>
      {kind === "jelly" &&
        pair(
          <g stroke={fur} strokeWidth="9" strokeLinecap="round">
            <path d="M30 62Q30 86 14 83" />
            <path d="M43 68Q44 87 35 90" />
          </g>,
        )}
      {kind === "fox" && (
        <>
          <path d="M56 84Q83 82 94 59Q103 99 56 91" fill={fur} />
          <path d="M94 59Q99 74 93 80L88 76L83 78L81 72Z" fill={milk} />
        </>
      )}
      {kind === "cat" && (
        <path
          d="M64 86Q94 88 91 70"
          stroke={fur}
          strokeWidth="8"
          strokeLinecap="round"
        />
      )}
      {pet && <ellipse cx="50" cy="76" rx="26" ry="18" fill={milk} />}
      {kind === "bear" &&
        pair(
          <>
            <circle cx="26" cy="30" r="13" fill={fur} />
            <circle cx="26" cy="30" r="7" fill="#d0909f" />
          </>,
        )}
      {kind === "bunny" &&
        pair(
          <g transform="rotate(28 20 43)">
            <rect x="6" y="8" width="19" height="60" rx="10" fill={fur} />
            <rect x="10" y="14" width="10" height="44" rx="5" fill="#ffb6cb" />
          </g>,
        )}
      {kind === "sprout" && (
        <>
          <path d="M50 32Q50 13 32 12" stroke="#649b51" strokeWidth="4" />
          <path
            d="M49 25Q15 27 18 8Q44 3 49 25M50 26Q57 2 82 12Q75 29 50 26"
            fill={`url(#leaf-${id})`}
          />
          <ellipse cx="67" cy="14" rx="5" ry="3" fill="#fff" opacity=".64" />
        </>
      )}
      {(fluffy || kind === "pebble" || kind === "sprout") &&
        pair(
          <ellipse
            cx="34"
            cy="86"
            rx="9"
            ry="7"
            fill={kind === "pebble" ? "#9ad4ff" : pod}
          />,
        )}
      <path d={shells[kind]} fill="white" />
      <path
        d={shells[kind]}
        fill={fluffy ? milk : fur}
        stroke={color}
        strokeWidth=".8"
        strokeOpacity=".3"
      />
      {(kind === "fox" || kind === "cat") &&
        pair(<path d="M21 39L22 21Q24 18 35 30Z" fill="#ffb3b2" />)}
      {kind === "fox" && (
        <path
          d="M12 62Q24 54 39 60Q50 50 61 60Q76 54 88 62Q79 78 50 78Q21 78 12 62"
          fill={milk}
        />
      )}
      {kind === "cat" &&
        pair(
          <path
            d="M29 56L21 54M29 60L21 62"
            stroke="#764459"
            strokeWidth="1.6"
            strokeLinecap="round"
          />,
        )}
      {kind === "sprout" && (
        <rect x="21" y="37" width="58" height="32" rx="16" fill={milk} />
      )}
      {kind === "pebble" && (
        <>
          <rect x="24" y="34" width="52" height="28" rx="12" fill="#231E3D" />
          <circle cx="38" cy="48" r="5" fill="#91f5ff" />
          <circle cx="62" cy="48" r="5" fill="#91f5ff" />
          <circle cx="28" cy="62" r="5" fill="#ff91ae" opacity=".7" />
          <circle cx="72" cy="62" r="5" fill="#ff91ae" opacity=".7" />
        </>
      )}
      {kind === "star" && (
        <path
          d="M15 51C-22 75 122 75 85 51"
          stroke="#afa0f1"
          strokeWidth="4"
          strokeLinecap="round"
        />
      )}
      {fluffy && (
        <rect
          x="20"
          y="37"
          width="60"
          height="32"
          rx="16"
          fill={`url(#visor-${id})`}
          stroke="#cfbce9"
          strokeWidth="1.3"
        />
      )}
      <ellipse
        cx="38"
        cy="32"
        rx="6"
        ry="2.6"
        fill="white"
        opacity=".65"
        transform="rotate(-22 38 32)"
      />
      {kind !== "star" &&
        pair(
          <>
            <ellipse cx="15" cy="54" rx="5.6" ry="10" fill={pod} />
            <ellipse cx="13" cy="54" rx="2.5" ry="6" fill="#a1ffff" />
          </>,
        )}
      {pet &&
        pair(
          <>
            <circle cx="32" cy="85" r="10" fill={fur} />
            <path
              d="M28 82h.1m4-2h.1m4 2h.1"
              stroke="#ee9fba"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <ellipse cx="32" cy="87" rx="4" ry="3" fill="#efabc1" />
          </>,
        )}
      {kind !== "jelly" &&
        [false, true].map((right) => (
          <g
            key={String(right)}
            transform={right ? "translate(100) scale(-1 1)" : undefined}
          >
            <ellipse
              className={
                moving ? (right ? "nubi-arm-r" : "nubi-arm-l") : undefined
              }
              cx={pet ? 31 : 23}
              cy={pet ? 71 : 72}
              rx="8"
              ry="6.6"
              fill={fluffy ? pod : fur}
            />
          </g>
        ))}
    </>
  );
}
