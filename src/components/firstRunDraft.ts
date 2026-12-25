import type { Locale } from "../i18n/translations";
import type { AccessoryKind, EyeStyle, Species } from "./NubiMascot";

/** The first companion, drafted from what the person said they want to do. */
export interface FirstAgentDraft {
  catalog: "code" | "writing" | "study" | "store" | "plan" | "research" | "assistant";
  name: string;
  role: string;
  personality: string;
  species: Species;
  accessory: AccessoryKind;
  eyes: EyeStyle;
  color: string;
}

interface Recipe {
  catalog: FirstAgentDraft["catalog"];
  test: RegExp;
  pt: { name: string; role: string; personality: string };
  en: { name: string; role: string; personality: string };
  species: Species;
  accessory: AccessoryKind;
  eyes: EyeStyle;
  color: string;
}

const RECIPES: Recipe[] = [
  {
    catalog: "code",
    test: /\b(c[óo]digo|program\w*|code|coding|dev\w*|bug|software|api|teste|tests?|deploy)\b/i,
    pt: {
      name: "Byte",
      role: "Companheiro de código",
      personality: "Direto, curioso e cuidadoso com testes. Explica o que fez antes de mudar algo.",
    },
    en: {
      name: "Byte",
      role: "Coding companion",
      personality: "Direct, curious and careful with tests. Explains the change before making it.",
    },
    species: "cat",
    accessory: "glasses",
    eyes: "round",
    color: "#66B2FF",
  },
  {
    catalog: "writing",
    test: /\b(escrev\w*|texto|conte[úu]do|copy\w*|post\w*|roteir\w*|write|writing|content|caption|blog)\b/i,
    pt: {
      name: "Pip",
      role: "Companheiro de escrita",
      personality: "Criativo e leve. Mostra opções e espera você escolher o tom.",
    },
    en: {
      name: "Pip",
      role: "Writing companion",
      personality: "Creative and light. Offers options and waits for you to pick the tone.",
    },
    species: "fox",
    accessory: "beret",
    eyes: "wink",
    color: "#F59376",
  },
  {
    catalog: "study",
    test: /\b(estud\w*|aprend\w*|resum\w*|prova|explica\w*|learn|study|summary|exam|explain|tutor)\b/i,
    pt: {
      name: "Lyra",
      role: "Companheira de estudos",
      personality: "Paciente e didática. Explica em passos curtos e pergunta se ficou claro.",
    },
    en: {
      name: "Lyra",
      role: "Study companion",
      personality: "Patient and clear. Explains in short steps and checks whether it made sense.",
    },
    species: "star",
    accessory: "halo",
    eyes: "sparkle",
    color: "#8B76F6",
  },
  {
    catalog: "store",
    test: /\b(loja|vend\w*|cliente\w*|pedido\w*|store|shop|sales|customer|order\w*|ecommerce)\b/i,
    pt: {
      name: "Mia",
      role: "Companheira de atendimento",
      personality: "Acolhedora e organizada. Responde com clareza e registra o que ficou pendente.",
    },
    en: {
      name: "Mia",
      role: "Customer companion",
      personality: "Warm and organised. Answers clearly and records what is still pending.",
    },
    species: "bunny",
    accessory: "headphones",
    eyes: "sparkle",
    color: "#EC6D98",
  },
  {
    catalog: "research",
    test: /\b(pesquis\w*|analis\w*|dados|mercado|research|analy\w*|data|market|benchmark)\b/i,
    pt: {
      name: "Vega",
      role: "Companheira de pesquisa",
      personality: "Cética na medida certa. Sempre diz de onde veio a informação.",
    },
    en: {
      name: "Vega",
      role: "Research companion",
      personality: "Healthy scepticism. Always says where the information came from.",
    },
    species: "pebble",
    accessory: "star-clip",
    eyes: "round",
    color: "#4BC29F",
  },
  {
    catalog: "plan",
    test: /\b(organiz\w*|planej\w*|agenda|prioridad\w*|rotina|plan|schedule|priorit\w*|routine|calendar)\b/i,
    pt: {
      name: "Orbit",
      role: "Companheiro de rotina",
      personality: "Calmo e prático. Transforma o dia em três passos que cabem na agenda.",
    },
    en: {
      name: "Orbit",
      role: "Routine companion",
      personality: "Calm and practical. Turns the day into three steps that fit the calendar.",
    },
    species: "cloud",
    accessory: "antenna",
    eyes: "round",
    color: "#8B76F6",
  },
];

const FALLBACK: Omit<Recipe, "test"> = {
  catalog: "assistant",
  pt: {
    name: "Nubi",
    role: "Seu primeiro companheiro",
    personality: "Curioso e prestativo. Faz uma pergunta antes de agir quando falta contexto.",
  },
  en: {
    name: "Nubi",
    role: "Your first companion",
    personality: "Curious and helpful. Asks one question before acting when context is missing.",
  },
  species: "cloud",
  accessory: "antenna",
  eyes: "round",
  color: "#8B76F6",
};

/** Picks the companion that fits what the person asked for, in their own language. */
export function draftFirstAgent(answer: string, locale: Locale): FirstAgentDraft {
  const pt = locale === "pt-BR";
  const recipe = RECIPES.find((item) => item.test.test(answer));
  const source = recipe
    ? { ...recipe[pt ? "pt" : "en"], species: recipe.species, accessory: recipe.accessory, eyes: recipe.eyes, color: recipe.color }
    : { ...FALLBACK[pt ? "pt" : "en"], species: FALLBACK.species, accessory: FALLBACK.accessory, eyes: FALLBACK.eyes, color: FALLBACK.color };
  const catalog = recipe?.catalog ?? FALLBACK.catalog;
  return {
    catalog,
    name: source.name,
    role: source.role,
    personality: source.personality,
    species: source.species,
    accessory: source.accessory,
    eyes: source.eyes,
    color: source.color,
  };
}

/** The tool set a brand-new companion may use; approvals still follow the autonomy policy. */
export const FIRST_AGENT_TOOLS = [
  "remember_fact",
  "read_file",
  "write_file",
  "browser_inspect",
  "automation",
  "terminal_exec",
  "create_team",
  "delegate_task",
];
