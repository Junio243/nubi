// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Zero-config auto-coordinator for Nubi's unified single-chat experience.
//!
//! Reads the user's plain-language intent (PT-BR or EN), selects the best ready
//! AI provider/model transparently, ensures the personal companion carries all
//! built-in capabilities (while per-call safety remains strictly enforced by
//! `crate::policy`), and announces which specialist mini-helpers ("Nubinhos")
//! are collaborating behind the scenes.

use crate::models::{AgentProfile, CreateAgentInput, NubiError, NubiResult, ProviderConfig};
use crate::orchestrator::NubiCore;
use serde::{Deserialize, Serialize};

/// Every built-in capability granted to the user's unified personal Nubi.
/// Safety is enforced per call by `crate::policy::decide` (overwrites, schedules,
/// outbound actions, and destructive commands always ask the user first).
pub const ALL_PERSONAL_CAPABILITIES: &[&str] = &[
    "remember_fact",
    "read_file",
    "write_file",
    "terminal_exec",
    "browser_inspect",
    "github_action",
    "github_api",
    "automation",
    "create_team",
    "delegate_task",
    "mcp_call",
    "gmail_api",
    "calendar_api",
    "drive_api",
    "telegram_api",
    "discord_api",
    "gmail_labels",
    "calendar_next",
    "telegram_identity",
    "discord_identity",
];

fn default_step_status() -> String {
    "pending".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub id: String,
    pub label_pt: String,
    pub label_en: String,
    #[serde(default = "default_step_status")]
    pub status: String,
    #[serde(default)]
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HelperSpec {
    pub id: String,
    pub name: String,
    pub species: String,
    pub accessory: String,
    pub accent_color: String,
    pub role_pt: String,
    pub role_en: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoordinationPlan {
    pub domain: String,
    pub purpose: String,
    pub companion_state: String,
    pub headline_pt: String,
    pub headline_en: String,
    pub capabilities: Vec<String>,
    pub helpers: Vec<HelperSpec>,
    pub steps: Vec<PlanStep>,
}

fn helper_lumi() -> HelperSpec {
    HelperSpec {
        id: "lumi".into(),
        name: "Lumi".into(),
        species: "star".into(),
        accessory: "halo".into(),
        accent_color: "#F2BC57".into(),
        role_pt: "Pesquisa na web".into(),
        role_en: "Web research".into(),
    }
}

fn helper_pip() -> HelperSpec {
    HelperSpec {
        id: "pip".into(),
        name: "Pip".into(),
        species: "fox".into(),
        accessory: "beret".into(),
        accent_color: "#F59376".into(),
        role_pt: "Documentos & arquivos".into(),
        role_en: "Files & documents".into(),
    }
}

fn helper_orbit() -> HelperSpec {
    HelperSpec {
        id: "orbit".into(),
        name: "Orbit".into(),
        species: "pebble".into(),
        accessory: "star-clip".into(),
        accent_color: "#4BC29F".into(),
        role_pt: "Rotinas & agenda".into(),
        role_en: "Routines & schedule".into(),
    }
}

fn helper_byte() -> HelperSpec {
    HelperSpec {
        id: "byte".into(),
        name: "Byte".into(),
        species: "cat".into(),
        accessory: "glasses".into(),
        accent_color: "#66B2FF".into(),
        role_pt: "Código & execução".into(),
        role_en: "Code & execution".into(),
    }
}

fn helper_mia() -> HelperSpec {
    HelperSpec {
        id: "mia".into(),
        name: "Mia".into(),
        species: "bunny".into(),
        accessory: "flower".into(),
        accent_color: "#EC6D98".into(),
        role_pt: "Escrita & mensagens".into(),
        role_en: "Writing & messages".into(),
    }
}

fn helper_nubi() -> HelperSpec {
    HelperSpec {
        id: "nubi".into(),
        name: "Nubi".into(),
        species: "cloud".into(),
        accessory: "antenna".into(),
        accent_color: "#8B76F6".into(),
        role_pt: "Planejamento".into(),
        role_en: "Planning".into(),
    }
}

fn push_unique_cap(caps: &mut Vec<String>, cap: &str) {
    if !caps.iter().any(|existing| existing == cap) {
        caps.push(cap.to_string());
    }
}

fn push_unique_helper(helpers: &mut Vec<HelperSpec>, helper: HelperSpec) {
    if helpers.len() < 2 && !helpers.iter().any(|existing| existing.id == helper.id) {
        helpers.push(helper);
    }
}

struct IntentScores {
    research: f32,
    files: f32,
    routines: f32,
    coding: f32,
    writing: f32,
    planning: f32,
}

fn lexical_score(lower: &str, terms: &[(&str, f32)]) -> f32 {
    terms
        .iter()
        .filter(|(term, _)| lower.contains(term))
        .map(|(_, weight)| *weight)
        .sum()
}

/// Combines weighted bilingual intent cues with local-embedding cosine similarity
/// so paraphrases and indirect requests still activate the right domain and helpers.
fn analyze_intent_semantics(message: &str) -> IntentScores {
    let lower = message.to_lowercase();
    let query_vec = crate::semantic::local_embedding(&lower);
    let sim = |prototype: &str| {
        let p_vec = crate::semantic::local_embedding(prototype);
        crate::semantic::cosine(&query_vec, &p_vec).max(0.0)
    };

    let mut research = lexical_score(
        &lower,
        &[
            ("pesquis", 0.55), ("busca", 0.45), ("compar", 0.4), ("preço", 0.4),
            ("preco", 0.4), ("notícia", 0.4), ("noticia", 0.4), ("search", 0.55),
            ("research", 0.55), ("compare", 0.4), ("price", 0.4), ("news", 0.4),
            ("site", 0.3), ("link", 0.25), ("fonte", 0.35), ("api gratuita", 0.45),
            ("free api", 0.45), ("documentação", 0.35), ("documentation", 0.35),
        ],
    ) + 0.45 * sim("pesquisar buscar comparar fontes oficiais preços limites api web search research compare docs");

    let mut files = lexical_score(
        &lower,
        &[
            ("pdf", 0.55), ("arquivo", 0.5), ("pasta", 0.45), ("documento", 0.45),
            ("relatório", 0.45), ("relatorio", 0.45), ("salve", 0.45), ("salvar", 0.45),
            ("planilha", 0.4), ("mova", 0.4), ("mover", 0.4), ("file", 0.5),
            ("folder", 0.45), ("document", 0.45), ("report", 0.45), ("save", 0.45),
            ("export", 0.4), ("move ", 0.4),
        ],
    ) + 0.45 * sim("arquivo pasta documento pdf relatório salvar mover organizar arquivos folder file report save move");

    let mut routines = lexical_score(
        &lower,
        &[
            ("todos os dias", 0.65), ("todo dia", 0.6), ("rotina", 0.55), ("agende", 0.55),
            ("agendar", 0.55), ("lembrete", 0.5), ("semanal", 0.45), ("every day", 0.65),
            ("daily", 0.55), ("schedule", 0.55), ("routine", 0.55), ("remind", 0.5),
            ("automação", 0.55), ("automacao", 0.55), ("automation", 0.55),
            ("toda manhã", 0.55), ("every morning", 0.55), ("monitor", 0.4),
        ],
    ) + 0.45 * sim("todos os dias rotina agendar lembrete automação semanal daily schedule routine remind monitor");

    let mut coding = lexical_score(
        &lower,
        &[
            ("código", 0.55), ("codigo", 0.55), ("script", 0.5), ("bug", 0.55),
            ("erro", 0.35), ("terminal", 0.5), ("comando", 0.45), ("programa", 0.4),
            ("app", 0.25), ("code", 0.55), ("debug", 0.55), ("run ", 0.35),
            ("node ", 0.45), ("python", 0.5), ("cargo", 0.5), ("npm ", 0.45),
            ("github", 0.45), ("branch", 0.45), ("pull request", 0.55), ("teste", 0.35),
            ("test", 0.35),
        ],
    ) + 0.45 * sim("código script bug terminal comando python node rust testes github code debug command tests");
    if lower
        .split_whitespace()
        .any(|w| w.trim_matches(|c: char| !c.is_alphanumeric()) == "pr")
    {
        coding += 0.45;
    }

    let mut writing = lexical_score(
        &lower,
        &[
            ("escrev", 0.5), ("texto", 0.4), ("e-mail", 0.55), ("email", 0.55),
            ("gmail", 0.5), ("mensagem", 0.45), ("post", 0.35), ("roteiro", 0.45),
            ("resumo", 0.4), ("telegram", 0.45), ("discord", 0.45), ("write", 0.5),
            ("draft", 0.55), ("summary", 0.4), ("message", 0.45), ("rascunho", 0.5),
        ],
    ) + 0.45 * sim("escrever email rascunho mensagem resumo texto carta write draft email message summary");

    let mut planning = lexical_score(
        &lower,
        &[
            ("organiz", 0.5), ("planej", 0.55), ("semana", 0.35), ("dia", 0.15),
            ("viagem", 0.45), ("estud", 0.4), ("meta", 0.45), ("prioridade", 0.5),
            ("plan", 0.45), ("organize", 0.5), ("week", 0.35), ("trip", 0.45),
            ("study", 0.4),
        ],
    ) + 0.45 * sim("organizar planejar prioridades semana viagem estudar meta plan organize priorities trip study");

    // Suppress casual greetings from falsely firing domains via loose embedding overlap.
    if lower.split_whitespace().count() <= 5
        && ["oi ", "olá", "ola", "tudo bem", "bom dia", "boa tarde", "boa noite", "hello", "hi ", "hey"]
            .iter()
            .any(|g| lower.starts_with(g))
        && research < 0.45
        && files < 0.45
        && routines < 0.45
        && coding < 0.45
        && writing < 0.45
        && planning < 0.45
    {
        research = 0.0;
        files = 0.0;
        routines = 0.0;
        coding = 0.0;
        writing = 0.0;
        planning = 0.0;
    }

    IntentScores {
        research,
        files,
        routines,
        coding,
        writing,
        planning,
    }
}

/// Maps an everyday PT-BR or EN request to capabilities, provider purpose,
/// initial plan steps, and up to 2 specialist mini-helpers ("Nubinhos").
pub fn plan_request(message: &str) -> CoordinationPlan {
    let scores = analyze_intent_semantics(message);
    const THRESHOLD: f32 = 0.42;

    let is_research = scores.research >= THRESHOLD;
    let is_files = scores.files >= THRESHOLD;
    let is_routines = scores.routines >= THRESHOLD;
    let is_code = scores.coding >= THRESHOLD;
    let is_writing = scores.writing >= THRESHOLD;
    let is_planning = scores.planning >= THRESHOLD;

    let mut capabilities = Vec::new();
    let mut helpers = Vec::new();
    let mut domain: Option<&str> = None;

    if is_research {
        push_unique_cap(&mut capabilities, "web");
        push_unique_helper(&mut helpers, helper_lumi());
        domain.get_or_insert("research");
    }
    if is_files {
        push_unique_cap(&mut capabilities, "files");
        push_unique_helper(&mut helpers, helper_pip());
        domain.get_or_insert("files");
    }
    if is_routines {
        push_unique_cap(&mut capabilities, "routines");
        push_unique_helper(&mut helpers, helper_orbit());
        domain.get_or_insert("routines");
    }
    if is_code {
        push_unique_cap(&mut capabilities, "code");
        push_unique_helper(&mut helpers, helper_byte());
        domain.get_or_insert("coding");
    }
    if is_writing {
        push_unique_cap(&mut capabilities, "writing");
        push_unique_helper(&mut helpers, helper_mia());
        domain.get_or_insert("writing");
    }
    if is_planning {
        push_unique_cap(&mut capabilities, "planning");
        push_unique_helper(&mut helpers, helper_nubi());
        domain.get_or_insert("planning");
    }

    let final_domain = domain.unwrap_or("general");
    if capabilities.is_empty() {
        capabilities.push("chat".into());
        capabilities.push("memory".into());
        helpers.push(helper_nubi());
    }

    let purpose = if is_code {
        "coding_tools"
    } else if is_writing {
        "creative"
    } else {
        "daily_fast"
    };

    let (headline_pt, headline_en) = if helpers.len() > 1 {
        let names = format!("{} e {}", helpers[0].name, helpers[1].name);
        let names_en = format!("{} & {}", helpers[0].name, helpers[1].name);
        (
            format!("Coordenando {names} para você"),
            format!("Coordinating {names_en} for you"),
        )
    } else {
        match final_domain {
            "research" => ("Pesquisando fontes confiáveis".into(), "Researching reliable sources".into()),
            "files" => ("Preparando seus arquivos e documentos".into(), "Preparing your files and documents".into()),
            "routines" => ("Organizando sua rotina automática".into(), "Setting up your routine".into()),
            "coding" => ("Cuidando do código e da execução".into(), "Handling code and execution".into()),
            "writing" => ("Escrevendo com carinho e clareza".into(), "Drafting with warmth and clarity".into()),
            "planning" => ("Planejando os melhores passos".into(), "Planning your next steps".into()),
            _ => ("Pensando com você".into(), "Thinking with you".into()),
        }
    };

    let companion_state = if helpers.len() > 1 {
        "collaborating"
    } else {
        match final_domain {
            "research" => "researching",
            "coding" => "coding",
            "planning" | "routines" => "thinking",
            _ => "idle",
        }
    };

    let step = |id: &str, pt: &str, en: &str| PlanStep {
        id: id.into(),
        label_pt: pt.into(),
        label_en: en.into(),
        status: "pending".into(),
        detail: String::new(),
    };
    let steps = match final_domain {
        "research" => vec![
            step("search", "Buscar fontes oficiais", "Search official sources"),
            step("compare", "Conferir limites e detalhes", "Verify limits and details"),
            step("report", "Salvar relatório", "Save report"),
        ],
        "coding" => vec![
            step("inspect", "Ler arquivos do projeto", "Inspect project files"),
            step("edit", "Implementar e executar", "Implement and run"),
            step("verify", "Conferir testes e resultado", "Verify checks and output"),
        ],
        "files" | "writing" => vec![
            step("draft", "Estruturar conteúdo", "Outline content"),
            step("write", "Preparar arquivo ou texto", "Prepare file or draft"),
            step("check", "Revisar e disponibilizar", "Review and deliver"),
        ],
        "routines" | "planning" => vec![
            step("understand", "Entender objetivo e horário", "Understand goal and schedule"),
            step("prepare", "Montar plano ou rotina", "Build plan or routine"),
            step("confirm", "Confirmar ativação com você", "Confirm activation with you"),
        ],
        _ => vec![
            step("listen", "Entender seu pedido", "Understand your request"),
            step("coordinate", "Coordenar o melhor caminho", "Coordinate the best path"),
            step("deliver", "Entregar resposta pronta", "Deliver finished answer"),
        ],
    };

    CoordinationPlan {
        domain: final_domain.into(),
        purpose: purpose.into(),
        companion_state: companion_state.into(),
        headline_pt,
        headline_en,
        capabilities,
        helpers,
        steps,
    }
}

fn is_ready_candidate(p: &ProviderConfig) -> bool {
    p.enabled && (p.last_status == "ready" || p.has_secret)
}

fn is_explicitly_usable(p: &ProviderConfig) -> bool {
    p.enabled
        && !matches!(p.last_status.as_str(), "offline" | "needs_auth" | "error")
        && (p.last_status == "ready"
            || p.has_secret
            || p.auth_mode == "local_no_auth"
            || p.last_status == "unverified")
}

impl NubiCore {
    /// Selects the best ready provider/model for the current turn, honoring an
    /// explicitly usable provider configured on the agent and failing over
    /// seamlessly when `provider_id == "auto"` or the configured one is offline.
    pub fn resolve_turn_provider(
        &self,
        agent: &AgentProfile,
        plan: &CoordinationPlan,
    ) -> NubiResult<(ProviderConfig, String)> {
        let providers = self.db.list_providers(|k| self.vault.has_secret(k))?;

        if agent.provider_id != "auto" {
            if let Some(configured) = providers.iter().find(|p| p.id == agent.provider_id) {
                if is_explicitly_usable(configured) {
                    let model = if !agent.model.trim().is_empty() {
                        agent.model.clone()
                    } else {
                        configured.default_model.clone()
                    };
                    return Ok((configured.clone(), model));
                }
            }
        }

        let preference: &[&str] = match plan.purpose.as_str() {
            "coding_tools" => &[
                "openai-codex",
                "claude-code",
                "gemini",
                "opencode",
                "cursor",
                "openai-compatible",
                "ollama",
                "lm-studio",
            ],
            "creative" => &[
                "claude-code",
                "gemini",
                "openai-codex",
                "openai-compatible",
                "ollama",
                "lm-studio",
            ],
            _ => &[
                "gemini",
                "ollama",
                "lm-studio",
                "openai-codex",
                "claude-code",
                "openai-compatible",
                "grok",
            ],
        };

        for preferred_id in preference {
            if let Some(found) = providers
                .iter()
                .find(|p| p.id == *preferred_id && is_ready_candidate(p))
            {
                return Ok((found.clone(), found.default_model.clone()));
            }
        }

        if let Some(any_ready) = providers.iter().find(|p| is_ready_candidate(p)) {
            return Ok((any_ready.clone(), any_ready.default_model.clone()));
        }

        if let Some(local) = providers
            .iter()
            .find(|p| p.enabled && p.auth_mode == "local_no_auth" && p.last_status != "offline")
        {
            return Ok((local.clone(), local.default_model.clone()));
        }

        if agent.provider_id != "auto" {
            let fallback = self
                .db
                .get_provider(&agent.provider_id, |k| self.vault.has_secret(k))?;
            let model = if !agent.model.trim().is_empty() {
                agent.model.clone()
            } else {
                fallback.default_model.clone()
            };
            return Ok((fallback, model));
        }

        Err(NubiError::Provider(
            "No AI connection is ready yet. Connect an AI in one click to wake Nubi up.".into(),
        ))
    }

    /// Ensures the personal room's unified companion holds all built-in tools
    /// so users never have to toggle tool checkboxes manually. Per-call safety
    /// stays strictly gated by `crate::policy::decide`.
    pub fn ensure_personal_capabilities(&self, agent: &AgentProfile, room_id: &str) -> AgentProfile {
        let is_personal = self
            .db
            .get_setting("personal_room")
            .ok()
            .flatten()
            .as_deref()
            == Some(room_id);
        if !is_personal {
            return agent.clone();
        }
        let mut tools = agent.allowed_tools.clone();
        let mut changed = false;
        for cap in ALL_PERSONAL_CAPABILITIES {
            if !tools.iter().any(|existing| existing == cap) {
                tools.push((*cap).to_string());
                changed = true;
            }
        }
        if !changed {
            return agent.clone();
        }
        let input = CreateAgentInput {
            name: agent.name.clone(),
            role: agent.role.clone(),
            personality: agent.personality.clone(),
            avatar_variant: agent.avatar_variant.clone(),
            accent_color: agent.accent_color.clone(),
            provider_id: agent.provider_id.clone(),
            model: agent.model.clone(),
            autonomy_level: agent.autonomy_level.clone(),
            allowed_tools: tools,
            avatar_accessory: agent.avatar_accessory.clone(),
            avatar_eyes: agent.avatar_eyes.clone(),
        };
        self.db.update_agent(&agent.id, input).unwrap_or_else(|_| agent.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::UpdateProviderInput;

    #[test]
    fn plans_bilingual_and_multi_capability_requests() {
        let pt_multi = plan_request("Pesquise preços e salve um relatório em PDF");
        assert_eq!(pt_multi.domain, "research");
        assert_eq!(pt_multi.purpose, "daily_fast");
        assert_eq!(pt_multi.companion_state, "collaborating");
        assert_eq!(pt_multi.steps.len(), 3);
        assert!(pt_multi.capabilities.contains(&"web".to_string()));
        assert!(pt_multi.capabilities.contains(&"files".to_string()));
        assert_eq!(pt_multi.helpers.len(), 2);
        assert_eq!(pt_multi.helpers[0].name, "Lumi");
        assert_eq!(pt_multi.helpers[1].name, "Pip");

        let en_code = plan_request("Fix the bug in this python script and run tests");
        assert_eq!(en_code.domain, "coding");
        assert_eq!(en_code.purpose, "coding_tools");
        assert_eq!(en_code.companion_state, "coding");
        assert_eq!(en_code.steps.len(), 3);
        assert!(en_code.capabilities.contains(&"code".to_string()));
        assert_eq!(en_code.helpers[0].name, "Byte");

        let research_only = plan_request("Pesquise APIs gratuitas de IA");
        assert_eq!(research_only.domain, "research");
        assert_eq!(research_only.companion_state, "researching");
        assert_eq!(research_only.steps.len(), 3);

        let routine = plan_request("Todos os dias às 9h, organize minhas prioridades");
        assert_eq!(routine.domain, "routines");
        assert_eq!(routine.steps.len(), 3);
        assert!(routine.capabilities.contains(&"routines".to_string()));
        assert!(routine.capabilities.contains(&"planning".to_string()));
        assert_eq!(routine.helpers[0].name, "Orbit");

        let writing = plan_request("Write a friendly email draft for the team");
        assert_eq!(writing.domain, "writing");
        assert_eq!(writing.purpose, "creative");
        assert_eq!(writing.steps.len(), 3);
        assert_eq!(writing.helpers[0].name, "Mia");

        let general = plan_request("Oi Nubi, tudo bem?");
        assert_eq!(general.domain, "general");
        assert_eq!(general.purpose, "daily_fast");
        assert_eq!(general.companion_state, "idle");
        assert_eq!(general.steps.len(), 3);
        assert_eq!(general.capabilities, vec!["chat", "memory"]);
        assert_eq!(general.helpers[0].name, "Nubi");
    }

    #[test]
    fn resolves_auto_provider_failover_and_preserves_explicit_local() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_owned()).unwrap();

        // Mark gemini ready and lm-studio enabled+unverified.
        core.db
            .update_provider(&UpdateProviderInput {
                id: "gemini".into(),
                auth_mode: "api_key".into(),
                base_url: "https://generativelanguage.googleapis.com".into(),
                binary_command: "gemini".into(),
                default_model: "gemini-2.5-flash".into(),
                enabled: true,
                api_secret: None,
                idle_timeout_secs: None,
            })
            .unwrap();
        core.db.update_provider_health("gemini", "ready").unwrap();

        let mut auto_agent = core.db.test_agent(&core.workspaces);
        auto_agent.provider_id = "auto".into();
        auto_agent.model.clear();
        let plan = plan_request("Pesquise sobre café especial");
        let (picked, model) = core.resolve_turn_provider(&auto_agent, &plan).unwrap();
        assert_eq!(picked.id, "gemini");
        assert_eq!(model, "gemini-2.5-flash");

        // Fail over from offline explicit provider to ready provider.
        core.db.update_provider_health("ollama", "offline").unwrap();
        let mut offline_agent = auto_agent.clone();
        offline_agent.provider_id = "ollama".into();
        let (picked, _) = core.resolve_turn_provider(&offline_agent, &plan).unwrap();
        assert_eq!(picked.id, "gemini");

        // Preserve explicit enabled local_no_auth provider even when unverified.
        core.db
            .update_provider(&UpdateProviderInput {
                id: "lm-studio".into(),
                auth_mode: "local_no_auth".into(),
                base_url: "http://127.0.0.1:1234/v1".into(),
                binary_command: String::new(),
                default_model: "fixture-model".into(),
                enabled: true,
                api_secret: None,
                idle_timeout_secs: None,
            })
            .unwrap();
        core.db
            .update_provider_health("lm-studio", "unverified")
            .unwrap();
        let mut local_agent = auto_agent;
        local_agent.provider_id = "lm-studio".into();
        local_agent.model = "fixture-model".into();
        let (picked, model) = core.resolve_turn_provider(&local_agent, &plan).unwrap();
        assert_eq!(picked.id, "lm-studio");
        assert_eq!(model, "fixture-model");
    }
}
