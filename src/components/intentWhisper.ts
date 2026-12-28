import type { SanctuaryDomain } from "./sanctuary3d";

export interface IntentWhisper {
  id: string;
  domain: SanctuaryDomain;
  labelPt: string;
  labelEn: string;
  accent: string;
}

const RULES: Array<{
  id: string;
  domain: SanctuaryDomain;
  test: RegExp;
  labelPt: string;
  labelEn: string;
  accent: string;
}> = [
  {
    id: "pdf",
    domain: "files",
    test: /\b(pdf|relat[óo]rio|report|export\w*)\b/i,
    labelPt: "Nubi vai gerar um PDF",
    labelEn: "Nubi will create a PDF",
    accent: "#F59376",
  },
  {
    id: "routine",
    domain: "routines",
    test: /\b(todos os dias|todo dia|toda semana|rotina|agend\w*|lembret\w*|every day|daily|schedule|routine|remind\w*|automac|automaç)\b/i,
    labelPt: "Nubi vai criar uma rotina automática",
    labelEn: "Nubi will set up a routine",
    accent: "#4BC29F",
  },
  {
    id: "research",
    domain: "research",
    test: /\b(pesquis\w*|busca\w*|compar\w*|pre[çc]o\w*|not[íi]cia\w*|search|research|compare|price\w*|news|link|site)\b/i,
    labelPt: "Nubi vai pesquisar na web",
    labelEn: "Nubi will research the web",
    accent: "#E5A33B",
  },
  {
    id: "files",
    domain: "files",
    test: /\b(arquivo|documento|salv[ea]\w*|planilha|nota|file|document|save|write\s+a\s+file|note)\b/i,
    labelPt: "Nubi vai preparar um arquivo",
    labelEn: "Nubi will prepare a file",
    accent: "#F59376",
  },
  {
    id: "coding",
    domain: "coding",
    test: /\b(c[óo]digo|script|bug|erro|terminal|comando|programa|code|debug|node\s|python|github|branch|pr)\b/i,
    labelPt: "Nubi vai cuidar do código e testes",
    labelEn: "Nubi will handle code and checks",
    accent: "#66B2FF",
  },
  {
    id: "writing",
    domain: "writing",
    test: /\b(escrev\w*|texto|e-?mail|gmail|mensagem|post|roteiro|resum\w*|telegram|discord|write|draft|summary|message)\b/i,
    labelPt: "Nubi vai redigir para você",
    labelEn: "Nubi will draft it for you",
    accent: "#EC6D98",
  },
  {
    id: "planning",
    domain: "planning",
    test: /\b(organiz\w*|planej\w*|semana|viagem|estud\w*|prioridade\w*|plan|organize|week|trip|study)\b/i,
    labelPt: "Nubi vai organizar seu plano",
    labelEn: "Nubi will organize your plan",
    accent: "#8B76F6",
  },
];

/** Detects the primary helpful action Nubi anticipates while the user types. */
export function detectIntentWhispers(text: string): IntentWhisper[] {
  const clean = text.trim();
  if (clean.length < 4) return [];
  const matched: IntentWhisper[] = [];
  for (const rule of RULES) {
    if (rule.test.test(clean)) {
      if (matched.some((item) => item.domain === rule.domain)) continue;
      matched.push({
        id: rule.id,
        domain: rule.domain,
        labelPt: rule.labelPt,
        labelEn: rule.labelEn,
        accent: rule.accent,
      });
      if (matched.length === 2) break;
    }
  }
  return matched;
}
