import { Plush } from "./Plush";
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
  | "pebble"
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

type Iris = "round" | "sparkle" | "sleepy" | "happy" | "wink" | "starry";

// Keep the original eye ids for the default smile and legacy profiles.
export type Expression = "smile" | "joy" | "pout" | "wonder";
export type EyeStyle = Iris | `${Iris}-${Exclude<Expression,"smile">}`;
export function faceParts(value = "round"): [Iris, Expression] {
  const [base, mouth] = value.split("-");
  const iris = EYE_OPTIONS.find(option => option.id === base)?.id ?? "round";
  return [iris, mouth === "joy" || mouth === "pout" || mouth === "wonder" ? mouth : "smile"];
}
export function faceStyle(iris: Iris, mouth: Expression): EyeStyle {
  return mouth === "smile" ? iris : `${iris}-${mouth}`;
}

const SPECIES_IDS: readonly Species[] = [
  "cloud",
  "star",
  "ghost",
  "cat",
  "bunny",
  "sprout",
  "fox",
  "bear",
  "pebble",
  "jelly",
];

/** What the original six avatar ids mean in the species + accessory model. */
const LEGACY_LOOK: Record<string, { species: Species; accessory: AccessoryKind }> = {
  "nubi-core": { species: "cloud", accessory: "antenna" },
  "aurora-coder": { species: "cat", accessory: "headphones" },
  "atlas-architect": { species: "pebble", accessory: "antenna-twin" },
  owl: { species: "pebble", accessory: "glasses" },
  "lyra-researcher": { species: "sprout", accessory: "halo" },
  "pixel-designer": { species: "fox", accessory: "beret" },
  "sentinel-auditor": { species: "bunny", accessory: "shield" },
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
  pebble: "antenna",
  jelly: "star-clip",
};

/** Resolves what an agent's stored avatar fields actually look like. */
export function describeAvatar(variant: string, accessory?: string | null, eyes?: string | null) {
  const species = isSpecies(variant) ? variant : LEGACY_LOOK[variant]?.species ?? "cloud";
  const chosen = (accessory || "").trim() as AccessoryKind;
  const accessoryResolved =
    chosen && (chosen !== "none" || isSpecies(variant))
      ? chosen
      : isSpecies(variant)
        ? SPECIES_DEFAULT_ACCESSORY[species]
        : LEGACY_LOOK[variant]?.accessory ?? "antenna";
  const eyeStyle = faceStyle(...faceParts(eyes ?? ""));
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
  { id: "pebble", label: { pt: "Robô Pebble", en: "Pebble robot" } },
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

export const EYE_OPTIONS: ReadonlyArray<{ id: Iris; label: BiLabel }> = [
  { id: "round", label: { pt: "Redondos", en: "Round" } },
  { id: "sparkle", label: { pt: "Brilhantes", en: "Sparkly" } },
  { id: "sleepy", label: { pt: "Sonolentos", en: "Sleepy" } },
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
  { id:"lumi-star", name:"Lumi", tagline:{pt:"Otimista e curiosa",en:"Sunny & curious"}, species:"star", accessory:"none", eyes:"sparkle-joy", accentColor:"#ffb94e" },
  { id:"boo-ghost", name:"Boo", tagline:{pt:"Discreto e gentil",en:"Gentle & quiet"}, species:"ghost", accessory:"bow", eyes:"round-wonder", accentColor:"#bc92f1" },
  { id:"mochi-cat", name:"Mochi", tagline:{pt:"Esperta e brincalhona",en:"Quick & playful"}, species:"cat", accessory:"flower", eyes:"wink-joy", accentColor:"#f59884" },
  { id:"sprout-plant", name:"Sprout", tagline:{pt:"Paciente e atento",en:"Patient & attentive"}, species:"sprout", accessory:"none", eyes:"happy-joy", accentColor:"#72cdaa" },
  {
    id: "miu-fox",
    name: "Miu",
    tagline: { pt: "Ágil e criativo", en: "Clever & playful" },
    species: "fox",
    accessory: "scarf",
    eyes: "wink",
    accentColor: "#F59376",
  },
  {
    id: "pebble-bot",
    name: "Pebble",
    tagline: { pt: "Analítico e atento", en: "Wise & sharp" },
    species: "pebble",
    accessory: "antenna",
    eyes: "sparkle",
    accentColor: "#66B2FF",
  },
  {
    id: "coco-bear",
    name: "Coco",
    tagline: { pt: "Gentil e confiável", en: "Cozy & reliable" },
    species: "bear",
    accessory: "chef-hat",
    eyes: "happy",
    accentColor: "#E5A33B",
  },
  {
    id: "boba-jelly",
    name: "Boba",
    tagline: { pt: "Fluida e mágica", en: "Dreamy & bright" },
    species: "jelly",
    accessory: "star-clip",
    eyes: "starry",
    accentColor: "#5FD0D4",
  },
  {
    id: "pippin-bunny",
    name: "Pippin",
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

let webgl2Support: boolean | null = null;
function hasWebGL2(): boolean {
  if (webgl2Support !== null) return webgl2Support;
  if (typeof WebGL2RenderingContext === "undefined") {
    webgl2Support = false;
    return false;
  }
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    webgl2Support = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl2Support = false;
  }
  return webgl2Support;
}

const VISOR = "#231E3D";
const GOLD = "#F7C96B";

/** A four-point sparkle centred on the origin, about 3.2 units wide. */
const SPARK_4 = "M0 -1.7L0.5 -0.5L1.7 0L0.5 0.5L0 1.7L-0.5 0.5L-1.7 0L-0.5 -0.5Z";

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
    if (mood === "happy" && (activity === "working" || activity === "thinking" || activity === "alert")) return {mood:activity, activity};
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
  eyes: face = "round",
  animated = true,
  label = "Nubi robotic cloud mascot",
  className,
}) => {
  const [eyes, expression] = faceParts(face);
  const uid = React.useId().replace(/:/g, "");
  const { species, accessory: worn } = describeAvatar(variant, accessory, eyes);
  const EYE_LEFT = species === "cloud" ? "#98f7ff" : "#372646";
  const EYE_RIGHT = species === "cloud" ? "#c7bcff" : "#372646";
  const MOUTH = species === "cloud" ? "#fff" : "#672d4b";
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
            {openEye(41, 53, 3.5, EYE_LEFT, [0.6, 1.4])}
            {openEye(59, 53, 3.5, EYE_RIGHT, [-0.6, 1.4])}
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
        return eyes === "sleepy" ? <>{closedSleepy(41,53,EYE_LEFT)}{closedSleepy(59,53,EYE_RIGHT)}</> : eyes === "happy" ? (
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
    if (look.activity === "idle") {
      if (expression === "wonder") return <ellipse cx="50" cy="58" rx="2.4" ry="3" fill={MOUTH}/>;
      if (expression === "pout") return <path d="M47 60Q50 55 53 60" stroke={MOUTH} strokeWidth="2" strokeLinecap="round"/>;
      if (expression === "joy") return <><path d="M46 56Q50 58 54 56Q54 62 50 62T46 56" fill="#753353"/><ellipse cx="50" cy="60" rx="3" ry="1.6" fill="#ff95ab"/></>;
    }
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
        return <><path d="M46 56Q50 58 54 56Q54 62 50 62T46 56" fill="#753353"/><ellipse cx="50" cy="60" rx="3" ry="1.6" fill="#ff95ab"/></>;
      case "calm":
        return <path d="M47.6 58C48.6 59.2 51.4 59.2 52.4 58" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
      case "working":
        return <path d="M47.4 58.6C48.4 59.4 51.6 59.4 52.6 58.6" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
      default:
        return <path d="M46.5 57.2C47.8 59.3 52.2 59.3 53.5 57.2" stroke={MOUTH} strokeWidth="2" strokeLinecap="round" fill="none" />;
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

  const canvas = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const target=canvas.current;
    if (!target || !hasWebGL2()) return;
    let disposed = false;
    let release: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting)return;
      observer.disconnect();
      void import("./companion3d").then(({mountPortrait})=>{
      if (disposed || !canvas.current) return;
      release=mountPortrait(canvas.current,{species,color:accentColor,eyes,mouth:expression,
        activity:look.activity,accessory:worn,animated});
    }).catch(()=>{ /* Retain the accessible vector portrait if WebGL is unavailable. */ });
    });
    observer.observe(target);
    return ()=>{disposed=true;observer.disconnect();release?.()};
  }, [species,accentColor,eyes,expression,look.activity,worn,animated,size]);
  const typing = animated && (look.activity === "working" || look.activity === "collaborating");

  return (
    <span className="portrait" style={{width:size,height:size}}>
    <canvas ref={canvas} className="portrait-depth" width={Math.min(320,size*2)} height={Math.min(320,size*2)} aria-hidden="true"/>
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
      data-species={species}
      data-expression={expression}
      data-activity={look.activity}
      data-mood={look.mood}
    >
      <ellipse className={animated ? "nubi-shadow" : undefined} cx="50" cy="93" rx="31" ry="4" fill="#663477" opacity="0.17" />

      <g className={motion.outer}>
        <g className={motion.inner}>
          <Plush kind={species} color={accentColor} id={uid} moving={typing} />
          <g transform="translate(-10 -9) scale(1.2 1.17)">
          <g className={anim ? "nubi-blink" : undefined}>{renderEyes()}</g>
          {renderMouth()}

          <g fill="#fa85a5" opacity=".35">
            <ellipse cx="34" cy="60" rx="5" ry="3" />
            <ellipse cx="66" cy="60" rx="5" ry="3" />
          </g>
          <path d="M31 60l1-1m1 2 1-1m32 0 1-1m1 2 1-1" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
          </g>
          <g transform="translate(50 76)">
            <path d="M-9-1Q0 3 9-1" stroke={accentColor} strokeWidth="2.5" fill="none" strokeLinecap="round"/>
            <path d="M0-2L2 0 5 .6 3 3 3 6 0 5-3 6-3 3-5 .6-2 0Z" fill={GOLD} stroke="white" strokeWidth="1.25"/>
          </g>
          <ellipse cx="35.5" cy="59.6" rx="2.5" ry="1.3" fill="#FFB5D0" opacity="0.75" />
          <ellipse cx="64.5" cy="59.6" rx="2.5" ry="1.3" fill="#FFB5D0" opacity="0.75" />

          {renderAccessory()}
          {look.activity === "working" && <g><path d="M32 72H68L64 90H36Z" fill="#9584df" stroke="#ffecff" strokeWidth="1.5" strokeLinejoin="round"/><path d="M30 90H70" stroke="#6c5daa" strokeWidth="3" strokeLinecap="round"/><path d={SPARK_4} transform="translate(50 81) scale(2.5)" fill="white"/></g>}
        </g>
      </g>

      {renderEffects()}
    </svg>
    </span>
  );
};

export default NubiMascot;
