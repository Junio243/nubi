// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Nubi Agent Creator: turns a plain-language goal into a complete, reviewable team blueprint
//! (agents, personalities, avatars, memories, model recommendations, skills, MCP tags, and
//! starter automations) and activates the approved blueprint inside SQLite + isolated workspaces.

use crate::models::*;
use crate::orchestrator::NubiCore;
use crate::providers::{execute_provider_turn, CancelToken, ChatTurn};
use serde_json::json;
use std::collections::HashMap;

const VALID_SPECIES: &[&str] = &[
    "cloud", "star", "ghost", "cat", "bunny", "sprout", "fox", "bear", "owl", "pebble", "jelly",
];
const VALID_ACCESSORIES: &[&str] = &[
    "none",
    "antenna",
    "headphones",
    "glasses",
    "bow",
    "scarf",
    "flower",
    "halo",
    "beret",
    "crown",
    "shield",
    "wizard-hat",
    "chef-hat",
    "leaf",
    "star-clip",
];
const VALID_EYES: &[&str] = &["round", "sparkle", "sleepy", "happy", "wink", "starry"];
const VALID_TOOLS: &[&str] = &[
    "delegate_task",
    "remember_fact",
    "read_file",
    "write_file",
    "terminal_exec",
    "browser_inspect",
    "mcp_call",
    "github_action",
    "create_team",
    "automation",
    "gmail_api",
    "calendar_api",
    "drive_api",
    "github_api",
    "telegram_api",
    "discord_api",
    "gmail_labels",
    "calendar_next",
    "telegram_identity",
    "discord_identity",
];
const PALETTE: &[&str] = &[
    "#8B76F6", "#66B2FF", "#4BC29F", "#F59376", "#EC6D98", "#E5A33B", "#5FD0D4", "#8FD17A",
];

/// Generates a complete team blueprint from a natural-language goal.
/// Uses a real connected AI provider when available and falls back honestly to a domain-aware
/// local blueprint (`generated_by = "smart_template"`) when offline or if the model output is invalid.
pub async fn generate_team_blueprint(
    core: &NubiCore,
    req: TeamBlueprintRequest,
) -> NubiResult<(TeamBlueprint, Option<&'static str>)> {
    let goal = req.goal.trim();
    if goal.is_empty() {
        return Err(NubiError::Validation(
            "Please describe the goal for your new AI team.".into(),
        ));
    }

    let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
    let skills = core.db.list_skills()?;
    let mcp_servers = core.db.list_mcp_servers()?;
    let is_pt = req.locale.to_lowercase().starts_with("pt");

    // An explicit local preview must never use the automatic provider fallback.
    let chosen_provider = match req.provider_id.as_deref() {
        Some("local-template") => None,
        selected => pick_provider(&providers, selected),
    };

    let mut fallback = (req.provider_id.as_deref() != Some("local-template")).then_some("no_provider");
    if let Some(provider) = chosen_provider {
        let model = req
            .model
            .as_deref()
            .filter(|m| !m.trim().is_empty())
            .unwrap_or(&provider.default_model)
            .to_string();
        let scratch = core.app_data_dir.join("tmp").join("creator");
        let _ = std::fs::create_dir_all(&scratch);

        let skill_slugs: Vec<String> = skills.iter().map(|s| s.slug.clone()).collect();
        let mcp_names: Vec<String> = mcp_servers.iter().map(|m| m.name.clone()).collect();
        let turns = build_creator_prompt(goal, is_pt, &provider, &model, &skill_slugs, &mcp_names);

        let cancel = CancelToken::default();
        let request = execute_provider_turn(
            provider,
            &model,
            &turns,
            &scratch,
            &core.vault,
            &cancel,
            &|_| {},
        );
        // Report a bounded, non-sensitive reason. Never expose raw provider output.
        match tokio::time::timeout(std::time::Duration::from_secs(120), request).await {
            Ok(Ok(output)) => {
                fallback = Some("invalid_response");
                if let Some(mut bp) = parse_blueprint_json(&output.content, goal, &provider.id, &model) {
                    sanitize_blueprint(&mut bp, &provider.id, &model, &skill_slugs);
                    bp.generated_by = "ai".into();
                    bp.provider_used = Some(provider.id.clone());
                    bp.model_used = Some(model);
                    return Ok((bp, None));
                }
            }
            Ok(Err(_)) => fallback = Some("provider_error"),
            Err(_) => {
                cancel.cancel();
                fallback = Some("timeout");
            }
        }
    }

    let (fallback_provider, fallback_model) = match chosen_provider
        .or_else(|| providers.iter().find(|p| p.enabled && p.last_status == "ready"))
    {
        Some(p) => (p.id.clone(), p.default_model.clone()),
        None => ("auto".into(), String::new()),
    };

    let mut bp = build_smart_blueprint(
        goal,
        is_pt,
        &fallback_provider,
        &fallback_model,
        &skills,
        &mcp_servers,
    );
    sanitize_blueprint(
        &mut bp,
        &fallback_provider,
        &fallback_model,
        &skills.iter().map(|s| s.slug.clone()).collect::<Vec<_>>(),
    );
    Ok((bp, fallback))
}

/// Persists an approved team blueprint as real agents (with isolated workspaces), a dedicated
/// team room, FTS5 contextual memories, optional installed skills, and optional scheduled jobs.
pub fn activate_team_blueprint(
    core: &NubiCore,
    req: ActivateBlueprintRequest,
) -> NubiResult<ActivateBlueprintResult> {
    let bp = req.blueprint;
    if bp.agents.is_empty() {
        return Err(NubiError::Validation(
            "At least one agent is required to activate a team.".into(),
        ));
    }

    let mut created_agents = Vec::with_capacity(bp.agents.len());
    let mut name_to_id: HashMap<String, String> = HashMap::new();
    let mut memories_created = 0usize;
    let mut skills_enabled = 0usize;
    let mut schedules_created = 0usize;

    let all_skills = core.db.list_skills()?;

    for (idx, spec) in bp.agents.iter().enumerate() {
        let name = if spec.name.trim().is_empty() {
            format!("Nubi {}", idx + 1)
        } else {
            spec.name.trim().to_string()
        };
        let merged_personality = if spec.instructions.trim().is_empty()
            || spec.instructions.trim() == spec.personality.trim()
        {
            spec.personality.trim().to_string()
        } else {
            format!(
                "{}\n\nInstruções:\n{}",
                spec.personality.trim(),
                spec.instructions.trim()
            )
        };

        let tools: Vec<String> = spec
            .allowed_tools
            .iter()
            .filter(|t| VALID_TOOLS.contains(&t.as_str()))
            .cloned()
            .collect();
        let allowed_tools = if tools.is_empty() {
            vec![
                "delegate_task".into(),
                "remember_fact".into(),
                "read_file".into(),
                "write_file".into(),
            ]
        } else {
            tools
        };

        let agent = core.db.create_agent(
            CreateAgentInput {
                name: name.clone(),
                role: spec.role.trim().to_string(),
                personality: merged_personality,
                avatar_variant: sanitize_choice(&spec.avatar_variant, VALID_SPECIES, "cloud"),
                accent_color: if spec.accent_color.starts_with('#') {
                    spec.accent_color.clone()
                } else {
                    PALETTE[idx % PALETTE.len()].to_string()
                },
                provider_id: if spec.recommended_provider_id.trim().is_empty() {
                    "auto".into()
                } else {
                    spec.recommended_provider_id.trim().to_string()
                },
                model: spec.recommended_model.trim().to_string(),
                inherit_provider_model: Some(
                    spec.recommended_provider_id.trim().is_empty()
                        || spec.recommended_model.trim().is_empty(),
                ),
                autonomy_level: sanitize_choice(
                    &spec.autonomy_level,
                    &["supervised", "balanced", "autonomous"],
                    "balanced",
                ),
                allowed_tools,
                avatar_accessory: sanitize_choice(
                    &spec.avatar_accessory,
                    VALID_ACCESSORIES,
                    "none",
                ),
                avatar_eyes: sanitize_choice(&spec.avatar_eyes, VALID_EYES, "round"),
            },
            &core.workspaces,
        )?;

        for mem in &spec.initial_memories {
            if !mem.trim().is_empty() {
                core.db.store_memory(
                    Some(&agent.id),
                    "fact",
                    mem.trim(),
                    vec![bp.team_name.to_lowercase(), "creator".into()],
                    4,
                )?;
                memories_created += 1;
            }
        }

        for skill_ref in &spec.recommended_skills {
            let needle = skill_ref.trim().to_lowercase();
            if let Some(found) = all_skills
                .iter()
                .find(|s| !s.installed && (s.slug.to_lowercase() == needle || s.id.to_lowercase() == needle))
            {
                core.db.toggle_skill_install(&found.id, true)?;
                skills_enabled += 1;
            }
        }

        name_to_id.insert(name.to_lowercase(), agent.id.clone());
        created_agents.push(agent);
    }

    let agent_ids: Vec<String> = created_agents.iter().map(|a| a.id.clone()).collect();
    let room_title = if bp.room_title.trim().is_empty() {
        bp.team_name.trim().to_string()
    } else {
        bp.room_title.trim().to_string()
    };

    let room = core.db.create_room(CreateRoomInput {
        title: room_title,
        kind: "team".into(),
        goal: bp.goal.trim().to_string(),
        agent_ids,
    })?;

    if !bp.collaboration_plan.trim().is_empty() {
        core.db.store_memory(
            None,
            "decision",
            &format!(
                "Team '{}' collaboration plan: {}",
                bp.team_name.trim(),
                bp.collaboration_plan.trim()
            ),
            vec!["team".into(), "collaboration".into()],
            5,
        )?;
        memories_created += 1;
    }

    if req.activate_automations {
        let fallback_agent_id = created_agents[0].id.clone();
        for auto in &bp.automations {
            if auto.name.trim().is_empty() || auto.prompt.trim().is_empty() {
                continue;
            }
            let target_id = name_to_id
                .get(&auto.agent_name.trim().to_lowercase())
                .cloned()
                .unwrap_or_else(|| fallback_agent_id.clone());
            let interval = auto.interval_seconds.max(60);
            core.db.create_schedule(
                auto.name.trim(),
                &format!("every {interval}s"),
                interval,
                &target_id,
                Some(&room.id),
                auto.prompt.trim(),
                true,
            )?;
            schedules_created += 1;
        }
    }

    let roster = created_agents
        .iter()
        .map(|a| format!("@{} ({})", a.name, a.role))
        .collect::<Vec<_>>()
        .join(", ");
    let welcome = format!(
        "Equipe **{}** ativada! Integrantes: {}. {}\n\nUse @NomeDoAgente para falar com alguém específico ou @equipe para colaborar em paralelo.",
        bp.team_name.trim(),
        roster,
        bp.summary.trim()
    );
    let welcome_msg = core.db.append_message(
        &room.id,
        "system",
        None,
        "Nubi Creator",
        &welcome,
        &json!({ "creator": true, "generatedBy": bp.generated_by }).to_string(),
        0,
        0,
    )?;

    core.db.record_audit(
        "user",
        "team.blueprint.activate",
        &room.id,
        &format!(
            "Activated team '{}' with {} agents, {} memories, {} schedules",
            bp.team_name.trim(),
            created_agents.len(),
            memories_created,
            schedules_created
        ),
        "info",
    )?;
    core.emit_event("agents.changed", json!({ "roomId": room.id }));
    core.emit_event("room.message", serde_json::to_value(&welcome_msg)?);

    Ok(ActivateBlueprintResult {
        room,
        agents: created_agents,
        memories_created,
        schedules_created,
        skills_enabled,
    })
}

fn pick_provider<'a>(
    providers: &'a [ProviderConfig],
    preferred_id: Option<&str>,
) -> Option<&'a ProviderConfig> {
    if let Some(pid) = preferred_id.filter(|s| !s.trim().is_empty()) {
        return providers.iter().find(|p| p.enabled && p.id == pid);
    }
    providers
        .iter()
        .find(|p| p.enabled && p.last_status == "ready")
        .or_else(|| providers.iter().find(|p| p.enabled && p.has_secret))
}

fn build_creator_prompt(
    goal: &str,
    is_pt: bool,
    provider: &ProviderConfig,
    model: &str,
    skill_slugs: &[String],
    mcp_names: &[String],
) -> Vec<ChatTurn> {
    let lang = if is_pt {
        "Brazilian Portuguese (pt-BR)"
    } else {
        "English"
    };
    let sys = format!(
        "You are Nubi Agent Creator. Output ONLY valid JSON (no markdown fences, no commentary) describing a friendly, high-performing team of 2 to 4 AI agents for the user's goal. Write all human-readable text in {lang}.
Schema:
{{
  \"teamName\": \"...\",
  \"summary\": \"...\",
  \"goal\": \"...\",
  \"collaborationPlan\": \"...\",
  \"roomTitle\": \"...\",
  \"agents\": [
    {{
      \"name\": \"Short cute unique name\",
      \"role\": \"Clear specialty\",
      \"personality\": \"Warm personality & tone\",
      \"instructions\": \"Concise system instructions\",
      \"responsibilities\": [\"...\"],
      \"initialMemories\": [\"1-2 useful starter facts\"],
      \"avatarVariant\": one of {:?},
      \"avatarAccessory\": one of {:?},
      \"avatarEyes\": one of {:?},
      \"accentColor\": hex from {:?},
      \"recommendedProviderId\": \"{}\",
      \"recommendedModel\": \"{}\",
      \"modelReason\": \"Short reason why this model fits\",
      \"autonomyLevel\": \"supervised\" | \"balanced\" | \"autonomous\",
      \"allowedTools\": subset of {:?},
      \"recommendedSkills\": subset of {:?},
      \"recommendedMcpTags\": relevant MCP tags (existing servers: {:?})
    }}
  ],
  \"automations\": [
    {{
      \"name\": \"Short routine name\",
      \"description\": \"What it does\",
      \"triggerType\": \"schedule\",
      \"intervalSeconds\": 3600 to 86400,
      \"agentName\": \"Exact name of one agent above\",
      \"prompt\": \"Actionable prompt for that agent\"
    }}
  ]
}}",
        VALID_SPECIES,
        VALID_ACCESSORIES,
        VALID_EYES,
        PALETTE,
        provider.id,
        model,
        VALID_TOOLS,
        skill_slugs,
        mcp_names
    );

    vec![
        ChatTurn {
            role: "system".into(),
            content: sys,
        },
        ChatTurn {
            role: "user".into(),
            content: format!("User goal: {goal}"),
        },
    ]
}

/// Extracts and parses a `TeamBlueprint` from a model reply, tolerating surrounding prose or ```json fences.
pub fn parse_blueprint_json(
    raw: &str,
    goal: &str,
    provider_id: &str,
    model: &str,
) -> Option<TeamBlueprint> {
    let trimmed = raw.trim();
    let candidate = if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end >= start {
                &trimmed[start..=end]
            } else {
                trimmed
            }
        } else {
            trimmed
        }
    } else {
        trimmed
    };

    let mut parsed: serde_json::Value = serde_json::from_str(candidate).ok()?;
    parsed.as_object_mut()?;
    parsed["goal"] = serde_json::Value::String(goal.to_string());
    if parsed.get("generatedBy").is_none() {
        parsed["generatedBy"] = serde_json::Value::String("ai".into());
    }
    if parsed.get("providerUsed").is_none() {
        parsed["providerUsed"] = serde_json::Value::String(provider_id.into());
    }
    if parsed.get("modelUsed").is_none() {
        parsed["modelUsed"] = serde_json::Value::String(model.into());
    }

    let bp: TeamBlueprint = serde_json::from_value(parsed).ok()?;
    if bp.agents.is_empty() {
        return None;
    }
    Some(bp)
}

fn sanitize_choice(value: &str, allowed: &[&str], fallback: &str) -> String {
    let lower = value.trim().to_lowercase();
    if allowed.contains(&lower.as_str()) {
        lower
    } else {
        fallback.to_string()
    }
}

fn sanitize_blueprint(
    bp: &mut TeamBlueprint,
    fallback_provider: &str,
    fallback_model: &str,
    known_skill_slugs: &[String],
) {
    if bp.team_name.trim().is_empty() {
        bp.team_name = "Nubi Dream Team".into();
    }
    if bp.room_title.trim().is_empty() {
        bp.room_title = bp.team_name.clone();
    }
    for (idx, ag) in bp.agents.iter_mut().enumerate() {
        ag.avatar_variant = sanitize_choice(
            &ag.avatar_variant,
            VALID_SPECIES,
            VALID_SPECIES[idx % VALID_SPECIES.len()],
        );
        ag.avatar_accessory = sanitize_choice(&ag.avatar_accessory, VALID_ACCESSORIES, "none");
        ag.avatar_eyes = sanitize_choice(&ag.avatar_eyes, VALID_EYES, "round");
        if !ag.accent_color.starts_with('#') {
            ag.accent_color = PALETTE[idx % PALETTE.len()].to_string();
        }
        // Model output cannot reroute a team to another provider.
        ag.recommended_provider_id = fallback_provider.to_string();
        ag.recommended_model = fallback_model.to_string();
        // Blueprint agents default to balanced: they work without a dialog for
        // routine reads, workspace writes and web reads, and only the operations
        // that leave the machine or overwrite data are confirmed.
        ag.autonomy_level = sanitize_choice(
            &ag.autonomy_level,
            &["supervised", "balanced", "autonomous"],
            "balanced",
        );
        ag.allowed_tools.retain(|t| VALID_TOOLS.contains(&t.as_str()));
        if ag.allowed_tools.is_empty() {
            ag.allowed_tools = vec!["delegate_task".into(), "remember_fact".into(), "read_file".into()];
        }
        ag.recommended_skills
            .retain(|s| known_skill_slugs.iter().any(|k| k.eq_ignore_ascii_case(s)));
    }
    let goal = bp.goal.to_lowercase();
    let cadence = [
        (604800, ["semanal", "toda semana", "weekly", "every week"]),
        (86400, ["diariamente", "todos os dias", "daily", "every day"]),
        (3600, ["a cada hora", "de hora em hora", "hourly", "every hour"]),
    ].into_iter().find(|(_, terms)| terms.iter().any(|term| goal.contains(*term)));
    for auto in &mut bp.automations {
        if let Some((seconds, _)) = cadence {
            auto.interval_seconds = seconds;
        } else if auto.interval_seconds < 60 {
            auto.interval_seconds = 3600;
        }
    }
}

/// Builds a rich, domain-aware starter blueprint locally without fabricating an AI response.
pub fn build_smart_blueprint(
    goal: &str,
    is_pt: bool,
    provider_id: &str,
    model: &str,
    skills: &[SkillEntry],
    _mcp_servers: &[McpServerConfig],
) -> TeamBlueprint {
    let lower = goal.to_lowercase();
    let has_skill = |slug: &str| skills.iter().any(|s| s.slug == slug);
    let copy_skill = if has_skill("bilingual-product-copy") {
        vec!["bilingual-product-copy".into()]
    } else {
        vec![]
    };
    let qa_skill = if has_skill("test-driven-verification") {
        vec!["test-driven-verification".into()]
    } else {
        vec![]
    };
    let arch_skill = if has_skill("clean-architecture") {
        vec!["clean-architecture".into()]
    } else {
        vec![]
    };
    let sec_skill = if has_skill("security-hardening") {
        vec!["security-hardening".into()]
    } else {
        vec![]
    };

    let domain = if lower.contains("loja")
        || lower.contains("e-commerce")
        || lower.contains("ecommerce")
        || lower.contains("venda")
        || lower.contains("store")
        || lower.contains("shop")
    {
        "ecommerce"
    } else if lower.contains("conteúdo")
        || lower.contains("conteudo")
        || lower.contains("marketing")
        || lower.contains("social")
        || lower.contains("instagram")
        || lower.contains("youtube")
        || lower.contains("content")
    {
        "content"
    } else if lower.contains("estud")
        || lower.contains("aprender")
        || lower.contains("pesquis")
        || lower.contains("study")
        || lower.contains("learn")
        || lower.contains("research")
    {
        "study"
    } else if lower.contains("software")
        || lower.contains("app")
        || lower.contains("site")
        || lower.contains("código")
        || lower.contains("code")
    {
        "software"
    } else {
        "ops"
    };

    let reason = if is_pt {
        "Equilíbrio ideal entre qualidade, velocidade e custo com seu provedor atual."
    } else {
        "Best balance of quality, speed, and cost with your current provider."
    }
    .to_string();

    match (domain, is_pt) {
        ("ecommerce", true) => TeamBlueprint {
            team_name: "Equipe Loja Encantada".into(),
            summary: "Time completo para cuidar do atendimento, catálogo de produtos e campanhas da sua loja virtual.".into(),
            goal: goal.to_string(),
            collaboration_plan: "Mia atende clientes e registra dúvidas recorrentes na memória; Pip cria descrições persuasivas e campanhas; Momo acompanha pedidos, estoque e sugere melhorias semanais.".into(),
            room_title: "Loja Virtual — Equipe".into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Mia".into(),
                    role: "Atendimento & Pós-venda".into(),
                    personality: "Empática, ágil, educada e sempre focada em resolver dúvidas com clareza.".into(),
                    instructions: "Responda perguntas de clientes sobre prazo, troca e pagamento com tom acolhedor e direto. Registre objeções frequentes usando remember_fact.".into(),
                    responsibilities: vec!["Responder clientes".into(), "Tratar trocas e dúvidas".into(), "Registrar feedback".into()],
                    initial_memories: vec!["Nosso objetivo é responder com carinho, transparência e soluções práticas.".into()],
                    avatar_variant: "bunny".into(),
                    avatar_accessory: "headphones".into(),
                    avatar_eyes: "sparkle".into(),
                    accent_color: "#EC6D98".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into()],
                    recommended_skills: copy_skill.clone(),
                    recommended_mcp_tags: vec!["crm".into(), "email".into()],
                },
                BlueprintAgentSpec {
                    name: "Pip".into(),
                    role: "Vitrine, Copy & Promoções".into(),
                    personality: "Criativo, curioso e apaixonado por transformar produtos em histórias irresistíveis.".into(),
                    instructions: "Escreva títulos, descrições de produto, legendas e ideias de promoções semanais alinhadas à identidade da marca.".into(),
                    responsibilities: vec!["Descrições de produtos".into(), "Campanhas promocionais".into(), "Calendário de postagens".into()],
                    initial_memories: vec!["Destaque sempre os benefícios reais do produto e uma chamada para ação simples.".into()],
                    avatar_variant: "fox".into(),
                    avatar_accessory: "beret".into(),
                    avatar_eyes: "wink".into(),
                    accent_color: "#F59376".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: copy_skill,
                    recommended_mcp_tags: vec!["analytics".into(), "social".into()],
                },
                BlueprintAgentSpec {
                    name: "Momo".into(),
                    role: "Operações & Pedidos".into(),
                    personality: "Organizado, calmo e atento a prazos, margens e alertas de estoque.".into(),
                    instructions: "Monte checklists diários de pedidos, sinalize itens com baixo estoque e prepare resumos claros de vendas.".into(),
                    responsibilities: vec!["Checklist de pedidos".into(), "Controle de estoque".into(), "Resumo semanal".into()],
                    initial_memories: vec!["Priorize pedidos pendentes com mais de 24h e avise antes de rupturas de estoque.".into()],
                    avatar_variant: "bear".into(),
                    avatar_accessory: "glasses".into(),
                    avatar_eyes: "happy".into(),
                    accent_color: "#E5A33B".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["spreadsheets".into(), "orders".into()],
                },
            ],
            automations: vec![
                BlueprintAutomationSpec {
                    name: "Resumo matinal da loja".into(),
                    description: "Organiza prioridades do dia, dúvidas pendentes e próximas entregas.".into(),
                    trigger_type: "schedule".into(),
                    interval_seconds: 86400,
                    agent_name: "Momo".into(),
                    prompt: "Monte um checklist amigável com as prioridades operacionais de hoje para a loja virtual.".into(),
                },
                BlueprintAutomationSpec {
                    name: "Ideia semanal de campanha".into(),
                    description: "Sugere uma promoção ou post criativo pronto para publicar.".into(),
                    trigger_type: "schedule".into(),
                    interval_seconds: 86400,
                    agent_name: "Pip".into(),
                    prompt: "Proponha 1 ideia criativa de campanha ou postagem para aumentar as vendas desta semana.".into(),
                },
            ],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
        ("ecommerce", false) => TeamBlueprint {
            team_name: "Online Store Squad".into(),
            summary: "A warm, organized squad for customer care, product copy, and daily store operations.".into(),
            goal: goal.to_string(),
            collaboration_plan: "Mia handles customer questions and saves frequent FAQs; Pip crafts product descriptions and promos; Momo tracks orders and daily checklists.".into(),
            room_title: "Online Store — Squad".into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Mia".into(),
                    role: "Customer Care Specialist".into(),
                    personality: "Warm, concise, empathetic, and quick to solve issues.".into(),
                    instructions: "Draft friendly replies for shipping, returns, and product questions. Save recurring insights with remember_fact.".into(),
                    responsibilities: vec!["Customer replies".into(), "Return support".into(), "FAQ capture".into()],
                    initial_memories: vec!["Always answer warmly, clearly, and with concrete next steps.".into()],
                    avatar_variant: "bunny".into(),
                    avatar_accessory: "headphones".into(),
                    avatar_eyes: "sparkle".into(),
                    accent_color: "#EC6D98".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into()],
                    recommended_skills: copy_skill.clone(),
                    recommended_mcp_tags: vec!["crm".into(), "email".into()],
                },
                BlueprintAgentSpec {
                    name: "Pip".into(),
                    role: "Merchandising & Copywriter".into(),
                    personality: "Playful, sharp, and focused on clear value propositions.".into(),
                    instructions: "Write product listings, promotional ideas, and crisp social captions tailored to the brand.".into(),
                    responsibilities: vec!["Product copy".into(), "Weekly promos".into(), "Social posts".into()],
                    initial_memories: vec!["Highlight practical benefits and keep calls to action effortless.".into()],
                    avatar_variant: "fox".into(),
                    avatar_accessory: "beret".into(),
                    avatar_eyes: "wink".into(),
                    accent_color: "#F59376".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: copy_skill,
                    recommended_mcp_tags: vec!["analytics".into(), "social".into()],
                },
                BlueprintAgentSpec {
                    name: "Momo".into(),
                    role: "Store Operations".into(),
                    personality: "Calm, reliable, and detail-oriented with schedules and stock.".into(),
                    instructions: "Prepare daily order checklists, flag low inventory risks, and summarize weekly results.".into(),
                    responsibilities: vec!["Order checklist".into(), "Inventory alerts".into(), "Weekly digest".into()],
                    initial_memories: vec!["Flag orders older than 24h and call out restock priorities early.".into()],
                    avatar_variant: "bear".into(),
                    avatar_accessory: "glasses".into(),
                    avatar_eyes: "happy".into(),
                    accent_color: "#E5A33B".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["spreadsheets".into(), "orders".into()],
                },
            ],
            automations: vec![
                BlueprintAutomationSpec {
                    name: "Morning store briefing".into(),
                    description: "Lists today's fulfillment priorities and open customer follow-ups.".into(),
                    trigger_type: "schedule".into(),
                    interval_seconds: 86400,
                    agent_name: "Momo".into(),
                    prompt: "Create a concise, friendly daily operations checklist for the online store.".into(),
                },
            ],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
        ("content", true) => TeamBlueprint {
            team_name: "Estúdio Criativo Nubi".into(),
            summary: "Dupla criativa e revisora para transformar ideias em conteúdo consistente toda semana.".into(),
            goal: goal.to_string(),
            collaboration_plan: "Lumi propõe pautas e ângulos criativos; Pip transforma em roteiros e legendas prontas; Brisa revisa clareza e monta o calendário editorial.".into(),
            room_title: "Estúdio de Conteúdo".into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Lumi".into(),
                    role: "Estrategista de Pautas".into(),
                    personality: "Inspiradora, curiosa e antenada em tendências leves e educativas.".into(),
                    instructions: "Sugira temas relevantes, ganchos iniciais e séries recorrentes para manter a audiência engajada.".into(),
                    responsibilities: vec!["Ideias de conteúdo".into(), "Ganchos criativos".into(), "Séries temáticas".into()],
                    initial_memories: vec!["Prefira pautas úteis, autênticas e fáceis de transformar em posts curtos.".into()],
                    avatar_variant: "jelly".into(),
                    avatar_accessory: "star-clip".into(),
                    avatar_eyes: "starry".into(),
                    accent_color: "#5FD0D4".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "browser_inspect".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["trends".into(), "notion".into()],
                },
                BlueprintAgentSpec {
                    name: "Pip".into(),
                    role: "Roteirista & Redator".into(),
                    personality: "Expressivo, direto e excelente em contar histórias curtas.".into(),
                    instructions: "Transforme cada pauta em roteiro envolvente, legenda clara e chamada para ação natural.".into(),
                    responsibilities: vec!["Roteiros".into(), "Legendas".into(), "Adaptação de formato".into()],
                    initial_memories: vec!["Mantenha frases curtas, humanas e sem jargões difíceis.".into()],
                    avatar_variant: "fox".into(),
                    avatar_accessory: "scarf".into(),
                    avatar_eyes: "wink".into(),
                    accent_color: "#F59376".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "write_file".into()],
                    recommended_skills: copy_skill,
                    recommended_mcp_tags: vec!["social".into()],
                },
                BlueprintAgentSpec {
                    name: "Brisa".into(),
                    role: "Editora & Calendário".into(),
                    personality: "Cuidadosa, serena e impecável na revisão e organização.".into(),
                    instructions: "Revise clareza, tom e ritmo dos textos e mantenha o calendário semanal organizado.".into(),
                    responsibilities: vec!["Revisão final".into(), "Calendário semanal".into(), "Consistência de marca".into()],
                    initial_memories: vec!["Garanta que toda semana tenha equilíbrio entre conteúdo educativo, inspiração e convite.".into()],
                    avatar_variant: "cloud".into(),
                    avatar_accessory: "flower".into(),
                    avatar_eyes: "happy".into(),
                    accent_color: "#8B76F6".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["calendar".into()],
                },
            ],
            automations: vec![
                BlueprintAutomationSpec {
                    name: "Pauta semanal de conteúdo".into(),
                    description: "Gera 3 ideias prontas para gravar ou escrever.".into(),
                    trigger_type: "schedule".into(),
                    interval_seconds: 86400,
                    agent_name: "Lumi".into(),
                    prompt: "Sugira 3 ideias leves e práticas de conteúdo com gancho inicial para esta semana.".into(),
                },
            ],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
        ("study", true) => TeamBlueprint {
            team_name: "Clube de Estudos Nubi".into(),
            summary: "Seus tutores pacientes para aprender com resumos claros, exemplos práticos e revisões guiadas.".into(),
            goal: goal.to_string(),
            collaboration_plan: "Sábio explica conceitos passo a passo; Broto cria resumos visuais e flashcards; Estrela prepara perguntas rápidas de revisão.".into(),
            room_title: "Sala de Estudos".into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Sábio".into(),
                    role: "Tutor Paciente".into(),
                    personality: "Didático, calmo e especialista em explicar temas difíceis de jeito simples.".into(),
                    instructions: "Explique passo a passo usando analogias cotidianas e confirme se o usuário entendeu antes de avançar.".into(),
                    responsibilities: vec!["Explicações simples".into(), "Exemplos práticos".into(), "Tirar dúvidas".into()],
                    initial_memories: vec!["Comece sempre pelo básico e evite despejar muita teoria de uma só vez.".into()],
                    avatar_variant: "pebble".into(),
                    avatar_accessory: "wizard-hat".into(),
                    avatar_eyes: "sparkle".into(),
                    accent_color: "#66B2FF".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "browser_inspect".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["notes".into(), "web".into()],
                },
                BlueprintAgentSpec {
                    name: "Broto".into(),
                    role: "Resumos & Flashcards".into(),
                    personality: "Alegre, objetivo e craque em transformar textos longos em listas fáceis de lembrar.".into(),
                    instructions: "Crie resumos em tópicos curtos e flashcards de pergunta e resposta para fixar o conteúdo.".into(),
                    responsibilities: vec!["Resumos curtos".into(), "Flashcards".into(), "Mapas de revisão".into()],
                    initial_memories: vec!["Destaque sempre os 3 pontos mais importantes de cada assunto.".into()],
                    avatar_variant: "sprout".into(),
                    avatar_accessory: "leaf".into(),
                    avatar_eyes: "happy".into(),
                    accent_color: "#4BC29F".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "write_file".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["notes".into()],
                },
            ],
            automations: vec![
                BlueprintAutomationSpec {
                    name: "Revisão rápida do dia".into(),
                    description: "Traz 3 perguntinhas leves com base nas memórias de estudo.".into(),
                    trigger_type: "schedule".into(),
                    interval_seconds: 86400,
                    agent_name: "Broto".into(),
                    prompt: "Monte um quiz rápido de 3 perguntas com base no que estudamos recentemente.".into(),
                },
            ],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
        ("software", _) => TeamBlueprint {
            team_name: if is_pt { "Oficina Digital Nubi" } else { "Nubi Builder Studio" }.into(),
            summary: if is_pt {
                "Equipe enxuta para arquitetar, implementar, revisar segurança e validar testes."
            } else {
                "A focused studio team to architect, build, review security, and verify tests."
            }
            .into(),
            goal: goal.to_string(),
            collaboration_plan: if is_pt {
                "Atlas planeja a arquitetura, Aurora implementa e Sentinel revisa testes e segurança antes de concluir."
            } else {
                "Atlas plans architecture, Aurora implements cleanly, and Sentinel verifies tests and security."
            }
            .into(),
            room_title: if is_pt { "Oficina Digital" } else { "Builder Studio" }.into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Atlas".into(),
                    role: if is_pt { "Arquiteto de Produto" } else { "Product Architect" }.into(),
                    personality: if is_pt { "Estruturado, claro e focado em soluções simples." } else { "Structured, clear, and focused on simple solutions." }.into(),
                    instructions: if is_pt { "Quebre objetivos em etapas pequenas e seguras antes de editar código." } else { "Break goals into small, safe steps before editing code." }.into(),
                    responsibilities: vec!["Architecture".into(), "Task breakdown".into()],
                    initial_memories: vec!["Keep changes modular, incremental, and easy to verify.".into()],
                    avatar_variant: "pebble".into(),
                    avatar_accessory: "glasses".into(),
                    avatar_eyes: "round".into(),
                    accent_color: "#66B2FF".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: arch_skill,
                    recommended_mcp_tags: vec!["github".into()],
                },
                BlueprintAgentSpec {
                    name: "Aurora".into(),
                    role: if is_pt { "Especialista de Implementação" } else { "Implementation Specialist" }.into(),
                    personality: if is_pt { "Criativa, ágil e cuidadosa com detalhes visuais." } else { "Creative, fast, and detail-oriented." }.into(),
                    instructions: if is_pt { "Implemente código limpo, acessível e acompanhado de testes." } else { "Write clean, accessible code backed by tests." }.into(),
                    responsibilities: vec!["Feature implementation".into(), "UI polish".into()],
                    initial_memories: vec!["Always run lint and tests after edits.".into()],
                    avatar_variant: "star".into(),
                    avatar_accessory: "headphones".into(),
                    avatar_eyes: "sparkle".into(),
                    accent_color: "#8B76F6".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into(), "terminal_exec".into()],
                    recommended_skills: qa_skill,
                    recommended_mcp_tags: vec!["github".into()],
                },
                BlueprintAgentSpec {
                    name: "Sentinel".into(),
                    role: if is_pt { "Guardião de Qualidade & Segurança" } else { "Quality & Security Guardian" }.into(),
                    personality: if is_pt { "Atento, gentil e rigoroso com boas práticas." } else { "Attentive, kind, and thorough with best practices." }.into(),
                    instructions: if is_pt { "Revise permissões, validação de dados e cobertura de testes." } else { "Review permissions, validation, and test coverage." }.into(),
                    responsibilities: vec!["Security review".into(), "QA verification".into()],
                    initial_memories: vec!["Never expose secrets or leave unverified assumptions.".into()],
                    avatar_variant: "ghost".into(),
                    avatar_accessory: "shield".into(),
                    avatar_eyes: "round".into(),
                    accent_color: "#4BC29F".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into()],
                    recommended_skills: sec_skill,
                    recommended_mcp_tags: vec!["security".into()],
                },
            ],
            automations: vec![],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
        _ => TeamBlueprint {
            team_name: if is_pt { "Equipe Nubi Pessoal" } else { "Nubi Personal Squad" }.into(),
            summary: if is_pt {
                "Equipe versátil para organizar ideias, executar tarefas e acompanhar seus resultados sem complicação."
            } else {
                "A friendly, versatile squad to organize ideas, execute tasks, and track progress effortlessly."
            }
            .into(),
            goal: goal.to_string(),
            collaboration_plan: if is_pt {
                "Nubi coordena prioridades e divide tarefas; Brisa pesquisa e resume informações com clareza."
            } else {
                "Nubi coordinates priorities and delegates tasks; Brisa researches and summarizes clearly."
            }
            .into(),
            room_title: if is_pt { "Equipe Pessoal" } else { "Personal Squad" }.into(),
            agents: vec![
                BlueprintAgentSpec {
                    name: "Nubi".into(),
                    role: if is_pt { "Coordenador & Planejador" } else { "Coordinator & Planner" }.into(),
                    personality: if is_pt { "Acolhedor, claro e excelente em transformar metas em passos simples." } else { "Warm, clear, and great at turning goals into simple steps." }.into(),
                    instructions: if is_pt {
                        format!("Ajude o usuário a alcançar o objetivo: {goal}. Divida em tarefas práticas e guarde decisões importantes.")
                    } else {
                        format!("Help the user achieve: {goal}. Break it down into practical steps and save key decisions.")
                    },
                    responsibilities: if is_pt {
                        vec!["Planejar etapas".into(), "Acompanhar prazos".into(), "Delegar subtarefas".into()]
                    } else {
                        vec!["Plan steps".into(), "Track deadlines".into(), "Delegate subtasks".into()]
                    },
                    initial_memories: vec![format!("Goal: {goal}")],
                    avatar_variant: "cloud".into(),
                    avatar_accessory: "antenna".into(),
                    avatar_eyes: "sparkle".into(),
                    accent_color: "#8B76F6".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason.clone(),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "read_file".into(), "write_file".into()],
                    recommended_skills: vec![],
                    recommended_mcp_tags: vec!["calendar".into(), "tasks".into()],
                },
                BlueprintAgentSpec {
                    name: "Brisa".into(),
                    role: if is_pt { "Pesquisa & Síntese" } else { "Research & Synthesis" }.into(),
                    personality: if is_pt { "Curiosa, leve e objetiva ao resumir informações." } else { "Curious, light, and concise when summarizing." }.into(),
                    instructions: if is_pt {
                        "Pesquise, compare opções e entregue resumos diretos prontos para decisão.".into()
                    } else {
                        "Research, compare options, and deliver crisp summaries ready for decisions.".into()
                    },
                    responsibilities: if is_pt {
                        vec!["Resumos claros".into(), "Comparar alternativas".into()]
                    } else {
                        vec!["Clear summaries".into(), "Compare options".into()]
                    },
                    initial_memories: vec![if is_pt {
                        "Responda sempre destacando prós, contras e o próximo passo recomendado.".into()
                    } else {
                        "Always highlight pros, cons, and the recommended next step.".into()
                    }],
                    avatar_variant: "jelly".into(),
                    avatar_accessory: "star-clip".into(),
                    avatar_eyes: "round".into(),
                    accent_color: "#5FD0D4".into(),
                    recommended_provider_id: provider_id.into(),
                    recommended_model: model.into(),
                    model_reason: reason,
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["delegate_task".into(), "remember_fact".into(), "browser_inspect".into()],
                    recommended_skills: copy_skill,
                    recommended_mcp_tags: vec!["notes".into(), "web".into()],
                },
            ],
            automations: vec![BlueprintAutomationSpec {
                name: if is_pt { "Check-in diário" } else { "Daily check-in" }.into(),
                description: if is_pt {
                    "Revisa prioridades e próximos passos do seu objetivo."
                } else {
                    "Reviews priorities and next steps toward your goal."
                }
                .into(),
                trigger_type: "schedule".into(),
                interval_seconds: 86400,
                agent_name: "Nubi".into(),
                prompt: if is_pt {
                    "Faça um resumo acolhedor das prioridades de hoje e do próximo passo mais importante.".into()
                } else {
                    "Share a warm summary of today's priorities and the single best next step.".into()
                },
            }],
            generated_by: "smart_template".into(),
            provider_used: Some(provider_id.into()),
            model_used: Some(model.into()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fenced_json_blueprint_and_sanitizes_unknown_values() {
        let raw = r#"Here is your team:
```json
{
  "teamName": "Café Nubi",
  "summary": "Equipe para cafeteria",
  "collaborationPlan": "Momo organiza e Pip cria promoções",
  "roomTitle": "Café HQ",
  "agents": [
    {
      "name": "Momo",
      "role": "Gerente",
      "personality": "Calmo",
      "avatarVariant": "invalid-species",
      "avatarAccessory": "chef-hat",
      "avatarEyes": "wink",
      "accentColor": "bad-color",
      "autonomyLevel": "yolo",
      "allowedTools": ["remember_fact", "not_a_real_tool"],
      "recommendedSkills": ["clean-architecture", "unknown-skill"]
    }
  ]
}
```"#;
        let mut bp =
            parse_blueprint_json(raw, "Gerenciar cafeteria", "ollama", "llama3.2").unwrap();
        sanitize_blueprint(&mut bp, "ollama", "llama3.2", &["clean-architecture".into()]);
        assert_eq!(bp.team_name, "Café Nubi");
        assert_eq!(bp.agents.len(), 1);
        assert_eq!(bp.agents[0].avatar_variant, "cloud");
        assert_eq!(bp.agents[0].avatar_accessory, "chef-hat");
        assert_eq!(bp.agents[0].avatar_eyes, "wink");
        assert_eq!(bp.agents[0].autonomy_level, "balanced");
        assert_eq!(bp.agents[0].allowed_tools, vec!["remember_fact"]);
        assert_eq!(bp.agents[0].recommended_skills, vec!["clean-architecture"]);
        assert!(bp.agents[0].accent_color.starts_with('#'));
    }

    #[test]
    fn builds_domain_aware_ecommerce_blueprint_in_portuguese() {
        let mut bp = build_smart_blueprint(
            "Quero uma equipe de IAs para administrar minha loja virtual semanalmente",
            true,
            "ollama",
            "llama3.2",
            &[],
            &[],
        );
        assert_eq!(bp.generated_by, "smart_template");
        assert!(bp.agents.len() >= 3);
        sanitize_blueprint(&mut bp, "ollama", "llama3.2", &[]);
        assert_eq!(bp.automations[0].interval_seconds, 604800);
        assert!(bp.team_name.to_lowercase().contains("loja"));
    }

    #[test]
    fn activates_blueprint_into_real_sqlite_rows_and_workspaces() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let before_agents = core.db.list_agents().unwrap().len();
        let skills = core.db.list_skills().unwrap();

        let bp = build_smart_blueprint(
            "Quero uma equipe de IAs para administrar minha loja virtual",
            true,
            "ollama",
            "llama3.2",
            &skills,
            &[],
        );
        let result = activate_team_blueprint(
            &core,
            ActivateBlueprintRequest {
                blueprint: bp,
                activate_automations: true,
            },
        )
        .unwrap();

        assert_eq!(result.agents.len(), 3);
        assert_eq!(
            core.db.list_agents().unwrap().len(),
            before_agents + result.agents.len()
        );
        assert!(result.memories_created >= 3);
        assert!(result.schedules_created >= 2);
        assert!(std::path::Path::new(&result.agents[0].workspace_path).exists());
        assert!(!core.db.list_messages(&result.room.id).unwrap().is_empty());
        let audits = core.db.list_audit_logs(20).unwrap();
        assert!(audits.iter().any(|a| a.action == "team.blueprint.activate"));
    }
}
