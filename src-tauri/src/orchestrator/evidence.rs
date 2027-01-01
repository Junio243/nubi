// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Evidence verification gate for autonomous goals.
//!
//! No task may report completion—whether via plain prose or a `finish` directive—
//! unless every inferred goal obligation and every concrete claim in the reply
//! is backed by a verified execution receipt (and on-disk verification for files).

use crate::workspace::WorkspaceManager;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceCategory {
    FileWrite,
    FileRead,
    FileMove,
    FileDelete,
    DirCreate,
    PdfCreate,
    CommandExec,
    WebSearch,
    WebNavigate,
    MemoryStore,
    ScheduleCreate,
    ScheduleManage,
    WorkflowDraft,
    TeamCreate,
    Delegation,
    ProjectIntegrate,
    ExternalAction,
    SkillPropose,
    PlanUpdate,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedReceipt {
    pub action: String,
    pub category: EvidenceCategory,
    pub target: String,
    pub verified_at: String,
    pub summary: String,
    #[serde(default)]
    pub artifact_hash: Option<String>,
    #[serde(default)]
    pub exit_code: Option<i64>,
    pub verified: bool,
}

fn category_for_action(action: &str) -> EvidenceCategory {
    match action {
        "write_file" => EvidenceCategory::FileWrite,
        "read_file" | "list_files" => EvidenceCategory::FileRead,
        "move_file" => EvidenceCategory::FileMove,
        "delete_file" => EvidenceCategory::FileDelete,
        "create_dir" => EvidenceCategory::DirCreate,
        "create_pdf" => EvidenceCategory::PdfCreate,
        "run_command" => EvidenceCategory::CommandExec,
        "intelligent_search" => EvidenceCategory::WebSearch,
        "intelligent_navigate"
        | "intelligent_follow"
        | "intelligent_paginate"
        | "intelligent_scroll"
        | "browser"
        | "browser_inspect" => EvidenceCategory::WebNavigate,
        "remember_fact" => EvidenceCategory::MemoryStore,
        "create_schedule" | "watch_actions" => EvidenceCategory::ScheduleCreate,
        "manage_schedule" => EvidenceCategory::ScheduleManage,
        "draft_workflow" => EvidenceCategory::WorkflowDraft,
        "create_team" => EvidenceCategory::TeamCreate,
        "delegate_task" => EvidenceCategory::Delegation,
        "integrate_project" => EvidenceCategory::ProjectIntegrate,
        "propose_skill" => EvidenceCategory::SkillPropose,
        "plan_steps" => EvidenceCategory::PlanUpdate,
        op if matches!(
            op,
            "gmail" | "calendar" | "drive" | "github" | "telegram" | "discord"
        ) =>
        {
            EvidenceCategory::ExternalAction
        }
        _ => EvidenceCategory::Other,
    }
}

pub(crate) fn build_receipt(
    action: &str,
    path: Option<&str>,
    destination: Option<&str>,
    command: Option<&str>,
    title: Option<&str>,
    raw_result: &str,
    workspace: &Path,
    ws_mgr: &WorkspaceManager,
) -> VerifiedReceipt {
    let category = category_for_action(action);
    let mut exit_code = None;
    let mut verified = true;
    let mut artifact_hash = None;

    let target = match category {
        EvidenceCategory::CommandExec => {
            if let Ok(v) = serde_json::from_str::<Value>(raw_result) {
                exit_code = v["exit"].as_i64();
                verified = exit_code == Some(0) && v["cancelled"].as_bool() == Some(false);
            } else {
                verified = false;
            }
            command.unwrap_or("").trim().chars().take(180).collect()
        }
        EvidenceCategory::FileWrite | EvidenceCategory::PdfCreate => {
            let p = path.unwrap_or("").trim();
            if !p.is_empty() {
                if let Ok(confined) = ws_mgr.resolve_confined_path(workspace, p) {
                    if let Ok(bytes) = std::fs::read(&confined) {
                        if category == EvidenceCategory::PdfCreate {
                            verified = bytes.starts_with(b"%PDF-");
                        } else {
                            verified = !bytes.is_empty();
                        }
                        artifact_hash = Some(format!("{:x}", Sha256::digest(&bytes))[..16].to_string());
                    } else {
                        verified = false;
                    }
                } else {
                    verified = false;
                }
            } else {
                verified = false;
            }
            p.to_string()
        }
        EvidenceCategory::FileMove => {
            let src = path.unwrap_or("").trim();
            let dst = destination.unwrap_or("").trim();
            if !dst.is_empty() {
                if let Ok(confined) = ws_mgr.resolve_confined_path(workspace, dst) {
                    if let Ok(bytes) = std::fs::read(&confined) {
                        artifact_hash = Some(format!("{:x}", Sha256::digest(&bytes))[..16].to_string());
                    } else {
                        verified = confined.is_dir();
                    }
                } else {
                    verified = false;
                }
                if verified && !src.is_empty() {
                    if let Ok(src_confined) = ws_mgr.resolve_confined_path(workspace, src) {
                        if src_confined.exists() {
                            verified = false;
                        }
                    }
                }
            } else {
                verified = false;
            }
            format!("{} -> {}", src, dst)
        }
        EvidenceCategory::DirCreate => {
            let p = path.unwrap_or("").trim();
            verified = !p.is_empty()
                && ws_mgr
                    .resolve_confined_path(workspace, p)
                    .is_ok_and(|c| c.is_dir());
            p.to_string()
        }
        EvidenceCategory::FileDelete => {
            let p = path.unwrap_or("").trim();
            verified = !p.is_empty()
                && ws_mgr
                    .resolve_confined_path(workspace, p)
                    .is_ok_and(|c| !c.exists());
            p.to_string()
        }
        EvidenceCategory::WebSearch => {
            if let Ok(v) = serde_json::from_str::<Value>(raw_result) {
                verified = v["results"].as_array().is_some_and(|arr| !arr.is_empty())
                    || v["citations"].as_array().is_some_and(|arr| !arr.is_empty());
            }
            title
                .or(path)
                .unwrap_or("search")
                .chars()
                .take(180)
                .collect()
        }
        EvidenceCategory::WebNavigate => {
            if let Some((url, _)) = verified_web_source(action, raw_result) {
                url
            } else {
                // Inspection and interactive steps are not proof of a readable source.
                verified = match action {
                    "intelligent_navigate" => false,
                    // The inspection tool already checks HTTP status and returns plain text.
                    "browser_inspect" => !raw_result.trim().is_empty(),
                    "browser" => serde_json::from_str::<Value>(raw_result).is_ok_and(|v| {
                        crate::intelligent_browser::successful_page(&v) && v["read"] == false
                    }),
                    _ => serde_json::from_str::<Value>(raw_result).is_ok_and(|v| {
                        v.get("status").and_then(Value::as_u64).is_none_or(|s| (200..300).contains(&s))
                    }),
                };
                path.or(title).unwrap_or("page").chars().take(180).collect()
            }
        }
        EvidenceCategory::ProjectIntegrate => {
            if let Ok(v) = serde_json::from_str::<Value>(raw_result) {
                verified = v["files"].as_u64().is_some_and(|n| n > 0);
                v["project"]
                    .as_str()
                    .or(path)
                    .unwrap_or("project")
                    .chars()
                    .take(180)
                    .collect()
            } else {
                verified = false;
                path.unwrap_or("project").chars().take(180).collect()
            }
        }
        EvidenceCategory::ScheduleCreate | EvidenceCategory::ScheduleManage => {
            title.unwrap_or(action).chars().take(180).collect()
        }
        _ => path
            .or(title)
            .or(command)
            .unwrap_or(action)
            .chars()
            .take(180)
            .collect(),
    };

    let summary = if matches!(category, EvidenceCategory::CommandExec) {
        format!(
            "exit={} {}",
            exit_code.map_or("?".into(), |e| e.to_string()),
            if verified { "OK" } else { "FAILED" }
        )
    } else if matches!(category, EvidenceCategory::ProjectIntegrate) {
        raw_result.chars().take(180).collect()
    } else if matches!(category, EvidenceCategory::FileWrite | EvidenceCategory::PdfCreate) {
        raw_result.chars().take(180).collect()
    } else if verified {
        format!("{action} verified")
    } else {
        format!("{action} unverified")
    };

    VerifiedReceipt {
        action: action.to_string(),
        category,
        target,
        verified_at: chrono::Utc::now().to_rfc3339(),
        summary,
        artifact_hash,
        exit_code,
        verified,
    }
}

pub(crate) fn is_question_or_explanation(q: &str) -> bool {
    let trimmed = q.trim();
    [
        "how to ",
        "how do ",
        "how can ",
        "como ",
        "explique ",
        "explain ",
        "what does ",
        "what is ",
        "o que é ",
        "o que e ",
        "qual é ",
        "qual e ",
        "por que ",
        "why ",
    ]
    .iter()
    .any(|prefix| trimmed.starts_with(prefix))
}

fn has_preceding_negation(q: &str, phrase: &str) -> bool {
    let Some(idx) = q.find(phrase) else {
        return false;
    };
    let before = q[..idx].trim_end();
    let last_word = before
        .split_whitespace()
        .next_back()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_alphanumeric() && c != '\'');
    matches!(
        last_word,
        "não"
            | "nao"
            | "nunca"
            | "sem"
            | "nem"
            | "not"
            | "never"
            | "don't"
            | "dont"
            | "without"
            | "haven't"
            | "didn't"
            | "didnt"
            | "couldn't"
            | "cant"
            | "can't"
    )
}

pub(crate) fn asks_for_command(q: &str) -> bool {
    if is_question_or_explanation(q) {
        return false;
    }
    let words: Vec<_> = q.split_whitespace().collect();
    words.iter().enumerate().any(|(i, word)| {
        let verb = word.trim_matches(|c: char| !c.is_alphabetic());
        if !matches!(verb, "execute" | "rode" | "run" | "executar" | "rodar") {
            return false;
        }
        let previous = i.checked_sub(1).map(|j| words[j]).unwrap_or("");
        if matches!(
            previous,
            "never" | "don't" | "not" | "não" | "nao" | "nunca" | "como" | "to" | "without" | "sem"
        ) || (matches!(verb, "executar" | "rodar")
            && !matches!(previous, "tente" | "pode" | "preciso" | "quero" | "e"))
        {
            return false;
        }
        let tail = &words[i + 1..];
        let program = tail
            .first()
            .copied()
            .unwrap_or("")
            .trim_start_matches('`')
            .trim_end_matches([',', '.', ';', '`']);
        matches!(
            program,
            "node" | "python" | "python3" | "npm" | "pnpm" | "cargo" | "git" | "bash" | "sh" | "pwsh" | "ls" | "cat" | "echo"
        ) || tail
            .iter()
            .take(9)
            .any(|token| {
                let t = token.trim_matches(|c: char| !c.is_alphanumeric());
                matches!(t, "comando" | "command" | "terminal" | "shell" | "script")
            })
    })
}

fn contains_affirmative(q: &str, terms: &[&str]) -> bool {
    terms
        .iter()
        .any(|t| q.contains(t) && !has_preceding_negation(q, t))
}

/// Infers required verifiable obligations from a bilingual PT-BR/EN goal string.
pub(crate) fn infer_goal_obligations(goal: &str) -> Vec<&'static str> {
    let lower = goal.to_lowercase();
    let q = lower.trim();
    if is_question_or_explanation(q) {
        return Vec::new();
    }
    let mut required = Vec::new();

    if q.starts_with("todos os dias ")
        || q.starts_with("every day ")
        || q.starts_with("daily at ")
        || q.starts_with("todo dia ")
    {
        return vec!["create_schedule"];
    }

    let push_unique = |list: &mut Vec<&'static str>, op: &'static str| {
        if !list.contains(&op) {
            list.push(op);
        }
    };

    // File / PDF generation
    if q.contains("pdf")
        && contains_affirmative(
            q,
            &[
                "gere ", "gerar ", "crie ", "criar ", "create ", "generate ", "faça ", "make ",
                "salve ", "salvar ", "exporte ", "export ",
            ],
        )
    {
        push_unique(&mut required, "create_pdf");
    } else if contains_affirmative(
        q,
        &[
            "save ",
            "salve ",
            "salva ",
            "salvar ",
            "grave ",
            "gravar ",
            "write file",
            "write a file",
            "write the file",
            "crie um arquivo",
            "create a file",
            "create the file",
            "crie o arquivo",
            "crie um relatório",
            "crie o relatório",
            "create a report",
            "save a report",
            "save the report",
            "exporte ",
            "export ",
        ],
    ) {
        push_unique(&mut required, "write_file");
    } else if contains_affirmative(q, &["create ", "crie "])
        && q.split_whitespace().any(|tok| {
            let clean = tok.trim_matches(|c: char| !c.is_alphanumeric() && c != '.' && c != '_');
            [".md", ".txt", ".json", ".csv", ".cjs", ".js", ".ts", ".py", ".rs", ".html"]
                .iter()
                .any(|ext| clean.ends_with(ext) && clean.len() > ext.len())
        })
    {
        push_unique(&mut required, "write_file");
    }

    // Schedules & routines
    if contains_affirmative(
        q,
        &[
            "agende ",
            "agendar ",
            "schedule ",
            "crie uma rotina",
            "criar uma rotina",
            "create a routine",
            "create routine",
        ],
    ) {
        push_unique(&mut required, "create_schedule");
    }

    // Team / workflow creation
    if contains_affirmative(q, &["crie uma equipe", "create a team"]) {
        push_unique(&mut required, "create_team");
    }
    if contains_affirmative(
        q,
        &[
            "crie uma automação",
            "crie uma automacao",
            "create a workflow",
        ],
    ) {
        push_unique(&mut required, "draft_workflow");
    }

    // Folder organization / move
    if contains_affirmative(
        q,
        &[
            "organize os arquivos",
            "organizar os arquivos",
            "organize a pasta",
            "organizar a pasta",
            "organize files",
            "organize the folder",
            "organize folder",
            "mova os arquivos",
            "mover os arquivos",
            "move the files",
            "move files",
            "separe em pastas",
            "sort files into folders",
        ],
    ) {
        push_unique(&mut required, "organize_files");
    }

    // Terminal commands
    if asks_for_command(q) {
        push_unique(&mut required, "run_command");
    }

    // Web research (excluding local email/file reading)
    if contains_affirmative(
        q,
        &[
            "pesquise ",
            "pesquisar ",
            "search for ",
            "search the web",
            "research ",
            "busque na web",
            "busque fontes",
            "procure na internet",
            "look up online",
            "consulte a documentação",
            "check official docs",
        ],
    ) {
        push_unique(&mut required, "web_research");
    }

    // Outbound & third-party actions
    let send = contains_affirmative(q, &["envie ", "enviar ", "mande ", "send "]);
    if send && q.contains("telegram") {
        push_unique(&mut required, "telegram.send");
    }
    if send && q.contains("discord") {
        push_unique(&mut required, "discord.send");
    }
    if q.contains("gmail") || q.contains("e-mail") || q.contains("email") {
        if q.contains("rascunho") || q.contains("draft") {
            push_unique(&mut required, "gmail.draft");
        } else if q.contains("responda ") || q.contains("reply ") {
            push_unique(&mut required, "gmail.reply");
        } else if send && !q.contains("telegram") && !q.contains("discord") {
            push_unique(&mut required, "gmail.send");
        }
    }
    if contains_affirmative(q, &["crie ", "create ", "abra ", "open "]) {
        if q.contains("branch") {
            push_unique(&mut required, "github.branch");
        }
        if q.contains("pull request") || q.contains(" um pr ") || q.contains(" a pr ") {
            push_unique(&mut required, "github.pr");
        }
        if q.contains("issue") {
            push_unique(&mut required, "github.issue");
        }
        if q.contains("evento") || q.contains("calendar event") {
            push_unique(&mut required, "calendar.create");
        }
    }

    required
}

/// Validates a readable HTTP 2xx web source returned by `intelligent_navigate`,
/// `browser`, or `browser_inspect`. `intelligent_search` never produces a web source.
pub(crate) fn verified_web_source(action: &str, raw_result: &str) -> Option<(String, String)> {
    if !matches!(action, "intelligent_navigate" | "browser") {
        return None;
    }
    let v: Value = serde_json::from_str(raw_result).ok()?;
    if !crate::intelligent_browser::successful_page(&v) {
        return None;
    }
    let (url_raw, text) = match action {
        "browser" if v["read"] == true => (
            v["source"].as_str()?,
            v["observations"].as_array()?.last()?.as_str()?,
        ),
        "intelligent_navigate" => (
            v.get("finalUrl")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .or_else(|| v.get("url").and_then(Value::as_str))?,
            v.get("mainContent")
                .or_else(|| v.get("main_content"))
                .or_else(|| v.get("main_text"))
                .and_then(Value::as_str)?,
        ),
        _ => return None,
    };
    let title = v["title"].as_str().unwrap_or_default();
    if !crate::intelligent_browser::readable_page(title, text) {
        return None;
    }
    let mut parsed = reqwest::Url::parse(url_raw.trim()).ok()?;
    let public_https = crate::intelligent_browser::validate_navigation_url(parsed.as_str()).is_ok();
    let local_fixture_http = parsed.scheme() == "http" && super::browser_url_allowed(&parsed);
    if !public_https && !local_fixture_http {
        return None;
    }
    parsed.set_query(None);
    parsed.set_fragment(None);
    let clean_url = parsed.to_string();
    crate::storage::reject_secret(&clean_url).ok()?;
    let snippet_words: String = text
        .split_whitespace()
        .take(18)
        .collect::<Vec<_>>()
        .join(" ");
    let excerpt: String = format!("{title} {snippet_words}")
        .trim()
        .replace(" · ", " ")
        .chars()
        .take(160)
        .collect();
    Some((clean_url, excerpt))
}

fn extract_first_url(goal: &str) -> Option<String> {
    for raw in goal.split_whitespace() {
        let tok = raw.trim_matches(|c: char| {
            matches!(c, '`' | '"' | '\'' | ',' | '.' | ';' | '(' | ')' | '[' | ']' | '<' | '>')
        });
        if tok.starts_with("https://") || tok.starts_with("http://") {
            if let Ok(parsed) = reqwest::Url::parse(tok) {
                if crate::intelligent_browser::validate_navigation_url(parsed.as_str()).is_ok()
                    || super::browser_url_allowed(&parsed)
                {
                    return Some(tok.to_string());
                }
            }
        }
    }
    None
}

fn extract_explicit_command(goal: &str) -> Option<String> {
    let lower = goal.to_lowercase();
    for marker in [
        "o comando ",
        "the command ",
        "execute ",
        "run ",
        "rode ",
        "executar ",
    ] {
        if let Some(pos) = lower.find(marker) {
            let tail = goal[pos + marker.len()..].trim();
            if let Some(rest) = tail.strip_prefix('`') {
                if let Some((cmd, _)) = rest.split_once('`') {
                    if !cmd.trim().is_empty() {
                        return Some(cmd.trim().to_string());
                    }
                }
            }
            let first = tail.split_whitespace().next().unwrap_or("");
            let second = tail.split_whitespace().nth(1).unwrap_or("");
            let clean_first = first.trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | ',' | '.' | ';'));
            if matches!(
                clean_first.to_lowercase().as_str(),
                "node" | "python" | "python3" | "npm" | "pnpm" | "cargo" | "git" | "bash" | "sh" | "pwsh" | "ls" | "cat" | "echo"
            ) {
                let clean_second = second.trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | ',' | '.' | ';'));
                let mut cmd = clean_first.to_string();
                if !clean_second.is_empty()
                    && !matches!(
                        clean_second.to_lowercase().as_str(),
                        "no" | "in" | "and" | "e" | "na" | "em" | "agora" | "now"
                    )
                {
                    cmd.push(' ');
                    cmd.push_str(clean_second);
                }
                return Some(cmd);
            }
        }
    }
    None
}

/// Explicit fallback converter used ONLY when the AI interpreter cannot be reached.
/// Extracts explicit targets (filename, URL, command) so even degraded runs enforce relevance.
pub(crate) fn infer_fallback_requirements(goal: &str) -> Vec<super::plan::Requirement> {
    use super::plan::{Requirement, RequirementKind};
    let ops = infer_goal_obligations(goal);
    let files = extract_claimed_filenames(goal);
    let first_url = extract_first_url(goal);
    let explicit_cmd = extract_explicit_command(goal);

    let mut reqs = Vec::new();
    for (idx, op) in ops.into_iter().enumerate() {
        let id = format!("floor-{idx}");
        let (kind, detail) = match op {
            "web_research" => (RequirementKind::WebSource, first_url.clone()),
            "write_file" => (
                RequirementKind::FileWritten,
                files
                    .iter()
                    .find(|f| !f.to_lowercase().ends_with(".pdf"))
                    .cloned(),
            ),
            "create_pdf" => (
                RequirementKind::PdfCreated,
                files
                    .iter()
                    .find(|f| f.to_lowercase().ends_with(".pdf"))
                    .cloned(),
            ),
            "organize_files" => {
                let lower = goal.to_lowercase();
                if (lower.contains("crie a pasta") || lower.contains("create folder"))
                    && !lower.contains("mova")
                    && !lower.contains("move")
                    && !lower.contains("organize")
                {
                    (RequirementKind::DirCreated, None)
                } else {
                    (RequirementKind::FileMoved, None)
                }
            }
            "run_command" => (RequirementKind::CommandRan, explicit_cmd.clone()),
            other => match RequirementKind::parse(other) {
                Some(k) => (k, None),
                None => continue,
            },
        };
        reqs.push(Requirement::new(&id, kind, detail));
    }
    reqs
}

pub(crate) fn obligation_satisfied(
    op: &str,
    completed: &HashSet<String>,
    receipts: &[VerifiedReceipt],
) -> bool {
    match op {
        "web_research" => {
            completed.contains("intelligent_search")
                || completed.contains("intelligent_navigate")
                || completed.contains("browser")
                || completed.contains("browser_inspect")
                || receipts.iter().any(|r| {
                    r.verified
                        && matches!(
                            r.category,
                            EvidenceCategory::WebSearch | EvidenceCategory::WebNavigate
                        )
                })
        }
        "organize_files" => {
            completed.contains("move_file")
                || completed.contains("create_dir")
                || receipts.iter().any(|r| {
                    r.verified
                        && matches!(
                            r.category,
                            EvidenceCategory::FileMove | EvidenceCategory::DirCreate
                        )
                })
        }
        "write_file" => {
            completed.contains("write_file")
                || completed.contains("create_pdf")
                || receipts.iter().any(|r| {
                    r.verified
                        && matches!(
                            r.category,
                            EvidenceCategory::FileWrite | EvidenceCategory::PdfCreate
                        )
                })
        }
        "run_command" => {
            completed.contains("run_command")
                || receipts
                    .iter()
                    .any(|r| r.verified && r.category == EvidenceCategory::CommandExec && r.exit_code == Some(0))
        }
        other => completed.contains(other),
    }
}

fn extract_claimed_filenames(text: &str) -> Vec<String> {
    const EXTS: &[&str] = &[
        ".md", ".txt", ".pdf", ".json", ".csv", ".cjs", ".js", ".ts", ".rs", ".py", ".html",
    ];
    let mut files = Vec::new();
    for raw in text.split_whitespace() {
        let token = raw.trim_matches(|c: char| {
            matches!(c, '`' | '"' | '\'' | ',' | '.' | ';' | ':' | '(' | ')' | '[' | ']' | '*' | '!')
        });
        if token.contains("://") || token.contains('@') || token.len() < 4 || token.len() > 140 {
            continue;
        }
        let lower = token.to_lowercase();
        if EXTS.iter().any(|ext| lower.ends_with(ext) && lower.len() > ext.len())
            && !token.contains("..")
            && !files.iter().any(|f| f == token)
        {
            files.push(token.to_string());
        }
    }
    files
}

/// Checks a candidate completion reply against verified receipts and the real workspace disk.
/// Returns a list of unverified claim diagnostics; an empty vec means the reply is grounded.
pub(crate) fn audit_completion_claims(
    reply: &str,
    receipts: &[VerifiedReceipt],
    completed: &HashSet<String>,
    workspace: &Path,
    ws_mgr: &WorkspaceManager,
) -> Vec<String> {
    let lower = reply.to_lowercase();
    let mut violations = Vec::new();

    let has_file_write = obligation_satisfied("write_file", completed, receipts);
    let has_move_or_dir = obligation_satisfied("organize_files", completed, receipts);
    let has_cmd_ok = obligation_satisfied("run_command", completed, receipts);
    let has_web = obligation_satisfied("web_research", completed, receipts);
    let has_schedule = completed.contains("create_schedule")
        || completed.contains("manage_schedule")
        || completed.contains("watch_actions")
        || receipts.iter().any(|r| {
            r.verified
                && matches!(
                    r.category,
                    EvidenceCategory::ScheduleCreate | EvidenceCategory::ScheduleManage
                )
        });

    let claims_file_saved = contains_affirmative(
        &lower,
        &[
            "salvei o arquivo",
            "salvei em ",
            "salvei o relatório",
            "salvei o relatorio",
            "criei o arquivo",
            "criei o relatório",
            "criei o relatorio",
            "arquivo salvo",
            "arquivo criado",
            "relatório salvo",
            "relatorio salvo",
            "pdf criado",
            "pdf salvo",
            "saved the file",
            "saved to ",
            "saved the report",
            "created the file",
            "wrote the file",
            "file saved",
            "file created",
            "report saved",
        ],
    );
    if claims_file_saved {
        if !has_file_write {
            violations.push(
                "Reply claims a file/report was created or saved, but no verified write_file/create_pdf receipt exists.".into(),
            );
        } else {
            // Every filename named in a file-saving claim must exist non-empty on
            // disk AND match a verified receipt on whole path components.
            for candidate in extract_claimed_filenames(reply) {
                let exists_non_empty = ws_mgr
                    .resolve_confined_path(workspace, &candidate)
                    .ok()
                    .is_some_and(|resolved| {
                        resolved
                            .metadata()
                            .is_ok_and(|m| m.is_file() && m.len() > 0)
                    });
                if !exists_non_empty {
                    violations.push(format!(
                        "Claimed file `{candidate}` does not exist or is empty on disk."
                    ));
                    continue;
                }
                let matched_receipt = receipts.iter().any(|r| {
                    if !r.verified
                        || !matches!(
                            r.category,
                            EvidenceCategory::FileWrite
                                | EvidenceCategory::PdfCreate
                                | EvidenceCategory::FileMove
                        )
                    {
                        return false;
                    }
                    let reported = if r.category == EvidenceCategory::FileMove {
                        r.target
                            .rsplit("->")
                            .next()
                            .unwrap_or(&r.target)
                            .trim()
                    } else {
                        r.target.trim()
                    };
                    super::plan::subject_matches(&candidate, reported)
                });
                if !matched_receipt {
                    violations.push(format!(
                        "Claimed file `{candidate}` has no matching verified receipt in this run."
                    ));
                }
            }
        }
    }

    let claims_cmd_ran = contains_affirmative(
        &lower,
        &[
            "executei o comando",
            "rodei o comando",
            "comando executado",
            "executei no terminal",
            "executed the command",
            "ran the command",
            "command succeeded",
            "exit code 0",
            "saída 0",
            "testes passaram",
            "tests passed",
        ],
    );
    if claims_cmd_ran && !has_cmd_ok {
        violations.push(
            "Reply claims a terminal command or test succeeded, but no verified run_command receipt with exit=0 exists.".into(),
        );
    }

    let claims_web = contains_affirmative(
        &lower,
        &[
            "pesquisei na web",
            "busquei nas fontes",
            "acessei o site",
            "verifiquei as fontes oficiais",
            "searched the web",
            "fetched the page",
            "verified official sources",
        ],
    );
    if claims_web && !has_web {
        violations.push(
            "Reply claims web research was performed, but no verified search/navigation receipt exists.".into(),
        );
    }

    let claims_org = contains_affirmative(
        &lower,
        &[
            "organizei os arquivos",
            "movi os arquivos",
            "movi o arquivo",
            "criei a pasta",
            "organized the files",
            "moved the files",
            "moved the file",
            "created the folder",
        ],
    );
    if claims_org && !has_move_or_dir {
        violations.push(
            "Reply claims files/folders were moved or organized, but no verified move_file/create_dir receipt exists.".into(),
        );
    }

    let claims_schedule = contains_affirmative(
        &lower,
        &[
            "rotina criada",
            "criei a rotina",
            "agendei a tarefa",
            "scheduled the task",
            "created the routine",
        ],
    );
    if claims_schedule && !has_schedule {
        violations.push(
            "Reply claims a routine or schedule was created, but no verified schedule receipt exists.".into(),
        );
    }

    let claims_external = [
        ("enviei o e-mail", "gmail.send"),
        ("sent the email", "gmail.send"),
        ("enviei pelo telegram", "telegram.send"),
        ("sent via telegram", "telegram.send"),
        ("enviei no discord", "discord.send"),
        ("sent to discord", "discord.send"),
        ("abri o pull request", "github.pr"),
        ("opened the pull request", "github.pr"),
    ];
    for (phrase, req_op) in claims_external {
        if contains_affirmative(&lower, &[phrase]) && !completed.contains(req_op) {
            violations.push(format!(
                "Reply claims `{phrase}`, but no verified `{req_op}` receipt exists."
            ));
        }
    }

    violations
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn infers_natural_language_obligations_and_ignores_negations_and_questions() {
        assert_eq!(
            infer_goal_obligations("Pesquise APIs gratuitas de IA e salve um relatório"),
            vec!["write_file", "web_research"]
        );
        assert_eq!(
            infer_goal_obligations("Organize os arquivos da pasta em categorias"),
            vec!["organize_files"]
        );
        assert!(infer_goal_obligations("Como executar node localmente?").is_empty());
        assert!(infer_goal_obligations("Não execute o comando agora").is_empty());
        assert!(infer_goal_obligations("Oi Nubi, tudo bem?").is_empty());
        assert!(infer_goal_obligations("@team reply with done").is_empty());
    }

    #[test]
    fn audit_blocks_unverified_claims_and_allows_honest_or_verified_replies() {
        let tmp = tempfile::tempdir().unwrap();
        let ws_mgr = WorkspaceManager::new(tmp.path()).unwrap();
        let ws = ws_mgr.provision_agent_workspace("a1", "Nubi").unwrap();
        let empty_receipts = Vec::new();
        let empty_done = HashSet::new();

        // Hallucinated file save
        let v1 = audit_completion_claims(
            "Pronto! Salvei o arquivo relatorio.md com os dados.",
            &empty_receipts,
            &empty_done,
            &ws,
            &ws_mgr,
        );
        assert!(!v1.is_empty());

        // Honest refusal
        let v_honest = audit_completion_claims(
            "Não salvei o arquivo porque não tenho permissão. Não executei o comando.",
            &empty_receipts,
            &empty_done,
            &ws,
            &ws_mgr,
        );
        assert!(v_honest.is_empty(), "got {v_honest:?}");

        // Claimed command without receipt
        let v_cmd = audit_completion_claims(
            "Executei o comando e os testes passaram.",
            &empty_receipts,
            &empty_done,
            &ws,
            &ws_mgr,
        );
        assert!(!v_cmd.is_empty());

        let browser = json!({"status":200,"source":"https://example.org/guide?private=1",
            "read":true,"observations":["Free API for developers."]});
        let nav = build_receipt("browser", None, None, None, None, &browser.to_string(), &ws, &ws_mgr);
        assert!(nav.verified);
        assert_eq!(nav.target, "https://example.org/guide");
        let rejected = build_receipt("browser", None, None, None, None,
            &json!({"status":403,"source":"https://example.org/"}).to_string(), &ws, &ws_mgr);
        assert!(!rejected.verified);

        // Empty 0-byte file must NOT verify
        ws_mgr.write_text_file(&ws, "vazio.md", "").unwrap();
        let empty_receipt = build_receipt(
            "write_file",
            Some("vazio.md"),
            None,
            None,
            None,
            "vazio.md · 0 bytes ✓",
            &ws,
            &ws_mgr,
        );
        assert!(!empty_receipt.verified, "0-byte file must fail receipt verification");

        // Verified write receipt + file on disk
        ws_mgr.write_text_file(&ws, "relatorio.md", "# Report\nOK").unwrap();
        let receipt = build_receipt(
            "write_file",
            Some("relatorio.md"),
            None,
            None,
            None,
            "relatorio.md · 12 bytes ✓",
            &ws,
            &ws_mgr,
        );
        assert!(receipt.verified);
        assert!(receipt.artifact_hash.is_some());
        let mut done = HashSet::new();
        done.insert("write_file".into());
        let v_ok = audit_completion_claims(
            "Pronto! Salvei o arquivo relatorio.md com os dados.",
            &[receipt.clone()],
            &done,
            &ws,
            &ws_mgr,
        );
        assert!(v_ok.is_empty(), "got {v_ok:?}");

        // Unrelated receipt MUST NOT excuse claiming a nonexistent file was saved!
        let v_unrelated = audit_completion_claims(
            "Pronto! Salvei o arquivo fantasma.md com os dados.",
            &[receipt],
            &done,
            &ws,
            &ws_mgr,
        );
        assert!(
            !v_unrelated.is_empty(),
            "unrelated write receipt must not excuse fantasma.md"
        );
    }

    #[test]
    fn verified_web_source_accepts_only_readable_2xx_public_or_localhost_pages() {
        let ok_https = json!({
            "status": 200,
            "url": "https://example.org/guide?token=abc#sec",
            "title": "Free AI APIs",
            "mainContent": "Gemini Flash provides a free tier for testing."
        })
        .to_string();
        let (clean, excerpt) = verified_web_source("intelligent_navigate", &ok_https).unwrap();
        assert_eq!(clean, "https://example.org/guide");
        assert!(excerpt.contains("Free AI APIs"));

        // Localhost fixture allowed for local tests
        let ok_local = json!({
            "status": 200,
            "url": "http://127.0.0.1:4321/apis-ia",
            "title": "Local AI APIs",
            "main_text": "Gemini Flash Gratuito 15 RPM"
        })
        .to_string();
        assert!(verified_web_source("intelligent_navigate", &ok_local).is_some());

        // Search results never count as a read source
        assert!(verified_web_source("intelligent_search", &ok_https).is_none());

        // HTTP 404, empty body, bot challenge, and private LAN IP rejected
        for bad in [
            json!({"status": 404, "url": "https://example.org/missing", "title": "Not Found", "mainContent": "Page not found here"}),
            json!({"status": 200, "url": "https://example.org/empty", "title": "Empty", "mainContent": "   "}),
            json!({"status": 200, "url": "https://example.org/bot", "title": "Just a moment...", "mainContent": "Checking your browser before accessing"}),
            json!({"status": 200, "url": "http://192.168.1.10/admin", "title": "Router", "mainContent": "Private network admin panel"}),
        ] {
            assert!(
                verified_web_source("intelligent_navigate", &bad.to_string()).is_none(),
                "must reject {bad}"
            );
        }
    }
}
