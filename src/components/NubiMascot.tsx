import React from "react";

/** Expression of the face. */
export type MascotMood =
  | "happy"
  | "calm"
  | "sleepy"
  | "thinking"
  | "working"
  | "curious"
  | "listening"
  | "alert"
  | "excited";

/** What the body is doing: drives motion and the little effects around it. */
export type MascotActivity =
  | "idle"
  | "thinking"
  | "working"
  | "done"
  | "resting"
  | "curious"
  | "alert"
  | "listening"
  | "birth"
  | "collaborating";

/** Body shapes an avatar can have. The first six ids are the original Nubi looks and still work. */
export type AvatarVariant =
  | "nubi-core"
  | "aurora-coder"
  | "atlas-architect"
  | "lyra-researcher"
  | "pixel-designer"
  | "sentinel-auditor"
  | Species;

export type Species =
  | "cloud"
  | "star"
  | "ghost"
  | "cat"
  | "bunny"
  | "sprout"
  | "fox"
  | "bear"
  | "owl"
  | "jelly";

export type AccessoryKind =
  | "none"
  | "antenna"
  | "antenna-twin"
  | "headphones"
  | "halo"
  | "beret"
  | "shield"
  | "glasses"
  | "bow"
  | "scarf"
  | "flower"
  | "crown"
  | "wizard-hat"
  | "chef-hat"
  | "leaf"
  | "star-clip";

export type EyeStyle = "round" | "sparkle" | "sleepy" | "happy" | "wink" | "starry";

const SPECIES_IDS: readonly Species[] = [
  "cloud",
  "star",
  "ghost",
  "cat",
  "bunny",
  "sprout",
  "fox",
  "bear",
  "owl",
  "jelly",
];

/** What the original six avatar ids mean in the species + accessory model. */
const LEGACY_LOOK: Record<string, { species: Species; accessory: AccessoryKind }> = {
  "nubi-core": { species: "cloud", accessory: "antenna" },
  "aurora-coder": { species: "cloud", accessory: "headphones" },
  "atlas-architect": { species: "cloud", accessory: "antenna-twin" },
  "lyra-researcher": { species: "cloud", accessory: "halo" },
  "pixel-designer": { species: "cloud", accessory: "beret" },
  "sentinel-auditor": { species: "cloud", accessory: "shield" },
};

function isSpecies(variant: string): variant is Species {
  return (SPECIES_IDS as readonly string[]).includes(variant);
}

/** Species ids with their default accessory, for new agents created with the customizer. */
export const SPECIES_DEFAULT_ACCESSORY: Record<Species, AccessoryKind> = {
  cloud: "antenna",
  star: "none",
  ghost: "none",
  cat: "none",
  bunny: "none",
  sprout: "none",
  fox: "scarf",
  bear: "none",
  owl: "glasses",
  jelly: "star-clip",
};

/** Resolves what an agent's stored avatar fields actually look like. */
export function describeAvatar(variant: string, accessory?: string | null, eyes?: string | null) {
  const species = isSpecies(variant) ? variant : LEGACY_LOOK[variant]?.species ?? "cloud";
  const chosen = (accessory || "").trim() as AccessoryKind;
  const accessoryResolved =
    chosen && chosen !== "none"
      ? chosen
      : isSpecies(variant)
        ? SPECIES_DEFAULT_ACCESSORY[species]
        : LEGACY_LOOK[variant]?.accessory ?? "antenna";
  const eyeStyle = (["round", "sparkle", "sleepy", "happy", "wink", "starry"] as const).includes(
    eyes as EyeStyle
  )
    ? (eyes as EyeStyle)
    : "round";
  return { species, accessory: accessoryResolved, eyes: eyeStyle };
}

/** A label in both Nubi languages. */
export interface BiLabel {
  pt: string;
  en: string;
}

/** Catalogs for the avatar customizer. */
export const SPECIES_OPTIONS: ReadonlyArray<{ id: Species; label: BiLabel }> = [
  { id: "cloud", label: { pt: "Nuvem", en: "Cloud" } },
  { id: "star", label: { pt: "Estrela", en: "Star" } },
  { id: "ghost", label: { pt: "Fantasminha", en: "Ghost" } },
  { id: "cat", label: { pt: "Gatinho", en: "Cat" } },
  { id: "bunny", label: { pt: "Coelhinho", en: "Bunny" } },
  { id: "sprout", label: { pt: "Broto", en: "Sprout" } },
  { id: "fox", label: { pt: "Raposinha", en: "Fox" } },
  { id: "bear", label: { pt: "Ursinho", en: "Bear" } },
  { id: "owl", label: { pt: "Corujinha", en: "Owl" } },
  { id: "jelly", label: { pt: "Água-viva", en: "Jelly" } },
];

export const ACCESSORY_OPTIONS: ReadonlyArray<{ id: AccessoryKind; label: BiLabel }> = [
  { id: "none", label: { pt: "Nenhum", en: "None" } },
  { id: "antenna", label: { pt: "Antena", en: "Antenna" } },
  { id: "headphones", label: { pt: "Fones", en: "Headphones" } },
  { id: "glasses", label: { pt: "Óculos", en: "Glasses" } },
  { id: "bow", label: { pt: "Laço", en: "Bow" } },
  { id: "scarf", label: { pt: "Cachecol", en: "Scarf" } },
  { id: "flower", label: { pt: "Flor", en: "Flower" } },
  { id: "halo", label: { pt: "Auréola", en: "Halo" } },
  { id: "beret", label: { pt: "Boina", en: "Beret" } },
  { id: "crown", label: { pt: "Coroa", en: "Crown" } },
  { id: "shield", label: { pt: "Escudo", en: "Shield" } },
  { id: "wizard-hat", label: { pt: "Chapéu mágico", en: "Wizard hat" } },
  { id: "chef-hat", label: { pt: "Chapéu chef", en: "Chef hat" } },
  { id: "leaf", label: { pt: "Folhinha", en: "Leaf" } },
  { id: "star-clip", label: { pt: "Presilha estrela", en: "Star clip" } },
];

export const EYE_OPTIONS: ReadonlyArray<{ id: EyeStyle; label: BiLabel }> = [
  { id: "round", label: { pt: "Redondos", en: "Round" } },
  { id: "sparkle", label: { pt: "Brilhantes", en: "Sparkly" } },
  { id: "sleepy", label: { pt: "Sonestos", en: "Sleepy" } },
  { id: "happy", label: { pt: "Felizes", en: "Happy" } },
  { id: "wink", label: { pt: "Piscadinha", en: "Wink" } },
  { id: "starry", label: { pt: "Estrelados", en: "Starry" } },
];

export interface CharacterPreset {
  id: string;
  name: string;
  tagline: BiLabel;
  species: Species;
  accessory: AccessoryKind;
  eyes: EyeStyle;
  accentColor: string;
}

/** Curated one-click personalities for zero-code agent customization. */
export const CHARACTER_PRESETS: ReadonlyArray<CharacterPreset> = [
  {
    id: "nubi-cloud",
    name: "Nubi",
    tagline: { pt: "Calmo e acolhedor", en: "Warm & calm" },
    species: "cloud",
    accessory: "antenna",
    eyes: "round",
    accentColor: "#8B76F6",
  },
  {
    id: "pip-fox",
    name: "Pip",
    tagline: { pt: "Ágil e criativo", en: "Clever & playful" },
    species: "fox",
    accessory: "scarf",
    eyes: "wink",
    accentColor: "#F59376",
  },
  {
    id: "sábio-owl",
    name: "Sábio",
    tagline: { pt: "Analítico e atento", en: "Wise & sharp" },
    species: "owl",
    accessory: "glasses",
    eyes: "sparkle",
    accentColor: "#66B2FF",
  },
  {
    id: "momo-bear",
    name: "Momo",
    tagline: { pt: "Gentil e confiável", en: "Cozy & reliable" },
    species: "bear",
    accessory: "chef-hat",
    eyes: "happy",
    accentColor: "#E5A33B",
  },
  {
    id: "lumi-jelly",
    name: "Lumi",
    tagline: { pt: "Fluida e mágica", en: "Dreamy & bright" },
    species: "jelly",
    accessory: "star-clip",
    eyes: "starry",
    accentColor: "#5FD0D4",
  },
  {
    id: "brisa-bunny",
    name: "Brisa",
    tagline: { pt: "Doce e organizada", en: "Sweet & organized" },
    species: "bunny",
    accessory: "flower",
    eyes: "sparkle",
    accentColor: "#EC6D98",
  },
];

/** Pastel accents an agent can wear (the color itself is what gets stored on the agent). */
export const ACCENT_PALETTE: ReadonlyArray<{ color: string; label: BiLabel }> = [
  { color: "#8B76F6", label: { pt: "Lavanda", en: "Lavender" } },
  { color: "#66B2FF", label: { pt: "Céu", en: "Sky" } },
  { color: "#4BC29F", label: { pt: "Menta", en: "Mint" } },
  { color: "#F59376", label: { pt: "Pêssego", en: "Peach" } },
  { color: "#EC6D98", label: { pt: "Rosa", en: "Rose" } },
  { color: "#E5A33B", label: { pt: "Mel", en: "Honey" } },
  { color: "#B089F5", label: { pt: "Lilás", en: "Lilac" } },
  { color: "#5FD0D4", label: { pt: "Aqua", en: "Aqua" } },
  { color: "#F7B2D9", label: { pt: "Algodão-doce", en: "Cotton candy" } },
  { color: "#8FD17A", label: { pt: "Capim", en: "Grass" } },
];

const VISOR = "#231E3D";
const EYE_LEFT = "#9EE6FF";
const EYE_RIGHT = "#C5B8FF";
const MOUTH = "#A7F0DF";
const GOLD = "#F7C96B";

/** A four-point sparkle centred on the origin, about 3.2 units wide. */
const SPARK_4 = "M0 -1.7L0.5 -0.5L1.7 0L0.5 0.5L0 1.7L-0.5 0.5L-1.7 0L-0.5 -0.5Z";

/** A rounded five-point star as a closed path. */
function softStarPath(cx: number, cy: number, outer: number, inner: number, round: number): string {
  const point = (radius: number, angleDeg: number): [number, number] => {
    const angle = ((angleDeg - 90) * Math.PI) / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  };
  const tips: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) tips.push(point(i % 2 === 0 ? outer : inner, i * 36));
  const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  const parts: string[] = [];
  for (let i = 0; i < tips.length; i++) {
    const prev = tips[(i + tips.length - 1) % tips.length];
    const cur = tips[i];
    const next = tips[(i + 1) % tips.length];
    const entry = lerp(prev, cur, 1 - round);
    const exit = lerp(cur, next, round);
    parts.push(`${i === 0 ? "M" : "L"}${entry[0].toFixed(2)} ${entry[1].toFixed(2)}`);
    parts.push(`Q${cur[0].toFixed(2)} ${cur[1].toFixed(2)} ${exit[0].toFixed(2)} ${exit[1].toFixed(2)}`);
  }
  return parts.join(" ") + "Z";
}

const STAR_BODY = softStarPath(50, 54, 31, 20, 0.3);
const GHOST_BODY =
  "M24 58C24 39 35 24 50 24C65 24 76 39 76 58V73C72 68 68 77 62.5 71.5C58.5 67.5 54 77 50 72.5C46 77 41.5 67.5 37.5 71.5C32 77 28 68 24 73Z";
const CLOUD_BODY =
  "M30 72H70C78.284 72 85 65.284 85 57C85 49.49 79.48 43.27 72.27 42.17C69.72 32.89 61.22 26 51.1 26C40.66 26 31.94 33.31 29.76 43.1C29 42.95 28.22 42.87 27.42 42.87C19.46 42.87 13 49.4 13 57.44C13 65.48 21.72 72 30 72Z";
const BEAR_BODY =
  "M24 56C24 38 35 28 50 28C65 28 76 38 76 56C76 68 66 74 50 74C34 74 24 68 24 56Z";
const OWL_BODY =
  "M25 56C25 36 36 26 50 26C64 26 75 36 75 56C75 68 65 75 50 75C35 75 25 68 25 56Z";
const JELLY_BODY =
  "M22 57C22 36 34 25 50 25C66 25 78 36 78 57C78 64 72 67 66 65C61 63 56 67 50 65C44 67 39 63 34 65C28 67 22 64 22 57Z";
const FOX_BODY =
  "M22 55C23 39 35 28 50 28C65 28 77 39 78 55C78 66 68 73 50 73C32 73 22 66 22 55Z";

interface NubiMascotProps {
  size?: number;
  /** Face expression. Defaults to a happy face. */
  mood?: MascotMood;
  /** Body activity (motion + effects). Derived from `mood` when omitted. */
  activity?: MascotActivity;
  accentColor?: string;
  variant?: AvatarVariant;
  /** Extra accessory, overriding the one implied by `variant` unless `"none"` is meant literally. */
  accessory?: AccessoryKind;
  eyes?: EyeStyle;
  /** `false` renders a completely still avatar, for long lists and chat history. */
  animated?: boolean;
  label?: string;
  className?: string;
}

interface Look {
  mood: MascotMood;
  activity: MascotActivity;
}

/** Picks the expression and motion that belong together when only one of them is given. */
function resolveLook(mood: MascotMood, activity: MascotActivity | undefined): Look {
  if (activity) {
    if (activity === "resting" && mood === "happy") return { mood: "sleepy", activity };
    if ((activity === "done" || activity === "birth") && mood === "happy") return { mood: "excited", activity };
    if (activity === "collaborating" && mood === "happy") return { mood: "happy", activity };
    return { mood, activity };
  }
  const fromMood: Record<MascotMood, MascotActivity> = {
    happy: "idle",
    calm: "idle",
    sleepy: "resting",
    thinking: "thinking",
    working: "working",
    curious: "curious",
    listening: "listening",
    alert: "alert",
    excited: "done",
  };
  return { mood, activity: fromMood[mood] };
}

/** Motion classes for the body group of one activity; empty when animations are off. */
function bodyMotion(activity: MascotActivity, animated: boolean): { outer: string; inner: string } {
  if (!animated) return { outer: "", inner: "" };
  switch (activity) {
    case "resting":
      return { outer: "", inner: "nubi-rest" };
    case "done":
      return { outer: "nubi-float", inner: "nubi-hop" };
    case "birth":
      return { outer: "nubi-float", inner: "nubi-birth" };
    case "collaborating":
      return { outer: "nubi-float", inner: "nubi-collab" };
    case "thinking":
      return { outer: "nubi-float", inner: "nubi-think-bob" };
    case "working":
      return { outer: "nubi-float", inner: "nubi-focus" };
    case "curious":
      return { outer: "nubi-float", inner: "nubi-tilt" };
    case "alert":
      return { outer: "nubi-float", inner: "nubi-worry" };
    case "listening":
      return { outer: "nubi-float", inner: "nubi-listen" };
    default:
      return { outer: "nubi-float", inner: "nubi-breathe" };
  }
}

/**
 * Original Nubi robotic cloud mascot, and the same body used as a personalised avatar for
 * every agent. A lightweight inline SVG: pastel gradients, a face whose shapes carry the
 * expression, and CSS motion layered on top (see `mascot.css`).
 */
export const NubiMascot: React.FC<NubiMascotProps> = ({
  size = 44,
  mood = "happy",
  activity,
  accentColor = "#8B76F6",
  variant = "nubi-core",
  accessory,
  eyes = "round",
  animated = true,
  label = "Nubi robotic cloud mascot",
  className,
}) => {
  const uid = React.useId().replace(/:/g, "");
  const { species, accessory: worn } = describeAvatar(variant, accessory, eyes);
  const look = resolveLook(mood, activity);
  const motion = bodyMotion(look.activity, animated);
  const anim = animated && look.mood !== "sleepy" && look.mood !== "excited";

  const openEye = (x: number, y: number, r: number, color: string, shift: [number, number] = [0, 0]) => (
    <g className={animated ? "nubi-eye-look" : undefined}>
      {eyes === "starry" ? (
        <path
          d={SPARK_4}
          transform={`translate(${x + shift[0]} ${y + shift[1]}) scale(${(r * 0.72).toFixed(2)})`}
          fill={color}
        />
      ) : (
        <>
          <circle cx={x + shift[0]} cy={y + shift[1]} r={r} fill={color} />
          {eyes === "sleepy" && (
            <rect x={x - r - 0.6} y={y - r - 0.8} width={2 * r + 1.2} height={r} fill={VISOR} />
          )}
          <circle cx={x + shift[0] + r * 0.32} cy={y + shift[1] - r * 0.34} r={r * 0.34} fill="#FFFFFF" />
          {eyes === "sparkle" && (
            <path
              d={SPARK_4}
              transform={`translate(${x + shift[0] - r * 0.42} ${y + shift[1] + r * 0.44}) scale(0.5)`}
              fill="#FFFFFF"
            />
          )}
        </>
      )}
    </g>
  );
  const closedHappy = (x: number, y: number, color: string) => (
    <path
      d={`M${x - 3.5} ${y + 0.6}C${x - 2.4} ${y - 1.8} ${x + 2.4} ${y - 1.8} ${x + 3.5} ${y + 0.6}`}
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="round"
      fill="none"
    />
  );
  const closedSleepy = (x: number, y: number, color: string) => (
    <path
      d={`M${x - 3.5} ${y - 1.2}C${x - 2.4} ${y + 1.4} ${x + 2.4} ${y + 1.4} ${x + 3.5} ${y - 1.2}`}
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="round"
      fill="none"
    />
  );

  const renderEyes = (): React.ReactNode => {
    switch (look.mood) {
      case "thinking":
        return (
          <>
            {openEye(41, 53, 3.1, EYE_LEFT, [0.9, -1.1])}
            {openEye(59, 53, 3.1, EYE_RIGHT, [0.9, -1.1])}
            <path d="M55.6 47C57 45.4 60.8 45.4 62.4 47" stroke={EYE_RIGHT} strokeWidth="1.6" strokeLinecap="round" fill="none" />
          </>
        );
      case "working":
        return (
          <>
            <path d="M39 50L44 53L39 56" stroke={EYE_LEFT} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M61 50L56 53L61 56" stroke={EYE_RIGHT} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M37 47L44.4 48.2" stroke={EYE_LEFT} strokeWidth="1.6" strokeLinecap="round" />
            <path d="M63 47L55.6 48.2" stroke={EYE_RIGHT} strokeWidth="1.6" strokeLinecap="round" />
          </>
        );
      case "alert":
        return (
          <>
            <circle cx="41" cy="53" r="4.2" fill="#FFD280" />
            <circle cx="59" cy="53" r="4.2" fill="#FFD280" />
            <circle cx="41.6" cy="53.6" r="1.6" fill={VISOR} />
            <circle cx="58.4" cy="53.6" r="1.6" fill={VISOR} />
            <path d="M36.6 47.4L44 48.8" stroke="#FFD280" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M63.4 47.4L56 48.8" stroke="#FFD280" strokeWidth="1.7" strokeLinecap="round" />
          </>
        );
      case "curious":
        return (
          <>
            {openEye(41, 53, 4.3, EYE_LEFT)}
            {openEye(59, 53, 3.1, EYE_RIGHT)}
            <path d="M35.4 46.6C36.8 45.2 40.4 45.2 41.8 46.6" stroke={EYE_LEFT} strokeWidth="1.6" strokeLinecap="round" fill="none" />
          </>
        );
      case "listening":
        return (
          <>
            {openEye(41, 53, 4.5, EYE_LEFT, [-0.8, 1])}
            {openEye(59, 53, 4.5, EYE_RIGHT, [-0.8, 1])}
          </>
        );
      case "sleepy":
        return (
          <>
            {closedSleepy(41, 53, EYE_LEFT)}
            {closedSleepy(59, 53, EYE_RIGHT)}
          </>
        );
      case "excited":
        return (
          <>
            {closedHappy(41, 53, EYE_LEFT)}
            {closedHappy(59, 53, EYE_RIGHT)}
          </>
        );
      default:
        return eyes === "happy" ? (
          <>
            {closedHappy(41, 53, EYE_LEFT)}
            {closedHappy(59, 53, EYE_RIGHT)}
          </>
        ) : eyes === "wink" ? (
          <>
            {openEye(41, 53, 3.7, EYE_LEFT)}
            {closedHappy(59, 53, EYE_RIGHT)}
          </>
        ) : (
          <>
            {openEye(41, 53, 3.7, EYE_LEFT)}
            {openEye(59, 53, 3.7, EYE_RIGHT)}
          </>
        );
    }
  };

  const renderMouth = (): React.ReactNode => {
    switch (look.mood) {
      case "thinking":
        return <ellipse cx="50.8" cy="58.6" rx="1.6" ry="1.4" fill={MOUTH} />;
      case "alert":
        return <path d="M46.5 59C47.6 57.6 48.8 60.4 50 59C51.2 57.6 52.4 60.4 53.5 59" stroke="#FFD280" strokeWidth="2" strokeLinecap="round" fill="none" />;
      case "curious":
        return <ellipse cx="50.8" cy="58.4" rx="1.9" ry="1.5" fill={MOUTH} />;
      case "listening":
        return <circle cx="50" cy="59" r="1.9" fill={MOUTH} />;
      case "sleepy":
        return <circle cx="50" cy="59" r="1.5" fill={MOUTH} />;
      case "excited":
        return <path d="M46.4 57C47.4 61.2 52.6 61.2 53.6 57Z" fill={MOUTH} />;
      case "calm":
        return <path d="M47.6 58C48.6 59.2 51.4 59.2 52.4 58" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
      case "working":
        return <path d="M47.4 58.6C48.4 59.4 51.6 59.4 52.6 58.6" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
      default:
        return <path d="M46.5 57.2C47.8 59.3 52.2 59.3 53.5 57.2" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
    }
  };

  const renderBodyExtras = (): React.ReactNode => {
    // Ears, whiskers and leaves sit behind or beside the visor.
    switch (species) {
      case "cat":
        return (
          <>
            <path d="M27.5 37L23.5 20.5C23.2 18.8 24.9 17.6 26.3 18.6L40 28.5Z" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" strokeLinejoin="round" />
            <path d="M72.5 37L76.5 20.5C76.8 18.8 75.1 17.6 73.7 18.6L60 28.5Z" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" strokeLinejoin="round" />
            <path d="M28 25.5L30.5 31.5" stroke="#FFB5D0" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M72 25.5L69.5 31.5" stroke="#FFB5D0" strokeWidth="2.2" strokeLinecap="round" />
            <g stroke={accentColor} strokeOpacity="0.55" strokeWidth="1.3" strokeLinecap="round">
              <path d="M20 56L26.5 55.4" />
              <path d="M20.5 60.5L27 59.4" />
              <path d="M80 56L73.5 55.4" />
              <path d="M79.5 60.5L73 59.4" />
            </g>
          </>
        );
      case "bunny":
        return (
          <>
            <ellipse cx="38" cy="17.5" rx="6.2" ry="15.5" transform="rotate(-12 38 17.5)" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" />
            <ellipse cx="38.6" cy="19.5" rx="2.6" ry="9.5" transform="rotate(-12 38.6 19.5)" fill="#FFB5D0" opacity="0.75" />
            <ellipse cx="62" cy="17.5" rx="6.2" ry="15.5" transform="rotate(12 62 17.5)" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" />
            <ellipse cx="61.4" cy="19.5" rx="2.6" ry="9.5" transform="rotate(12 61.4 19.5)" fill="#FFB5D0" opacity="0.75" />
          </>
        );
      case "sprout":
        return (
          <>
            <path d="M50 27V18" stroke="#7FBF6A" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M50 20C47 12 38.5 11.5 36 17C40 20.5 46 21 50 20Z" fill="#A5E08F" stroke="#7FBF6A" strokeWidth="1.4" strokeLinejoin="round" />
            <path d="M50 17C53.5 10.5 61 11 63 16C59.5 19 54 18.5 50 17Z" fill="#C4EFB0" stroke="#7FBF6A" strokeWidth="1.4" strokeLinejoin="round" />
          </>
        );
      case "fox":
        return (
          <>
            <path d="M26 39L20 18.5C19.6 16.8 21.4 15.6 22.9 16.6L39.5 28.5Z" fill={accentColor} stroke={accentColor} strokeOpacity="0.4" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M74 39L80 18.5C80.4 16.8 78.6 15.6 77.1 16.6L60.5 28.5Z" fill={accentColor} stroke={accentColor} strokeOpacity="0.4" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M27.5 33L24 21.5L34 28.5Z" fill="#FFF3EE" opacity="0.92" />
            <path d="M72.5 33L76 21.5L66 28.5Z" fill="#FFF3EE" opacity="0.92" />
            <path d="M22 57L15 55L20 62L16.5 66L25 65Z" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.35" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M78 57L85 55L80 62L83.5 66L75 65Z" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.35" strokeWidth="1.6" strokeLinejoin="round" />
          </>
        );
      case "bear":
        return (
          <>
            <circle cx="30" cy="30" r="10.5" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" />
            <circle cx="30" cy="30" r="5.2" fill="#FFD1DC" opacity="0.8" />
            <circle cx="70" cy="30" r="10.5" fill={`url(#cloud-${uid})`} stroke={accentColor} strokeOpacity="0.38" strokeWidth="2" />
            <circle cx="70" cy="30" r="5.2" fill="#FFD1DC" opacity="0.8" />
          </>
        );
      case "owl":
        return (
          <>
            <path d="M31 32L26 20L39 27.5Z" fill={accentColor} opacity="0.72" />
            <path d="M69 32L74 20L61 27.5Z" fill={accentColor} opacity="0.72" />
            <path d="M25 50C17.5 52 16 62 24 68C25.5 64 26.5 57 25 50Z" fill={accentColor} opacity="0.5" />
            <path d="M75 50C82.5 52 84 62 76 68C74.5 64 73.5 57 75 50Z" fill={accentColor} opacity="0.5" />
          </>
        );
      case "jelly":
        return (
          <g stroke={accentColor} strokeOpacity="0.55" strokeWidth="2.8" strokeLinecap="round" fill="none">
            <path d="M32 65C30 72 34 76 31 82" />
            <path d="M43 66C45 73 41 78 44 84" />
            <path d="M57 66C55 73 59 78 56 84" />
            <path d="M68 65C70 72 66 76 69 82" />
          </g>
        );
      default:
        return null;
    }
  };

  const renderAccessory = (): React.ReactNode => {
    switch (worn) {
      case "antenna":
        return (
          <>
            <path d="M50 21V29" stroke={accentColor} strokeWidth="3.2" strokeLinecap="round" />
            <circle className={animated ? "nubi-antenna-orb" : undefined} cx="50" cy="17.5" r="4.4" fill={accentColor} />
            <circle cx="48.6" cy="16.2" r="1.3" fill="#FFFFFF" opacity="0.7" />
          </>
        );
      case "antenna-twin":
        return (
          <>
            <path d="M40 28L36 18" stroke={accentColor} strokeWidth="2.8" strokeLinecap="round" />
            <circle className={animated ? "nubi-antenna-orb" : undefined} cx="35" cy="16" r="3.2" fill={accentColor} />
            <path d="M60 28L64 18" stroke={accentColor} strokeWidth="2.8" strokeLinecap="round" />
            <circle cx="65" cy="16" r="3.2" fill="#7EC4FF" />
          </>
        );
      case "headphones":
        return (
          <>
            <path d="M24 50C24 33 36 23 50 23C64 23 76 33 76 50" stroke={accentColor} strokeWidth="3.2" strokeLinecap="round" fill="none" />
            <rect x="17" y="45" width="7.5" height="13" rx="3.4" fill={accentColor} />
            <rect x="75.5" y="45" width="7.5" height="13" rx="3.4" fill={accentColor} />
          </>
        );
      case "halo":
        return (
          <>
            <ellipse cx="50" cy="15.5" rx="15" ry="3.8" stroke={GOLD} strokeWidth="2.6" fill="none" />
            <ellipse cx="50" cy="15.5" rx="15" ry="3.8" stroke="#FFFFFF" strokeWidth="0.9" fill="none" opacity="0.7" />
          </>
        );
      case "beret":
        return (
          <>
            <path d="M33 29C34.5 18 64 16 67.5 27C59 23.5 42 23.5 33 29Z" fill={accentColor} />
            <circle cx="50" cy="17.5" r="1.8" fill={accentColor} />
          </>
        );
      case "shield":
        return (
          <>
            <path d="M50 13L57 16.2V23C57 27 53.8 30 50 31.2C46.2 30 43 27 43 23V16.2Z" fill={accentColor} />
            <path d="M46.8 22.4L49.2 24.8L53.4 19.8" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case "glasses":
        return (
          <g stroke={accentColor} strokeWidth="1.8" fill="none" strokeLinecap="round">
            <circle cx="41" cy="53" r="6.6" fill="#FFFFFF" fillOpacity="0.1" />
            <circle cx="59" cy="53" r="6.6" fill="#FFFFFF" fillOpacity="0.1" />
            <path d="M47.6 52.4C48.8 51.2 51.2 51.2 52.4 52.4" />
            <path d="M34.4 52.2L20.5 50.5" />
            <path d="M65.6 52.2L79.5 50.5" />
          </g>
        );
      case "bow":
        return (
          <g fill="#F58BB4">
            <path d="M71.5 25.5L61.5 19V32Z" />
            <path d="M71.5 25.5L81.5 19V32Z" />
            <circle cx="71.5" cy="25.5" r="3" />
          </g>
        );
      case "scarf":
        return (
          <>
            <path d="M27 66.5C36 71.5 64 71.5 73 66.5V72.5C64 78 36 78 27 72.5Z" fill={accentColor} />
            <path d="M61 72.5L65.5 84L58.5 81Z" fill={accentColor} opacity="0.85" />
            <path d="M30 70.5C38 73.5 62 73.5 70 70.5" stroke="#FFFFFF" strokeWidth="1.2" opacity="0.55" fill="none" />
          </>
        );
      case "flower":
        return (
          <g transform="translate(31 25)">
            {[0, 72, 144, 216, 288].map((deg) => (
              <circle key={deg} cx="0" cy="-4.2" r="2.8" transform={`rotate(${deg})`} fill="#FFFFFF" stroke="#F7A8C8" strokeWidth="1" />
            ))}
            <circle r="2.3" fill={GOLD} />
          </g>
        );
      case "crown":
        return (
          <>
            <path d="M35 28L37.5 16.5L44 22.5L50 13.5L56 22.5L62.5 16.5L65 28Z" fill={GOLD} />
            <circle cx="37.5" cy="16.5" r="1.6" fill="#F58BB4" />
            <circle cx="50" cy="13.5" r="1.6" fill="#8B76F6" />
            <circle cx="62.5" cy="16.5" r="1.6" fill="#7EC4FF" />
          </>
        );
      case "wizard-hat":
        return (
          <>
            <ellipse cx="50" cy="27.5" rx="18" ry="4" fill={accentColor} />
            <path d="M35 27L48 9C49 7.6 51.2 7.8 52 9.4L65 27Z" fill={accentColor} />
            <path d="M37 24.5C45 21.5 55 21.5 63 24.5" stroke={GOLD} strokeWidth="2.2" fill="none" />
            <path d={SPARK_4} transform="translate(50 17) scale(1.6)" fill={GOLD} />
          </>
        );
      case "chef-hat":
        return (
          <>
            <circle cx="40" cy="19" r="7" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.32" strokeWidth="1.5" />
            <circle cx="50" cy="16" r="8" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.32" strokeWidth="1.5" />
            <circle cx="60" cy="19" r="7" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.32" strokeWidth="1.5" />
            <rect x="35" y="21" width="30" height="8" rx="3" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.35" strokeWidth="1.5" />
          </>
        );
      case "leaf":
        return (
          <>
            <path d="M50 28C51 22 57 17 65 18C64 25 57 29 50 28Z" fill="#8FD17A" stroke="#5D9E49" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M51 27C55 23 59 21 63 19.5" stroke="#5D9E49" strokeWidth="1" strokeLinecap="round" fill="none" />
          </>
        );
      case "star-clip":
        return (
          <g transform="translate(69 27)">
            <path d={SPARK_4} transform="scale(3.6) rotate(12)" fill={GOLD} stroke="#FFFFFF" strokeWidth="0.28" />
          </g>
        );
      default:
        return null;
    }
  };

  const renderEffects = (): React.ReactNode => {
    if (!animated) return null;
    switch (look.activity) {
      case "thinking":
        return (
          <g className="nubi-think">
            <circle cx="69" cy="31" r="1.8" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.5" />
            <circle cx="73.5" cy="25.5" r="2.6" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.5" />
            <ellipse cx="82" cy="15.5" rx="11" ry="7.5" fill="#FFFFFF" stroke={accentColor} strokeOpacity="0.5" />
            {[77.5, 82, 86.5].map((x) => (
              <circle key={x} className="nubi-think-dot" cx={x} cy="15.5" r="1.6" fill={accentColor} />
            ))}
          </g>
        );
      case "working":
        return (
          <g fill={GOLD}>
            <path className="nubi-spark" d={SPARK_4} transform="translate(77 21) scale(1.1)" />
            <path className="nubi-spark" d={SPARK_4} transform="translate(86.5 31) scale(0.75)" />
            <path className="nubi-spark" d={SPARK_4} transform="translate(70.5 12.5) scale(0.6)" />
          </g>
        );
      case "done": {
        const bursts: Array<[number, number, number, number, string]> = [
          [30, 20, -13, -9, GOLD],
          [50, 12, 0, -15, "#F58BB4"],
          [70, 20, 13, -9, "#7EC4FF"],
          [22, 40, -14, -3, "#A7F0DF"],
          [78, 40, 14, -3, "#C5B8FF"],
          [50, 30, 0, -9, "#FFB5D0"],
        ];
        return (
          <g>
            {bursts.map(([x, y, dx, dy, color], index) => (
              <path
                key={index}
                className="nubi-burst"
                d={SPARK_4}
                transform={`translate(${x} ${y})`}
                fill={color}
                style={{ "--burst-x": `${dx}px`, "--burst-y": `${dy}px` } as React.CSSProperties}
              />
            ))}
          </g>
        );
      }
      case "resting":
        return (
          <g stroke="#B9A8FF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path className="nubi-zzz" d="M72 24H76.5L72 28.5H76.5" />
            <path className="nubi-zzz" d="M79 14H84.5L79 19.5H84.5" />
            <path className="nubi-zzz" d="M87 6H93.5L87 12.5H93.5" />
          </g>
        );
      case "alert":
        return <path className="nubi-rain" d="M50 76C50 76 46.4 81.2 46.4 83.2A3.6 3.6 0 0 0 53.6 83.2C53.6 81.2 50 76 50 76Z" fill="#9EE6FF" />;
      case "curious":
        return <path className="nubi-spark" d={SPARK_4} transform="translate(81 19) scale(0.9)" fill={GOLD} />;
      case "birth":
        return (
          <g>
            <circle
              className="nubi-birth-ring"
              cx="50"
              cy="52"
              r="34"
              stroke={accentColor}
              strokeWidth="2.4"
              strokeDasharray="6 5"
              fill="none"
            />
            <path className="nubi-burst" d={SPARK_4} transform="translate(24 26) scale(1.2)" fill={GOLD} style={{ "--burst-x": "-12px", "--burst-y": "-10px" } as React.CSSProperties} />
            <path className="nubi-burst" d={SPARK_4} transform="translate(76 26) scale(1.1)" fill="#F58BB4" style={{ "--burst-x": "12px", "--burst-y": "-10px" } as React.CSSProperties} />
            <path className="nubi-burst" d={SPARK_4} transform="translate(50 14) scale(1.3)" fill="#7EC4FF" style={{ "--burst-x": "0px", "--burst-y": "-12px" } as React.CSSProperties} />
          </g>
        );
      case "collaborating":
        return (
          <g className="nubi-collab-link">
            <path d="M22 24C20 20 15 20.5 16 25C16.8 27.4 22 30 22 30C22 30 27.2 27.4 28 25C29 20.5 24 20 22 24Z" fill="#FF9FBD" opacity="0.9" />
            <path className="nubi-spark" d={SPARK_4} transform="translate(80 22) scale(1.05)" fill={GOLD} />
            <path className="nubi-spark" d={SPARK_4} transform="translate(86 35) scale(0.7)" fill="#7EC4FF" />
          </g>
        );
      default:
        return null;
    }
  };

  const bodyPath =
    species === "star"
      ? STAR_BODY
      : species === "ghost"
        ? GHOST_BODY
        : species === "fox"
          ? FOX_BODY
          : species === "bear"
            ? BEAR_BODY
            : species === "owl"
              ? OWL_BODY
              : species === "jelly"
                ? JELLY_BODY
                : CLOUD_BODY;
  const typing = animated && (look.activity === "working" || look.activity === "collaborating");

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      // An empty label marks a purely decorative avatar (chips, inline icons).
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={["nubi-svg", className].filter(Boolean).join(" ")}
      data-activity={look.activity}
      data-mood={look.mood}
    >
      <defs>
        <linearGradient id={`tile-${uid}`} x1="8" y1="8" x2="92" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentColor} stopOpacity="0.24" />
          <stop offset="100%" stopColor="#8CC5FF" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id={`cloud-${uid}`} x1="20" y1="24" x2="80" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F3F0FF" />
        </linearGradient>
      </defs>

      <rect x="4" y="4" width="92" height="92" rx="30" fill={`url(#tile-${uid})`} />
      <ellipse className={animated ? "nubi-shadow" : undefined} cx="50" cy="81.5" rx="21" ry="4" fill={accentColor} opacity="0.16" />

      <g className={motion.outer}>
        <g className={motion.inner}>
          {species !== "cloud" && renderBodyExtras()}
          <path
            d={bodyPath}
            fill={`url(#cloud-${uid})`}
            stroke={accentColor}
            strokeOpacity="0.38"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {species === "cloud" && <ellipse cx="40" cy="36.5" rx="13" ry="5.5" fill="#FFFFFF" opacity="0.7" />}
          {species !== "cloud" && <ellipse cx="42" cy="37" rx="10" ry="4" fill="#FFFFFF" opacity="0.55" />}

          {/* Side ear pods */}
          <rect x="13" y="50" width="6" height="13" rx="3" fill={accentColor} opacity="0.75" />
          <rect x="81" y="50" width="6" height="13" rx="3" fill="#7EC4FF" opacity="0.85" />

          {/* Little arms; they "type" while the agent is working */}
          <rect className={typing ? "nubi-arm-l" : undefined} x="21" y="66" width="9.5" height="6" rx="3" fill={accentColor} opacity="0.85" />
          <rect className={typing ? "nubi-arm-r" : undefined} x="69.5" y="66" width="9.5" height="6" rx="3" fill={accentColor} opacity="0.85" />

          {/* Robotic visor */}
          <rect x="31" y="44" width="38" height="19" rx="9.5" fill={VISOR} stroke={accentColor} strokeOpacity="0.55" strokeWidth="1.6" />
          <rect x="35" y="46.6" width="12" height="2.4" rx="1.2" fill="#FFFFFF" opacity="0.14" />

          <g className={anim ? "nubi-blink" : undefined}>{renderEyes()}</g>
          {renderMouth()}

          <g fill="#fa85a5" opacity=".35">
            <ellipse cx="34" cy="60" rx="5" ry="3" />
            <ellipse cx="66" cy="60" rx="5" ry="3" />
          </g>
          <path d="M31 60l1-1m1 2 1-1m32 0 1-1m1 2 1-1" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
          <g className="nubi-charm" transform="translate(50 72)">
            <path d="M-9-1Q0 3 9-1" stroke={accentColor} strokeWidth="2.5" fill="none" strokeLinecap="round"/>
            <path d="M0-2L2 0 5 .6 3 3 3 6 0 5-3 6-3 3-5 .6-2 0Z" fill={GOLD} stroke="white" strokeWidth="1.25"/>
          </g>
          <ellipse cx="35.5" cy="59.6" rx="2.5" ry="1.3" fill="#FFB5D0" opacity="0.75" />
          <ellipse cx="64.5" cy="59.6" rx="2.5" ry="1.3" fill="#FFB5D0" opacity="0.75" />

          {renderAccessory()}
        </g>
      </g>

      {renderEffects()}
    </svg>
  );
};

export default NubiMascot;
