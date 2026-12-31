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

/// Lightweight lexical-only fallback used solely for pre-turn provider hints or
/// when the configured AI interpreter cannot be reached. Primary interpretation
/// and planning run through `plan::intention_prompt` + `plan::planning_prompt`.
fn analyze_intent_fallback(message: &str) -> IntentScores {
    let lower = message.to_lowercase();

    let mut research = lexical_score(
        &lower,
        &[
            ("pesquis", 0.55), ("busca", 0.45), ("compar", 0.45), ("preço", 0.45),
            ("preco", 0.45), ("notícia", 0.45), ("noticia", 0.45), ("search", 0.55),
            ("research", 0.55), ("compare", 0.45), ("price", 0.45), ("news", 0.45),
            ("site", 0.3), ("link", 0.25), ("fonte", 0.35), ("api gratuita", 0.45),
            ("free api", 0.45), ("documentação", 0.45), ("documentation", 0.45),
        ],
    );

    let mut files = lexical_score(
        &lower,
        &[
            ("pdf", 0.55), ("arquivo", 0.5), ("pasta", 0.45), ("documento", 0.45),
            ("relatório", 0.45), ("relatorio", 0.45), ("salve", 0.45), ("salvar", 0.45),
            ("planilha", 0.45), ("mova", 0.45), ("mover", 0.45), ("file", 0.5),
            ("folder", 0.45), ("document", 0.45), ("report", 0.45), ("save", 0.45),
            ("export", 0.45), ("move ", 0.45),
        ],
    );

    let mut routines = lexical_score(
        &lower,
        &[
            ("todos os dias", 0.65), ("todo dia", 0.6), ("rotina", 0.55), ("agende", 0.55),
            ("agendar", 0.55), ("lembrete", 0.5), ("semanal", 0.45), ("every day", 0.65),
            ("daily", 0.55), ("schedule", 0.55), ("routine", 0.55), ("remind", 0.5),
            ("automação", 0.55), ("automacao", 0.55), ("automation", 0.55),
            ("toda manhã", 0.55), ("every morning", 0.55), ("monitor", 0.45),
        ],
    );

    let mut coding = lexical_score(
        &lower,
        &[
            ("código", 0.55), ("codigo", 0.55), ("script", 0.5), ("bug", 0.55),
            ("erro", 0.35), ("terminal", 0.5), ("comando", 0.45), ("programa", 0.45),
            ("app", 0.25), ("code", 0.55), ("debug", 0.55), ("run ", 0.45),
            ("node ", 0.45), ("python", 0.5), ("cargo", 0.5), ("npm ", 0.45),
            ("github", 0.45), ("branch", 0.45), ("pull request", 0.55), ("teste", 0.45),
            ("test", 0.45),
        ],
    );
    if lower
        .split_whitespace()
        .any(|w| w.trim_matches(|c: char| !c.is_alphanumeric()) == "pr")
    {
        coding += 0.45;
    }

    let mut writing = lexical_score(
        &lower,
        &[
            ("escrev", 0.5), ("texto", 0.45), ("e-mail", 0.55), ("email", 0.55),
            ("gmail", 0.5), ("mensagem", 0.45), ("post", 0.35), ("roteiro", 0.45),
            ("resumo", 0.45), ("telegram", 0.45), ("discord", 0.45), ("write", 0.5),
            ("draft", 0.55), ("summary", 0.45), ("message", 0.45), ("rascunho", 0.5),
        ],
    );

    let mut planning = lexical_score(
        &lower,
        &[
            ("organiz", 0.5), ("planej", 0.55), ("semana", 0.35), ("dia", 0.15),
            ("viagem", 0.45), ("estud", 0.45), ("meta", 0.45), ("prioridade", 0.5),
            ("plan", 0.45), ("organize", 0.5), ("week", 0.35), ("trip", 0.45),
            ("study", 0.45),
        ],
    );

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

fn default_steps_for_domain(domain: &str) -> Vec<PlanStep> {
    let step = |id: &str, pt: &str, en: &str| PlanStep {
        id: id.into(),
        label_pt: pt.into(),
        label_en: en.into(),
        status: "pending".into(),
        detail: String::new(),
    };
    match domain {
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
    }
}

fn headline_and_state(domain: &str, helpers: &[HelperSpec]) -> (String, String, &'static str) {
    let (headline_pt, headline_en) = if helpers.len() > 1 {
        let names = format!("{} e {}", helpers[0].name, helpers[1].name);
        let names_en = format!("{} & {}", helpers[0].name, helpers[1].name);
        (
            format!("Coordenando {names} para você"),
            format!("Coordinating {names_en} for you"),
        )
    } else {
        match domain {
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
        match domain {
            "research" => "researching",
            "coding" => "coding",
            "planning" | "routines" => "thinking",
            _ => "idle",
        }
    };
    (headline_pt, headline_en, companion_state)
}

/// Primary AI-driven coordinator plan builder backed by `plan::Intention` and
/// optionally a validated `plan::Plan`.
pub(crate) fn plan_from_intention(
    intention: &super::plan::Intention,
    ai_plan: Option<&super::plan::Plan>,
) -> CoordinationPlan {
    let mut capabilities = Vec::new();
    let mut helpers = Vec::new();

    match intention.domain.as_str() {
        "research" => {
            push_unique_cap(&mut capabilities, "web");
            push_unique_helper(&mut helpers, helper_lumi());
        }
        "files" => {
            push_unique_cap(&mut capabilities, "files");
            push_unique_helper(&mut helpers, helper_pip());
        }
        "routines" => {
            push_unique_cap(&mut capabilities, "routines");
            push_unique_helper(&mut helpers, helper_orbit());
        }
        "coding" => {
            push_unique_cap(&mut capabilities, "code");
            push_unique_helper(&mut helpers, helper_byte());
        }
        "writing" => {
            push_unique_cap(&mut capabilities, "writing");
            push_unique_helper(&mut helpers, helper_mia());
        }
        "planning" => {
            push_unique_cap(&mut capabilities, "planning");
            push_unique_helper(&mut helpers, helper_nubi());
        }
        _ => {}
    }

    for req in &intention.requirements {
        match req.kind {
            super::plan::RequirementKind::WebSource
            | super::plan::RequirementKind::BrowserAction => {
                push_unique_cap(&mut capabilities, "web");
                push_unique_helper(&mut helpers, helper_lumi());
            }
            super::plan::RequirementKind::FileWritten
            | super::plan::RequirementKind::PdfCreated
            | super::plan::RequirementKind::FileMoved
            | super::plan::RequirementKind::DirCreated
            | super::plan::RequirementKind::FileDeleted => {
                push_unique_cap(&mut capabilities, "files");
                push_unique_helper(&mut helpers, helper_pip());
            }
            super::plan::RequirementKind::CommandRan
            | super::plan::RequirementKind::GitHubBranch
            | super::plan::RequirementKind::GitHubPr
            | super::plan::RequirementKind::GitHubIssue => {
                push_unique_cap(&mut capabilities, "code");
                push_unique_helper(&mut helpers, helper_byte());
            }
            super::plan::RequirementKind::ScheduleCreated
            | super::plan::RequirementKind::WorkflowDrafted
            | super::plan::RequirementKind::CalendarEvent => {
                push_unique_cap(&mut capabilities, "routines");
                push_unique_helper(&mut helpers, helper_orbit());
            }
            super::plan::RequirementKind::GmailDraft
            | super::plan::RequirementKind::GmailReply
            | super::plan::RequirementKind::GmailSend
            | super::plan::RequirementKind::TelegramSend
            | super::plan::RequirementKind::DiscordSend => {
                push_unique_cap(&mut capabilities, "writing");
                push_unique_helper(&mut helpers, helper_mia());
            }
            super::plan::RequirementKind::MemoryRecorded
            | super::plan::RequirementKind::TeamCreated => {
                push_unique_cap(&mut capabilities, "memory");
                push_unique_helper(&mut helpers, helper_nubi());
            }
            super::plan::RequirementKind::ProjectIntegrated => {
                push_unique_cap(&mut capabilities, "code");
                push_unique_cap(&mut capabilities, "files");
                push_unique_helper(&mut helpers, helper_byte());
                push_unique_helper(&mut helpers, helper_pip());
            }
        }
    }

    if capabilities.is_empty() {
        capabilities.push("chat".into());
        capabilities.push("memory".into());
        helpers.push(helper_nubi());
    }

    let final_domain = if VALID_DOMAIN_LIST.contains(&intention.domain.as_str()) {
        intention.domain.as_str()
    } else {
        "general"
    };
    let purpose = if final_domain == "coding" || capabilities.iter().any(|c| c == "code") {
        "coding_tools"
    } else if final_domain == "writing" || capabilities.iter().any(|c| c == "writing") {
        "creative"
    } else {
        "daily_fast"
    };
    let (headline_pt, headline_en, companion_state) = headline_and_state(final_domain, &helpers);

    let steps = match ai_plan {
        Some(plan) if !plan.steps.is_empty() => plan
            .steps
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let label = if s.purpose.trim().is_empty() {
                    s.action.clone()
                } else {
                    s.purpose.clone()
                };
                PlanStep {
                    id: format!("step-{}", i + 1),
                    label_pt: label.clone(),
                    label_en: label,
                    status: "pending".into(),
                    detail: s.action.clone(),
                }
            })
            .collect(),
        _ => default_steps_for_domain(final_domain),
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

const VALID_DOMAIN_LIST: &[&str] = &[
    "research", "files", "coding", "routines", "writing", "planning", "general",
];

/// Explicit lightweight fallback for pre-turn provider selection and UI display
/// before the AI interpreter runs (or when no provider is reachable). Uses no
/// hash embeddings.
pub fn plan_request(message: &str) -> CoordinationPlan {
    let scores = analyze_intent_fallback(message);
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

    let (headline_pt, headline_en, companion_state) = headline_and_state(final_domain, &helpers);
    let steps = default_steps_for_domain(final_domain);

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

fn is_verified_ready(p: &ProviderConfig) -> bool {
    p.enabled && p.last_status == "ready" && !p.default_model.trim().is_empty()
}

impl NubiCore {
    /// Resolves the provider/model using a default general plan.
    pub fn resolve_agent_provider(
        &self,
        agent: &AgentProfile,
    ) -> NubiResult<(ProviderConfig, String)> {
        self.resolve_turn_provider(agent, &plan_request(""))
    }

    /// Resolves the provider/model for the current turn without silently switching
    /// away from an explicit provider or picking unverified/paid models behind the user's back.
    pub fn resolve_turn_provider(
        &self,
        agent: &AgentProfile,
        _plan: &CoordinationPlan,
    ) -> NubiResult<(ProviderConfig, String)> {
        let providers = self.db.list_providers(|k| self.vault.has_secret(k))?;

        if agent.provider_id != "auto" {
            let configured = providers
                .iter()
                .find(|p| p.id == agent.provider_id)
                .ok_or_else(|| {
                    NubiError::Provider(format!(
                        "Configured provider '{}' was not found. Select a valid provider in AI Providers.",
                        agent.provider_id
                    ))
                })?;
            if !configured.enabled {
                return Err(NubiError::Provider(format!(
                    "{} is disabled. Enable it or choose another provider in AI Providers.",
                    configured.display_name
                )));
            }
            match configured.last_status.as_str() {
                "billing_required" => {
                    return Err(NubiError::Provider(format!(
                        "{} requires credits or billing (HTTP 402). Pick a free or available model, or add credits in AI Providers.",
                        configured.display_name
                    )));
                }
                "blocked" => {
                    return Err(NubiError::Provider(format!(
                        "The configured model on {} is blocked or unavailable for this account (HTTP 403). Choose an allowed model in AI Providers.",
                        configured.display_name
                    )));
                }
                "offline" => {
                    return Err(NubiError::Provider(format!(
                        "{} is offline. Check the local server or connection in AI Providers (Nubi will not switch providers silently).",
                        configured.display_name
                    )));
                }
                "needs_auth" => {
                    return Err(NubiError::Provider(format!(
                        "{} needs valid authentication. Check your API key or CLI login in AI Providers.",
                        configured.display_name
                    )));
                }
                "installed" => {
                    return Err(NubiError::Provider(format!(
                        "{} is installed, but login and functional inference have not been verified yet. Run Test Conversation in AI Providers.",
                        configured.display_name
                    )));
                }
                "authenticated" => {
                    return Err(NubiError::Provider(format!(
                        "{} is authenticated, but model access and functional inference have not been verified yet. Run Test Conversation in AI Providers before using it.",
                        configured.display_name
                    )));
                }
                "model_unavailable" => {
                    return Err(NubiError::Provider(format!(
                        "The configured model on {} is not available in its model catalog. Refresh models and choose an available model in AI Providers.",
                        configured.display_name
                    )));
                }
                _ => {}
            }
            if configured.auth_mode == "api_key" && !configured.has_secret {
                return Err(NubiError::Provider(format!(
                    "{} needs an API key. Add one in AI Providers.",
                    configured.display_name
                )));
            }
            let effective_model = if agent.inherit_provider_model || agent.model.trim().is_empty() {
                configured.default_model.trim().to_string()
            } else {
                agent.model.trim().to_string()
            };
            if effective_model.is_empty() {
                return Err(NubiError::Provider(format!(
                    "No model is configured for {}. Choose a model in AI Providers.",
                    configured.display_name
                )));
            }
            return Ok((configured.clone(), effective_model));
        }

        // Auto mode: honor explicit default_provider_id first if it is verified ready.
        if let Some(default_id) = self.db.get_setting("default_provider_id").ok().flatten() {
            if let Some(preferred) = providers
                .iter()
                .find(|p| p.id == default_id && is_verified_ready(p))
            {
                return Ok((preferred.clone(), preferred.default_model.trim().to_string()));
            }
        }

        // Next prefer free local runtimes that are genuinely verified ready.
        if let Some(local) = providers
            .iter()
            .find(|p| p.auth_mode == "local_no_auth" && is_verified_ready(p))
        {
            return Ok((local.clone(), local.default_model.trim().to_string()));
        }

        // Finally fall back only to a provider explicitly verified ready by the user.
        if let Some(ready) = providers.iter().find(|p| is_verified_ready(p)) {
            return Ok((ready.clone(), ready.default_model.trim().to_string()));
        }

        Err(NubiError::Provider(
            "No AI connection is ready yet. Connect and verify an AI provider in AI Providers or Quick Connect.".into(),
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
            model: if agent.inherit_provider_model {
                String::new()
            } else {
                agent.model.clone()
            },
            inherit_provider_model: Some(agent.inherit_provider_model),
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
    fn plans_from_ai_intention_and_validated_steps() {
        let intention = crate::orchestrator::plan::parse_intention(
            r#"{"work":true,"domain":"research","objective":"Check docs and write summary","requirements":[
                {"id":"w","code":"web_source","detail":"https://example.org/docs"},
                {"id":"f","code":"write_file","detail":"summary.md"}]}"#,
        )
        .unwrap();
        let ai_plan = crate::orchestrator::plan::Plan {
            steps: vec![
                crate::orchestrator::plan::PlannedStep {
                    action: "intelligent_navigate".into(),
                    purpose: "Read official docs".into(),
                    satisfies: vec!["w".into()],
                },
                crate::orchestrator::plan::PlannedStep {
                    action: "write_file".into(),
                    purpose: "Save summary.md".into(),
                    satisfies: vec!["f".into()],
                },
            ],
        };
        let coord = plan_from_intention(&intention, Some(&ai_plan));
        assert_eq!(coord.domain, "research");
        assert_eq!(coord.companion_state, "collaborating");
        assert_eq!(coord.helpers.len(), 2);
        assert_eq!(coord.helpers[0].name, "Lumi");
        assert_eq!(coord.helpers[1].name, "Pip");
        assert_eq!(coord.steps.len(), 2);
        assert_eq!(coord.steps[0].label_pt, "Read official docs");
        assert_eq!(coord.steps[0].detail, "intelligent_navigate");
    }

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
    fn resolves_auto_provider_and_never_silently_fails_over_explicit_provider() {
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
        core.vault.set_secret("provider:gemini", "test-key").unwrap();
        core.db.update_provider_health("gemini", "ready").unwrap();

        let mut auto_agent = core.db.test_agent(&core.workspaces);
        auto_agent.provider_id = "auto".into();
        auto_agent.model.clear();
        auto_agent.inherit_provider_model = true;
        let plan = plan_request("Pesquise sobre café especial");
        let (picked, model) = core.resolve_turn_provider(&auto_agent, &plan).unwrap();
        assert_eq!(picked.id, "gemini");
        assert_eq!(model, "gemini-2.5-flash");

        // Explicit offline provider MUST return an explicit error instead of silently using gemini.
        core.db.update_provider_health("ollama", "offline").unwrap();
        let mut offline_agent = auto_agent.clone();
        offline_agent.provider_id = "ollama".into();
        let offline_err = core.resolve_turn_provider(&offline_agent, &plan).unwrap_err();
        assert!(offline_err.to_string().contains("offline"));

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
        local_agent.inherit_provider_model = true;
        local_agent.model = "stale-model".into();
        let (picked, model) = core.resolve_turn_provider(&local_agent, &plan).unwrap();
        assert_eq!(picked.id, "lm-studio");
        assert_eq!(model, "fixture-model");

        // Explicit custom model overrides provider default.
        local_agent.inherit_provider_model = false;
        local_agent.model = "custom-pinned-model".into();
        let (picked, model) = core.resolve_turn_provider(&local_agent, &plan).unwrap();
        assert_eq!(picked.id, "lm-studio");
        assert_eq!(model, "custom-pinned-model");
    }
}
