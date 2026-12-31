// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Smart Setup, CLI detection, ecosystem discovery (MCP recipes & skill packs),
//! confirmation-gated allowlisted dependency installation, and automatic diagnostics.

use crate::models::*;
use crate::orchestrator::NubiCore;
use chrono::Utc;
use reqwest::Client;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// Strictly allowlisted official npm CLI packages that Nubi can install after explicit confirmation.
const ALLOWED_NPM_CLIS: &[&str] = &[
    "@google/gemini-cli",
    "@anthropic-ai/claude-code",
    "@openai/codex",
    "@moonshot-ai/kimi-code",
];

/// Scans installed CLI binaries, probes local runtimes (Ollama & LM Studio), and computes
/// model recommendations ranked by availability, cost, and purpose.
pub async fn scan_environment(core: &NubiCore, locale: &str) -> NubiResult<EnvironmentScanReport> {
    let is_pt = locale.to_lowercase().starts_with("pt");

    let cli_defs: &[(&str, &str, &str, &str)] = &[
        ("ollama", "Ollama", "ollama", "ai_cli"),
        ("claude-code", "Claude Code CLI", "claude", "ai_cli"),
        ("openai-codex", "OpenAI Codex CLI", "codex", "ai_cli"),
        ("gemini", "Gemini CLI", "gemini", "ai_cli"),
        ("github-copilot", "GitHub CLI (gh)", "gh", "ai_cli"),
        ("cursor", "Cursor Agent CLI", "cursor-agent", "ai_cli"),
        ("opencode", "OpenCode CLI", "opencode", "ai_cli"),
        ("hermes-agent", "Hermes Agent CLI", "hermes", "ai_cli"),
        ("zcode", "ZCode CLI", "zcode", "ai_cli"),
        ("grok", "Grok Build CLI", "grok", "ai_cli"),
        ("kimi-code", "Kimi Code CLI", "kimi", "ai_cli"),
        ("antigravity", "Antigravity CLI", "agy", "ai_cli"),
        ("node", "Node.js", "node", "mcp_runtime"),
        ("npm", "npm", "npm", "mcp_runtime"),
        ("npx", "npx (MCP Runner)", "npx", "mcp_runtime"),
        ("uv", "uv (Python Manager)", "uv", "mcp_runtime"),
        ("uvx", "uvx (Python MCP Runner)", "uvx", "mcp_runtime"),
        ("git", "Git", "git", "mcp_runtime"),
    ];

    let mut clis = Vec::with_capacity(cli_defs.len());
    for (id, label, binary, category) in cli_defs {
        let found = which::which(binary).ok();
        clis.push(DetectedCliTool {
            id: (*id).into(),
            label: (*label).into(),
            binary: (*binary).into(),
            installed: found.is_some(),
            resolved_path: found.map(|p| p.to_string_lossy().to_string()),
            category: (*category).into(),
        });
    }

    let client = Client::builder()
        .timeout(Duration::from_millis(1600))
        .build()
        .unwrap_or_else(|_| Client::new());

    let mut local_runtimes = Vec::new();
    let ollama_models = probe_ollama_models(&client).await;
    let ollama_running = ollama_models.is_some();
    local_runtimes.push(LocalRuntimeProbe {
        provider_id: "ollama".into(),
        name: "Ollama (Local)".into(),
        base_url: "http://127.0.0.1:11434".into(),
        running: ollama_running,
        models: ollama_models.unwrap_or_default(),
    });

    let lm_models = probe_lm_studio_models(&client).await;
    let lm_running = lm_models.is_some();
    local_runtimes.push(LocalRuntimeProbe {
        provider_id: "lm-studio".into(),
        name: "LM Studio (Local)".into(),
        base_url: "http://127.0.0.1:1234/v1".into(),
        running: lm_running,
        models: lm_models.unwrap_or_default(),
    });

    // A default loopback server says nothing about a custom endpoint. Never send
    // credentials to a discovered server, or mark an empty runtime as usable.
    for runtime in &local_runtimes {
        let provider = core.db.get_provider(&runtime.provider_id, |_| false)?;
        if provider.enabled && provider.base_url.trim_end_matches('/') == runtime.base_url {
            let status = if !runtime.models.is_empty() && runtime.models.contains(&provider.default_model) {
                "ready"
            } else if runtime.running { "model_unavailable" } else { "offline" };
            core.db.update_provider_health(&provider.id, status)?;
        }
    }
    // CLI installation alone does not prove an active account login or billing plan;
    // users confirm CLI access explicitly from AI Providers (Test Connection / Test Conversation).
    let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
    let ready_provider_count = providers
        .iter()
        .filter(|p| p.enabled && p.last_status == "ready")
        .count();

    let recommendations = build_model_recommendations(&providers, &clis, &local_runtimes, is_pt);

    Ok(EnvironmentScanReport {
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        clis,
        local_runtimes,
        recommendations,
        ready_provider_count,
        scanned_at: Utc::now().to_rfc3339(),
    })
}

async fn probe_ollama_models(client: &Client) -> Option<Vec<String>> {
    let resp = client
        .get("http://127.0.0.1:11434/api/tags")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let models = body
        .get("models")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("name").and_then(Value::as_str).map(ToString::to_string))
                .take(12)
                .collect()
        })
        .unwrap_or_default();
    Some(models)
}

async fn probe_lm_studio_models(client: &Client) -> Option<Vec<String>> {
    let resp = client
        .get("http://127.0.0.1:1234/v1/models")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let models = body
        .get("data")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(Value::as_str).map(ToString::to_string))
                .take(12)
                .collect()
        })
        .unwrap_or_default();
    Some(models)
}

fn build_model_recommendations(
    providers: &[ProviderConfig],
    clis: &[DetectedCliTool],
    local_runtimes: &[LocalRuntimeProbe],
    is_pt: bool,
) -> Vec<ModelRecommendation> {
    let is_ready = |id: &str| {
        providers
            .iter()
            .any(|p| p.id == id && (p.last_status == "ready" || p.has_secret))
    };
    let cli_installed = |id: &str| clis.iter().any(|c| c.id == id && c.installed);
    let provider_name = |id: &str| {
        providers
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.display_name.clone())
            .unwrap_or_else(|| id.to_string())
    };
    let default_model = |id: &str, fallback: &str| {
        providers
            .iter()
            .find(|p| p.id == id && !p.default_model.trim().is_empty())
            .map(|p| p.default_model.clone())
            .unwrap_or_else(|| fallback.to_string())
    };
    let ollama_first_model = local_runtimes
        .iter()
        .find(|r| r.provider_id == "ollama" && r.running)
        .and_then(|r| r.models.first().cloned());

    let pick_first_ready = |ids: &[&str]| -> Option<String> {
        ids.iter()
            .find(|id| is_ready(id))
            .map(|s| (*s).to_string())
    };

    // 1. Daily Fast
    let daily_id = pick_first_ready(&["gemini", "ollama", "openai-codex", "claude-code", "grok"])
        .unwrap_or_else(|| "gemini".into());
    let daily_ready = is_ready(&daily_id);
    let daily_cost = match daily_id.as_str() {
        "ollama" | "lm-studio" => "free_local",
        "gemini" => "low_cost_api",
        _ => "cli_subscription",
    };

    // 2. Creative & Writing
    let creative_id = pick_first_ready(&["claude-code", "gemini", "openai-codex", "ollama"])
        .unwrap_or_else(|| "claude-code".into());
    let creative_ready = is_ready(&creative_id);
    let creative_cost = if creative_id == "ollama" {
        "free_local"
    } else if cli_installed(&creative_id) {
        "cli_subscription"
    } else {
        "premium_api"
    };

    // 3. Automation & Coding Tools
    let code_id = pick_first_ready(&["openai-codex", "claude-code", "gemini", "opencode", "cursor"])
        .unwrap_or_else(|| "openai-codex".into());
    let code_ready = is_ready(&code_id);
    let code_cost = if cli_installed(&code_id) {
        "cli_subscription"
    } else {
        "premium_api"
    };

    // 4. 100% Private Local
    let local_id = if local_runtimes.iter().any(|r| r.provider_id == "lm-studio" && r.running) {
        "lm-studio".to_string()
    } else {
        "ollama".to_string()
    };
    let local_ready = local_runtimes.iter().any(|r| r.provider_id == local_id && r.running);
    let local_model = if local_id == "ollama" {
        ollama_first_model.unwrap_or_else(|| default_model("ollama", "llama3.2"))
    } else {
        default_model("lm-studio", "local-model")
    };

    vec![
        ModelRecommendation {
            purpose: "daily_fast".into(),
            title: if is_pt { "Dia a Dia & Rapidez" } else { "Fast Daily Tasks" }.into(),
            provider_name: provider_name(&daily_id),
            recommended_model: if daily_id == "ollama" {
                local_model.clone()
            } else {
                default_model(&daily_id, "gemini-2.5-flash")
            },
            provider_id: daily_id,
            cost_tier: daily_cost.into(),
            availability: if daily_ready { "ready_now" } else { "needs_setup" }.into(),
            reason: if is_pt {
                "Ideal para resumos rápidos, atendimento leve e automações frequentes com baixo custo."
            } else {
                "Best for quick summaries, friendly support replies, and frequent low-cost automations."
            }
            .into(),
        },
        ModelRecommendation {
            purpose: "creative".into(),
            title: if is_pt { "Escrita & Criatividade" } else { "Writing & Creative" }.into(),
            provider_name: provider_name(&creative_id),
            recommended_model: default_model(&creative_id, "claude-sonnet-4-20250514"),
            provider_id: creative_id,
            cost_tier: creative_cost.into(),
            availability: if creative_ready { "ready_now" } else { "needs_setup" }.into(),
            reason: if is_pt {
                "Excelente tom natural para textos, campanhas, roteiros e atendimento humanizado."
            } else {
                "Natural, warm tone for copywriting, campaigns, scripts, and customer messaging."
            }
            .into(),
        },
        ModelRecommendation {
            purpose: "coding_tools".into(),
            title: if is_pt { "Ferramentas & Código" } else { "Tools & Engineering" }.into(),
            provider_name: provider_name(&code_id),
            recommended_model: default_model(&code_id, "gpt-5-codex"),
            provider_id: code_id,
            cost_tier: code_cost.into(),
            availability: if code_ready { "ready_now" } else { "needs_setup" }.into(),
            reason: if is_pt {
                "Ótimo para fluxos complexos com múltiplas etapas, delegação e ações estruturadas."
            } else {
                "Strong at multi-step reasoning, agent handoffs, and structured tool actions."
            }
            .into(),
        },
        ModelRecommendation {
            purpose: "private_local".into(),
            title: if is_pt { "Privacidade Total (Offline)" } else { "100% Private & Local" }.into(),
            provider_name: provider_name(&local_id),
            recommended_model: local_model,
            provider_id: local_id,
            cost_tier: "free_local".into(),
            availability: if local_ready { "ready_now" } else { "needs_setup" }.into(),
            reason: if is_pt {
                "Roda direto no seu computador, sem custo por token e sem enviar dados para a nuvem."
            } else {
                "Runs directly on your machine with zero token cost and full privacy."
            }
            .into(),
        },
    ]
}

/// Discovers curated MCP server recipes, friendly skill packs, and dependency installation playbooks.
pub fn discover_ecosystem(core: &NubiCore, locale: &str) -> NubiResult<EcosystemDiscoveryReport> {
    let is_pt = locale.to_lowercase().starts_with("pt");
    let has_bin = |b: &str| which::which(b).is_ok();
    let has_npx = has_bin("npx");
    let has_uvx = has_bin("uvx");
    let has_npm = has_bin("npm");

    let existing_mcp = core.db.list_mcp_servers()?;
    let existing_skills = core.db.list_skills()?;

    let mcp_added = |needle: &str| {
        existing_mcp.iter().any(|m| {
            m.name.eq_ignore_ascii_case(needle)
                || m.args.iter().any(|a| a.contains(needle))
                || m.command_or_url.contains(needle)
        })
    };

    let mcp_recipes = vec![
        DiscoverableMcpRecipe {
            id: "mcp-memory".into(),
            name: "MCP Memory Graph".into(),
            description: if is_pt {
                "Memória estruturada persistente compartilhada entre agentes."
            } else {
                "Persistent structured knowledge graph shared across agents."
            }
            .into(),
            category: "memory".into(),
            transport: "stdio".into(),
            command_or_url: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-memory".into()],
            required_runtime: "npx".into(),
            runtime_available: has_npx,
            already_added: mcp_added("server-memory") || mcp_added("MCP Memory Graph"),
        },
        DiscoverableMcpRecipe {
            id: "mcp-filesystem".into(),
            name: "MCP Workspace Files".into(),
            description: if is_pt {
                "Leitura e escrita organizada de arquivos locais autorizados."
            } else {
                "Read and write files inside explicitly authorized local folders."
            }
            .into(),
            category: "files".into(),
            transport: "stdio".into(),
            command_or_url: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-filesystem".into(), ".".into()],
            required_runtime: "npx".into(),
            runtime_available: has_npx,
            already_added: mcp_added("server-filesystem") || mcp_added("MCP Workspace Files"),
        },
        DiscoverableMcpRecipe {
            id: "mcp-fetch".into(),
            name: "MCP Web Fetch".into(),
            description: if is_pt {
                "Consulta páginas e artigos públicos e resume direto para os agentes."
            } else {
                "Fetch public web pages and extract readable text for agents."
            }
            .into(),
            category: "web".into(),
            transport: "stdio".into(),
            command_or_url: "uvx".into(),
            args: vec!["mcp-server-fetch".into()],
            required_runtime: "uvx".into(),
            runtime_available: has_uvx,
            already_added: mcp_added("mcp-server-fetch") || mcp_added("MCP Web Fetch"),
        },
        DiscoverableMcpRecipe {
            id: "mcp-github".into(),
            name: "MCP GitHub".into(),
            description: if is_pt {
                "Gerencie issues, pull requests e repositórios direto pelo chat."
            } else {
                "Manage issues, pull requests, and repositories from chat."
            }
            .into(),
            category: "dev".into(),
            transport: "stdio".into(),
            command_or_url: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-github".into()],
            required_runtime: "npx".into(),
            runtime_available: has_npx,
            already_added: mcp_added("server-github") || mcp_added("MCP GitHub"),
        },
        DiscoverableMcpRecipe {
            id: "mcp-playwright".into(),
            name: "MCP Browser Automation".into(),
            description: if is_pt {
                "Permite testar sites e preencher fluxos visuais com aprovação."
            } else {
                "Inspect web apps and automate visual browser flows with approval."
            }
            .into(),
            category: "automation".into(),
            transport: "stdio".into(),
            command_or_url: "npx".into(),
            args: vec!["-y".into(), "@playwright/mcp".into()],
            required_runtime: "npx".into(),
            runtime_available: has_npx,
            already_added: mcp_added("@playwright/mcp") || mcp_added("MCP Browser Automation"),
        },
    ];

    let skill_installed = |name: &str, slug: &str| {
        let slug_like = name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { '-' })
            .collect::<String>();
        existing_skills
            .iter()
            .any(|s| s.slug == slug || s.slug == slug_like || s.name.eq_ignore_ascii_case(name))
    };

    let raw_packs = vec![
        (
            "ecommerce-customer-care",
            if is_pt { "Atendimento & Loja Virtual" } else { "Online Store Customer Care" },
            if is_pt {
                "Respostas calorosas para dúvidas de entrega, troca e pós-venda."
            } else {
                "Warm, clear answers for shipping, returns, and customer follow-ups."
            },
            if is_pt {
                "Responda clientes com empatia, clareza e próximo passo prático. Nunca invente políticas ou prazos."
            } else {
                "Reply to customers with warmth, clarity, and concrete next steps. Never invent policies or dates."
            },
            vec!["loja", "atendimento", "ecommerce"],
        ),
        (
            "social-copywriting-pack",
            if is_pt { "Copywriting & Redes Sociais" } else { "Social Copywriting Studio" },
            if is_pt {
                "Legendas curtas, ganchos criativos e chamadas naturais para ação."
            } else {
                "Concise captions, strong opening hooks, and natural calls to action."
            },
            if is_pt {
                "Escreva textos leves, humanos e fáceis de ler, usando parágrafos curtos e foco no benefício real."
            } else {
                "Write warm, human, scannable copy with short paragraphs focused on real user value."
            },
            vec!["marketing", "copy", "social"],
        ),
        (
            "study-flashcards-coach",
            if is_pt { "Tutoria & Resumos de Estudo" } else { "Study Coach & Flashcards" },
            if is_pt {
                "Transforma temas difíceis em explicações simples, analogias e perguntas rápidas."
            } else {
                "Turns complex topics into plain explanations, analogies, and quick recall quizzes."
            },
            if is_pt {
                "Explique sempre passo a passo, destaque 3 pontos-chave e termine com 2 perguntas leves de revisão."
            } else {
                "Explain step by step, highlight 3 key takeaways, and finish with 2 light review questions."
            },
            vec!["estudos", "resumo", "educação"],
        ),
        (
            "reliable-automation-ops",
            if is_pt { "Automação Segura & Checklists" } else { "Safe Automation & Checklists" },
            if is_pt {
                "Estrutura rotinas claras, verifica erros e pede confirmação em ações sensíveis."
            } else {
                "Builds reliable routines, handles failures cleanly, and asks before sensitive actions."
            },
            if is_pt {
                "Divida automações em passos pequenos e verificáveis. Destaque riscos e sempre reporte status de conclusão."
            } else {
                "Break automations into small verifiable steps. Flag risks and always report completion status."
            },
            vec!["automacao", "produtividade", "seguranca"],
        ),
    ];

    let skill_packs = raw_packs
        .into_iter()
        .map(|(slug, name, desc, instr, tags)| DiscoverableSkillPack {
            slug: slug.into(),
            name: name.into(),
            description: desc.into(),
            instructions: instr.into(),
            tags: tags.into_iter().map(ToString::to_string).collect(),
            already_installed: skill_installed(name, slug),
        })
        .collect();

    let dependency_playbooks = vec![
        DependencyPlaybook {
            id: "ollama".into(),
            title: "Ollama (IA Local Grátis)".into(),
            binary: "ollama".into(),
            installed: has_bin("ollama"),
            summary: if is_pt {
                "Permite rodar modelos de IA direto no seu PC, sem chave e sem custo."
            } else {
                "Run open-weight AI models right on your computer with no API key."
            }
            .into(),
            manual_command: "ollama pull llama3.2".into(),
            docs_url: "https://ollama.com/download".into(),
            can_auto_install: false,
            auto_install_package: None,
        },
        DependencyPlaybook {
            id: "node".into(),
            title: "Node.js / npx".into(),
            binary: "npx".into(),
            installed: has_npx,
            summary: if is_pt {
                "Necessário para rodar a maioria dos servidores MCP e CLIs oficiais."
            } else {
                "Required to run most MCP servers and official AI CLIs."
            }
            .into(),
            manual_command: "node --version".into(),
            docs_url: "https://nodejs.org/".into(),
            can_auto_install: false,
            auto_install_package: None,
        },
        DependencyPlaybook {
            id: "uv".into(),
            title: "uv / uvx (Python)".into(),
            binary: "uvx".into(),
            installed: has_uvx,
            summary: if is_pt {
                "Executa servidores MCP feitos em Python com isolamento automático."
            } else {
                "Runs Python-based MCP servers cleanly with automatic isolation."
            }
            .into(),
            manual_command: "uvx mcp-server-fetch".into(),
            docs_url: "https://docs.astral.sh/uv/".into(),
            can_auto_install: false,
            auto_install_package: None,
        },
        DependencyPlaybook {
            id: "gemini-cli".into(),
            title: "Google Gemini CLI".into(),
            binary: "gemini".into(),
            installed: has_bin("gemini"),
            summary: if is_pt {
                "Conecta sua conta Google ao Nubi pela CLI oficial."
            } else {
                "Connect your Google account to Nubi via the official CLI."
            }
            .into(),
            manual_command: "npm install -g @google/gemini-cli".into(),
            docs_url: "https://github.com/google-gemini/gemini-cli".into(),
            can_auto_install: has_npm && !has_bin("gemini"),
            auto_install_package: Some("@google/gemini-cli".into()),
        },
        DependencyPlaybook {
            id: "claude-cli".into(),
            title: "Claude Code CLI".into(),
            binary: "claude".into(),
            installed: has_bin("claude"),
            summary: if is_pt {
                "Conecta sua assinatura Claude Code diretamente ao Nubi."
            } else {
                "Connect your Claude Code subscription directly to Nubi."
            }
            .into(),
            manual_command: "npm install -g @anthropic-ai/claude-code".into(),
            docs_url: "https://docs.anthropic.com/en/docs/claude-code".into(),
            can_auto_install: has_npm && !has_bin("claude"),
            auto_install_package: Some("@anthropic-ai/claude-code".into()),
        },
        DependencyPlaybook {
            id: "codex-cli".into(),
            title: "OpenAI Codex CLI".into(),
            binary: "codex".into(),
            installed: has_bin("codex"),
            summary: if is_pt {
                "Conecta sua conta ChatGPT / Codex pela CLI oficial."
            } else {
                "Connect your ChatGPT / Codex account via the official CLI."
            }
            .into(),
            manual_command: "npm install -g @openai/codex".into(),
            docs_url: "https://github.com/openai/codex".into(),
            can_auto_install: has_npm && !has_bin("codex"),
            auto_install_package: Some("@openai/codex".into()),
        },
    ];

    Ok(EcosystemDiscoveryReport {
        mcp_recipes,
        skill_packs,
        dependency_playbooks,
    })
}

/// Installs one strictly allowlisted official npm CLI package after explicit user confirmation.
pub async fn install_allowlisted_cli(
    core: &NubiCore,
    package_id: &str,
    confirmed: bool,
) -> NubiResult<TerminalExecResult> {
    if !confirmed {
        return Err(NubiError::PermissionDenied(
            "Explicit user confirmation is required before installing dependencies.".into(),
        ));
    }
    let pkg = package_id.trim();
    if !ALLOWED_NPM_CLIS.contains(&pkg) {
        return Err(NubiError::Security(format!(
            "Package '{pkg}' is not in Nubi's allowlist of official CLIs."
        )));
    }

    core.db.record_audit(
        "user",
        "dependency.install",
        pkg,
        "User confirmed global installation of official CLI package",
        "security",
    )?;

    let started = Instant::now();
    let npm_cmd = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let output = tokio::time::timeout(
        Duration::from_secs(180),
        tokio::process::Command::new(npm_cmd)
            .args(["install", "-g", pkg])
            .output(),
    )
    .await
    .map_err(|_| NubiError::Provider("Installation timed out after 180 seconds.".into()))??;

    Ok(TerminalExecResult {
        command: format!("npm install -g {pkg}"),
        cwd: "global".into(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        duration_ms: started.elapsed().as_millis(),
        cancelled: false,
        sandbox: "confirmed-allowlisted-npm".into(),
    })
}

/// Analyzes providers, agents, recent workflow runs, MCP runtimes, and pending permissions
/// to produce plain-language diagnostics with one-click in-app fixes.
pub fn diagnose_system(core: &NubiCore, locale: &str) -> NubiResult<SystemDiagnosticReport> {
    let is_pt = locale.to_lowercase().starts_with("pt");
    let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
    let agents = core.db.list_agents()?;
    let pending_perms = core
        .db
        .list_permission_requests()?
        .into_iter()
        .filter(|p| p.status == "pending")
        .count();
    let mcp_servers = core.db.list_mcp_servers()?;
    let recent_runs = core.db.list_workflow_runs(None, 20)?;

    let mut issues = Vec::new();

    let is_provider_usable = |p: &ProviderConfig| {
        p.enabled
            && (p.last_status == "ready"
                || (p.has_secret
                    && !matches!(
                        p.last_status.as_str(),
                        "needs_auth" | "billing_required" | "blocked" | "error" | "offline"
                    )))
    };
    let ready_provider = providers.iter().find(|p| is_provider_usable(p));

    if ready_provider.is_none() {
        issues.push(DiagnosticIssue {
            id: "diag-no-provider".into(),
            severity: "critical".into(),
            category: "provider".into(),
            title: if is_pt {
                "Nenhum provedor de IA pronto ainda"
            } else {
                "No AI provider is ready yet"
            }
            .into(),
            explanation: if is_pt {
                "Seus agentes precisam de pelo menos um provedor ativo (Ollama local grátis, CLI instalada ou chave de API)."
            } else {
                "Your agents need at least one active provider (free local Ollama, installed CLI, or API key)."
            }
            .into(),
            suggested_fix: if is_pt {
                "Clique em Detectar IAs ou configure uma chave em Provedores & IA."
            } else {
                "Click Detect AIs or configure a key under AI Providers."
            }
            .into(),
            fix_action: Some("probe_providers".into()),
            fix_target: None,
        });
    } else if let Some(ready) = ready_provider {
        // Check agents still pointing to an unready provider
        let stranded: Vec<&AgentProfile> = agents
            .iter()
            .filter(|a| {
                !providers
                    .iter()
                    .any(|p| p.id == a.provider_id && is_provider_usable(p))
            })
            .collect();
        if !stranded.is_empty() {
            let names = stranded
                .iter()
                .map(|a| a.name.as_str())
                .collect::<Vec<_>>()
                .join(", ");
            issues.push(DiagnosticIssue {
                id: "diag-stranded-agents".into(),
                severity: "warning".into(),
                category: "agent".into(),
                title: if is_pt {
                    format!("{} agente(s) em provedor não conectado", stranded.len())
                } else {
                    format!("{} agent(s) using an unconfigured provider", stranded.len())
                },
                explanation: if is_pt {
                    format!(
                        "Agentes ({names}) estão apontando para provedores sem conexão, mas '{}' está pronto.",
                        ready.display_name
                    )
                } else {
                    format!(
                        "Agents ({names}) point to unready providers, while '{}' is ready.",
                        ready.display_name
                    )
                },
                suggested_fix: if is_pt {
                    format!("Mover estes agentes para '{}' ({}) com 1 clique.", ready.display_name, ready.default_model)
                } else {
                    format!("Switch these agents to '{}' ({}) in 1 click.", ready.display_name, ready.default_model)
                },
                fix_action: Some("switch_agents_to_ready_provider".into()),
                fix_target: Some(ready.id.clone()),
            });
        }
    }

    // Check low timeout on ready providers if any recent workflow run failed with silence/timeout
    let failed_runs: Vec<&WorkflowRunRecord> = recent_runs
        .iter()
        .filter(|r| r.status == "failed")
        .collect();
    if let Some(first_fail) = failed_runs.first() {
        let joined_err = first_fail
            .step_results
            .iter()
            .filter_map(|s| s.error.as_deref())
            .collect::<Vec<_>>()
            .join(" ");
        let lower_err = joined_err.to_lowercase();
        let is_timeout = lower_err.contains("silent")
            || lower_err.contains("nothing back")
            || lower_err.contains("timeout");
        issues.push(DiagnosticIssue {
            id: "diag-workflow-failure".into(),
            severity: "warning".into(),
            category: "automation".into(),
            title: if is_pt {
                format!("Automação '{}' falhou recentemente", first_fail.workflow_name)
            } else {
                format!("Automation '{}' failed recently", first_fail.workflow_name)
            },
            explanation: if joined_err.is_empty() {
                first_fail.summary.clone()
            } else {
                joined_err.chars().take(200).collect()
            },
            suggested_fix: if is_timeout {
                if is_pt {
                    "Aumente o tempo de espera do provedor para 240s ou tente um modelo mais rápido."
                } else {
                    "Raise the provider wait limit to 240s or pick a faster model."
                }
            } else if is_pt {
                "Revise o provedor do agente ou configure um agente reserva no construtor visual."
            } else {
                "Check the agent's provider or configure a fallback agent in the visual builder."
            }
            .into(),
            fix_action: if is_timeout {
                Some("increase_provider_timeout".into())
            } else {
                None
            },
            fix_target: if is_timeout {
                ready_provider.map(|p| p.id.clone())
            } else {
                None
            },
        });
    }

    // Check MCP servers missing runtime command
    for mcp in &mcp_servers {
        if mcp.transport == "stdio" && !mcp.command_or_url.trim().is_empty() {
            if which::which(mcp.command_or_url.trim()).is_err() {
                issues.push(DiagnosticIssue {
                    id: format!("diag-mcp-{}", mcp.id),
                    severity: "warning".into(),
                    category: "mcp".into(),
                    title: if is_pt {
                        format!("Servidor MCP '{}' sem runtime '{}'", mcp.name, mcp.command_or_url)
                    } else {
                        format!("MCP server '{}' missing runtime '{}'", mcp.name, mcp.command_or_url)
                    },
                    explanation: if is_pt {
                        format!("O comando '{}' não foi encontrado no PATH do sistema.", mcp.command_or_url)
                    } else {
                        format!("The command '{}' was not found on your system PATH.", mcp.command_or_url)
                    },
                    suggested_fix: if is_pt {
                        "Abra o assistente de dependências para instalar o runtime necessário."
                    } else {
                        "Open the dependency assistant to install the required runtime."
                    }
                    .into(),
                    fix_action: None,
                    fix_target: None,
                });
            }
        }
    }

    if pending_perms > 0 {
        issues.push(DiagnosticIssue {
            id: "diag-pending-perms".into(),
            severity: "tip".into(),
            category: "permissions".into(),
            title: if is_pt {
                format!("{pending_perms} aprovação(ões) aguardando você")
            } else {
                format!("{pending_perms} approval(s) waiting for you")
            },
            explanation: if is_pt {
                "Um agente ou automação pausou com segurança esperando sua permissão para continuar."
            } else {
                "An agent or automation safely paused waiting for your approval to continue."
            }
            .into(),
            suggested_fix: if is_pt {
                "Revise e aprove ou negue em Tokens, Permissões & Auditoria."
            } else {
                "Review and approve or deny in Tokens, Permissions & Audit."
            }
            .into(),
            fix_action: Some("open_permissions".into()),
            fix_target: None,
        });
    }

    let healthy = !issues.iter().any(|i| i.severity == "critical" || i.severity == "warning");
    let summary = if healthy {
        if is_pt {
            "Tudo certo por aqui! Provedores, agentes e ferramentas parecem saudáveis."
        } else {
            "All clear! Your providers, agents, and tools look healthy."
        }
    } else if is_pt {
        "Encontramos alguns pontos que podem ser resolvidos rapidinho abaixo."
    } else {
        "We spotted a few quick items you can fix right below."
    }
    .into();

    Ok(SystemDiagnosticReport {
        healthy,
        summary,
        issues,
        checked_at: Utc::now().to_rfc3339(),
    })
}

/// Applies one safe, real in-app diagnostic repair.
pub fn apply_diagnostic_fix(
    core: &NubiCore,
    fix_action: &str,
    fix_target: Option<&str>,
) -> NubiResult<Value> {
    match fix_action {
        "switch_agents_to_ready_provider" => {
            let target_id = fix_target.ok_or_else(|| {
                NubiError::Validation("Missing target provider id for fix.".into())
            })?;
            let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
            let target = providers
                .iter()
                .find(|p| p.id == target_id)
                .ok_or_else(|| NubiError::NotFound(format!("Provider not found: {target_id}")))?;
            let agents = core.db.list_agents()?;
            let mut updated = 0usize;
            for ag in agents {
                let is_ag_ready = providers.iter().any(|p| {
                    p.id == ag.provider_id
                        && p.enabled
                        && (p.last_status == "ready"
                            || (p.has_secret
                                && !matches!(
                                    p.last_status.as_str(),
                                    "needs_auth" | "billing_required" | "blocked" | "error" | "offline"
                                )))
                });
                if !is_ag_ready {
                    core.db.update_agent(
                        &ag.id,
                        CreateAgentInput {
                            name: ag.name,
                            role: ag.role,
                            personality: ag.personality,
                            avatar_variant: ag.avatar_variant,
                            accent_color: ag.accent_color,
                            provider_id: target.id.clone(),
                            model: String::new(),
                            inherit_provider_model: Some(true),
                            autonomy_level: ag.autonomy_level,
                            allowed_tools: ag.allowed_tools,
                            avatar_accessory: ag.avatar_accessory,
                            avatar_eyes: ag.avatar_eyes,
                        },
                    )?;
                    updated += 1;
                }
            }
            core.db.record_audit(
                "user",
                "diagnostic.switch_agents_provider",
                target_id,
                &format!("Switched {updated} agent(s) to ready provider '{target_id}'"),
                "info",
            )?;
            core.emit_event("agents.changed", json!({ "updated": updated }));
            Ok(json!({ "ok": true, "updatedAgents": updated, "providerId": target_id }))
        }
        "increase_provider_timeout" => {
            let target_id = fix_target.ok_or_else(|| {
                NubiError::Validation("Missing target provider id for timeout fix.".into())
            })?;
            let prov = core.db.get_provider(target_id, |k| core.vault.has_secret(k))?;
            let new_timeout = prov.idle_timeout_secs.max(240);
            core.db.update_provider(&UpdateProviderInput {
                id: prov.id.clone(),
                auth_mode: prov.auth_mode,
                base_url: prov.base_url,
                binary_command: prov.binary_command,
                default_model: prov.default_model,
                enabled: prov.enabled,
                api_secret: None,
                idle_timeout_secs: Some(new_timeout),
            })?;
            core.db.record_audit(
                "user",
                "diagnostic.increase_timeout",
                target_id,
                &format!("Raised idle timeout to {new_timeout}s"),
                "info",
            )?;
            Ok(json!({ "ok": true, "providerId": target_id, "idleTimeoutSecs": new_timeout }))
        }
        other => Err(NubiError::Validation(format!(
            "Unsupported diagnostic fix action: {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rejects_unconfirmed_and_non_allowlisted_dependency_installs() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

        let unconfirmed = install_allowlisted_cli(&core, "@google/gemini-cli", false).await;
        assert!(matches!(unconfirmed, Err(NubiError::PermissionDenied(_))));

        let bad_pkg = install_allowlisted_cli(&core, "malicious-package-xyz", true).await;
        assert!(matches!(bad_pkg, Err(NubiError::Security(_))));
    }

    #[test]
    fn diagnoses_stranded_agents_and_fixes_them_in_place() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

        core.db.test_agent(&core.workspaces);
        core.db.update_provider_health("gemini", "ready").unwrap();

        let report = diagnose_system(&core, "pt-BR").unwrap();
        assert!(!report.healthy);
        assert!(report
            .issues
            .iter()
            .any(|i| i.fix_action.as_deref() == Some("switch_agents_to_ready_provider")));

        let res = apply_diagnostic_fix(&core, "switch_agents_to_ready_provider", Some("gemini")).unwrap();
        assert!(res["updatedAgents"].as_u64().unwrap() >= 1);

        let agents = core.db.list_agents().unwrap();
        assert!(agents.iter().all(|a| a.provider_id == "gemini"));

        let after = diagnose_system(&core, "pt-BR").unwrap();
        assert!(after.healthy);
    }

    #[test]
    fn discovers_mcp_recipes_skill_packs_and_playbooks() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

        let eco = discover_ecosystem(&core, "pt-BR").unwrap();
        assert!(eco.mcp_recipes.len() >= 4);
        assert!(eco.skill_packs.len() >= 4);
        assert!(eco.dependency_playbooks.len() >= 5);
    }

    #[test]
    fn raises_provider_timeout_via_diagnostic_fix() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

        let res = apply_diagnostic_fix(&core, "increase_provider_timeout", Some("ollama")).unwrap();
        assert_eq!(res["idleTimeoutSecs"], 240);
        let prov = core.db.get_provider("ollama", |_| false).unwrap();
        assert_eq!(prov.idle_timeout_secs, 240);
    }
}
