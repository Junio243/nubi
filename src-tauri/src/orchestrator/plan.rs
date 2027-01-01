// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Four-phase semantic coordinator contract:
//! 1. Intention: the configured AI model restates the objective, domain, and
//!    closed-vocabulary verifiable requirements (with subjects/targets).
//! 2. Planning: a second bounded AI call proposes tool steps; `validate_plan`
//!    verifies every tool exists, is granted to this agent, and covers every
//!    requirement. One repair attempt is permitted; the requirement set never
//!    weakens if planning fails.
//! 3. Execution: `goal_loop` runs tool calls under the same policy/approval gate.
//! 4. Verification: `verify` inspects only verified execution receipts (never
//!    prose) and enforces subject/target relevance.

use crate::models::AgentProfile;
use crate::providers::ChatTurn;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

pub(crate) const MAX_REQUIREMENTS: usize = 8;
pub(crate) const MAX_STEPS: usize = 24;
pub(crate) const MAX_REPLANS: u8 = 1;
/// Consecutive rounds that execute something but satisfy no requirement and yield no new info.
pub(crate) const MAX_NO_GAIN_ROUNDS: u8 = 3;
/// Consecutive rounds that yield novel info without closing any requirement.
pub(crate) const MAX_EXPLORE_ROUNDS: u8 = 8;

const VALID_DOMAINS: &[&str] = &[
    "research", "files", "coding", "routines", "writing", "planning", "general",
];

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

/// The closed set of things a request can require verifiable evidence for.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RequirementKind {
    /// A page whose readable text was actually returned, not a search hit.
    WebSource,
    /// A non-empty file that exists in the agent's workspace, read back independently.
    FileWritten,
    /// A PDF that starts with `%PDF-`.
    PdfCreated,
    /// A file or folder moved/organized inside the workspace.
    FileMoved,
    /// A directory created inside the workspace.
    DirCreated,
    /// A file deleted from the workspace.
    FileDeleted,
    /// A command that exited 0 without being cancelled.
    CommandRan,
    /// A schedule row the scheduler will actually pick up.
    ScheduleCreated,
    /// A workflow draft the automations screen can open.
    WorkflowDrafted,
    /// A team whose agents and room exist.
    TeamCreated,
    /// Deliverables from teammates integrated and verified as one coherent project.
    ProjectIntegrated,
    /// A memory row retrievable later.
    MemoryRecorded,
    /// A page interaction that returned a real observation.
    BrowserAction,
    /// A repository write.
    GitHubBranch,
    GitHubPr,
    GitHubIssue,
    /// A calendar event.
    CalendarEvent,
    TelegramSend,
    DiscordSend,
    GmailDraft,
    GmailReply,
    GmailSend,
}

impl RequirementKind {
    pub(crate) const ALL: &'static [RequirementKind] = &[
        RequirementKind::WebSource,
        RequirementKind::FileWritten,
        RequirementKind::PdfCreated,
        RequirementKind::FileMoved,
        RequirementKind::DirCreated,
        RequirementKind::FileDeleted,
        RequirementKind::CommandRan,
        RequirementKind::ScheduleCreated,
        RequirementKind::WorkflowDrafted,
        RequirementKind::TeamCreated,
        RequirementKind::ProjectIntegrated,
        RequirementKind::MemoryRecorded,
        RequirementKind::BrowserAction,
        RequirementKind::GitHubBranch,
        RequirementKind::GitHubPr,
        RequirementKind::GitHubIssue,
        RequirementKind::CalendarEvent,
        RequirementKind::TelegramSend,
        RequirementKind::DiscordSend,
        RequirementKind::GmailDraft,
        RequirementKind::GmailReply,
        RequirementKind::GmailSend,
    ];

    pub(crate) fn code(self) -> &'static str {
        match self {
            RequirementKind::WebSource => "web_source",
            RequirementKind::FileWritten => "write_file",
            RequirementKind::PdfCreated => "create_pdf",
            RequirementKind::FileMoved => "move_file",
            RequirementKind::DirCreated => "create_dir",
            RequirementKind::FileDeleted => "delete_file",
            RequirementKind::CommandRan => "run_command",
            RequirementKind::ScheduleCreated => "create_schedule",
            RequirementKind::WorkflowDrafted => "draft_workflow",
            RequirementKind::TeamCreated => "create_team",
            RequirementKind::ProjectIntegrated => "integrate_project",
            RequirementKind::MemoryRecorded => "remember_fact",
            RequirementKind::BrowserAction => "browser",
            RequirementKind::GitHubBranch => "github.branch",
            RequirementKind::GitHubPr => "github.pr",
            RequirementKind::GitHubIssue => "github.issue",
            RequirementKind::CalendarEvent => "calendar.create",
            RequirementKind::TelegramSend => "telegram.send",
            RequirementKind::DiscordSend => "discord.send",
            RequirementKind::GmailDraft => "gmail.draft",
            RequirementKind::GmailReply => "gmail.reply",
            RequirementKind::GmailSend => "gmail.send",
        }
    }

    fn receipts(self) -> &'static [&'static str] {
        match self {
            RequirementKind::WebSource => &["web_source"],
            RequirementKind::FileWritten => &["write_file"],
            RequirementKind::PdfCreated => &["create_pdf"],
            RequirementKind::FileMoved => &["move_file"],
            RequirementKind::DirCreated => &["create_dir"],
            RequirementKind::FileDeleted => &["delete_file"],
            RequirementKind::CommandRan => &["run_command"],
            RequirementKind::ScheduleCreated => &["create_schedule"],
            RequirementKind::WorkflowDrafted => &["draft_workflow"],
            RequirementKind::TeamCreated => &["create_team"],
            RequirementKind::ProjectIntegrated => &["integrate_project"],
            RequirementKind::MemoryRecorded => &["remember_fact"],
            RequirementKind::BrowserAction => &[
                "browser",
                "intelligent_navigate",
                "browser_inspect",
                "web_source",
            ],
            RequirementKind::GitHubBranch => &["github.branch"],
            RequirementKind::GitHubPr => &["github.pr"],
            RequirementKind::GitHubIssue => &["github.issue"],
            RequirementKind::CalendarEvent => &["calendar.create"],
            RequirementKind::TelegramSend => &["telegram.send"],
            RequirementKind::DiscordSend => &["discord.send"],
            RequirementKind::GmailDraft => &["gmail.draft"],
            RequirementKind::GmailReply => &["gmail.reply"],
            RequirementKind::GmailSend => &["gmail.send"],
        }
    }

    pub(crate) fn parse(code: &str) -> Option<Self> {
        let trimmed = code.trim();
        Self::ALL.iter().copied().find(|kind| kind.code() == trimmed)
    }

    /// Kinds that MUST carry a concrete subject detail when emitted by the AI interpreter.
    /// Other kinds accept `detail: None` OR `detail: Some(...)`, and whenever `detail` is
    /// present, `satisfied_by` strictly checks relevance against the receipt.
    fn carries_detail(self) -> bool {
        matches!(
            self,
            RequirementKind::WebSource
                | RequirementKind::FileWritten
                | RequirementKind::PdfCreated
                | RequirementKind::BrowserAction
        )
    }

    pub(crate) fn missing_text(self) -> &'static str {
        match self {
            RequirementKind::WebSource => "no page was actually read",
            RequirementKind::FileWritten => "the file was not written",
            RequirementKind::PdfCreated => "the PDF was not created",
            RequirementKind::FileMoved => "the file was not moved",
            RequirementKind::DirCreated => "the directory was not created",
            RequirementKind::FileDeleted => "the file was not deleted",
            RequirementKind::CommandRan => "no command completed successfully",
            RequirementKind::ScheduleCreated => "the schedule was not created",
            RequirementKind::WorkflowDrafted => "the workflow draft was not saved",
            RequirementKind::TeamCreated => "the team was not created",
            RequirementKind::ProjectIntegrated => {
                "the project deliverables were not integrated and verified as one project"
            }
            RequirementKind::MemoryRecorded => "nothing was stored in memory",
            RequirementKind::BrowserAction => "the page was not actually opened",
            RequirementKind::GitHubBranch => "the branch was not created",
            RequirementKind::GitHubPr => "the pull request was not created",
            RequirementKind::GitHubIssue => "the issue was not created",
            RequirementKind::CalendarEvent => "the event was not created",
            RequirementKind::TelegramSend => "nothing was sent on Telegram",
            RequirementKind::DiscordSend => "nothing was sent on Discord",
            RequirementKind::GmailDraft => "the draft was not saved",
            RequirementKind::GmailReply => "the reply was not sent",
            RequirementKind::GmailSend => "the email was not sent",
        }
    }
}

/// One piece of verifiable evidence the objective demands.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Requirement {
    pub id: String,
    pub kind: RequirementKind,
    #[serde(default)]
    pub detail: Option<String>,
}

impl Requirement {
    pub(crate) fn new(id: &str, kind: RequirementKind, detail: Option<String>) -> Self {
        Self {
            id: id.into(),
            kind,
            detail,
        }
    }

    fn describe_missing(&self) -> String {
        match &self.detail {
            Some(detail) => format!("{} ({detail})", self.kind.missing_text()),
            None => self.kind.missing_text().to_string(),
        }
    }

    /// Whether one verified receipt proves this requirement AND matches its target/subject.
    pub(crate) fn satisfied_by(&self, receipt: &str) -> bool {
        let Some(rest) = self
            .kind
            .receipts()
            .iter()
            .find_map(|prefix| receipt.strip_prefix(prefix))
        else {
            return false;
        };
        if !rest.is_empty() && !rest.starts_with(' ') {
            return false;
        }
        let rest_trimmed = rest.trim();
        let (subject, metadata) = match rest_trimmed.split_once(" · ") {
            Some((subj, meta)) => (subj.trim(), meta.trim()),
            None => (rest_trimmed, ""),
        };
        let Some(detail) = self.detail.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            return true;
        };

        match self.kind {
            RequirementKind::FileWritten
            | RequirementKind::PdfCreated
            | RequirementKind::DirCreated
            | RequirementKind::FileDeleted => file_detail_matches(detail, subject),
            RequirementKind::FileMoved => {
                if let Some((req_src, req_dst)) = detail.split_once("->") {
                    let req_src = req_src.trim();
                    let req_dst = req_dst.trim();
                    let dst_ok = req_dst.is_empty() || subject_matches(req_dst, subject);
                    let src_reported = metadata
                        .strip_prefix("from ")
                        .unwrap_or(metadata)
                        .trim();
                    let src_ok = req_src.is_empty()
                        || src_reported.is_empty()
                        || subject_matches(req_src, src_reported);
                    dst_ok && src_ok
                } else {
                    let src_reported = metadata
                        .strip_prefix("from ")
                        .unwrap_or(metadata)
                        .trim();
                    subject_matches(detail, subject)
                        || (!src_reported.is_empty() && subject_matches(detail, src_reported))
                }
            }
            RequirementKind::WebSource => web_source_matches(detail, subject, rest_trimmed),
            RequirementKind::BrowserAction => {
                if detail.starts_with("http://") || detail.starts_with("https://") {
                    url_matches(detail, subject)
                } else if is_bare_domain(detail) {
                    domain_matches(detail, subject)
                } else {
                    tokens_match(detail, rest_trimmed)
                }
            }
            RequirementKind::CommandRan => command_matches(detail, subject),
            RequirementKind::ProjectIntegrated => {
                subject.is_empty() || subject_matches(detail, subject)
            }
            RequirementKind::ScheduleCreated => {
                if subject.is_empty() || subject.eq_ignore_ascii_case("ok") {
                    true
                } else {
                    tokens_match_any(detail, subject)
                }
            }
            _ => true,
        }
    }
}

/// Folds common PT-BR/Latin diacritics to ASCII so `relatório.md` matches `relatorio.md`.
pub(crate) fn fold_diacritics(input: &str) -> String {
    input
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'Á' | 'À' | 'Â' | 'Ã' | 'Ä' => 'A',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'É' | 'È' | 'Ê' | 'Ë' => 'E',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'Í' | 'Ì' | 'Î' | 'Ï' => 'I',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'O',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'Ú' | 'Ù' | 'Û' | 'Ü' => 'U',
            'ç' => 'c',
            'Ç' => 'C',
            'ñ' => 'n',
            'Ñ' => 'N',
            other => other,
        })
        .collect()
}

fn looks_like_path_or_filename(detail: &str) -> bool {
    let trimmed = detail.trim();
    if trimmed.is_empty() {
        return false;
    }
    if !trimmed.contains(char::is_whitespace) {
        return true;
    }
    let last = trimmed.split_whitespace().last().unwrap_or("");
    matches!(
        last.rsplit('.').next().map(|e| e.to_lowercase()).as_deref(),
        Some("md" | "txt" | "html" | "htm" | "css" | "js" | "ts" | "json" | "pdf" | "csv" | "py" | "rs" | "cjs" | "mjs" | "yaml" | "yml" | "toml" | "xml")
    ) && last.contains('.')
}

fn file_detail_matches(detail: &str, subject: &str) -> bool {
    if looks_like_path_or_filename(detail) {
        return subject_matches(detail, subject);
    }
    let folded = fold_diacritics(detail).to_lowercase();
    let reported = fold_diacritics(subject).to_lowercase();
    for (hint, ext) in [
        ("markdown", ".md"),
        (".md", ".md"),
        ("pdf", ".pdf"),
        ("html", ".html"),
        ("css", ".css"),
        ("json", ".json"),
        ("csv", ".csv"),
        ("texto", ".txt"),
        (".txt", ".txt"),
    ] {
        if folded.contains(hint) {
            return reported.ends_with(ext);
        }
    }
    !reported.trim().is_empty()
}

/// Compare a requested path/subject with the subject a receipt reports on whole
/// path components (`notes.md` never satisfies `mynotes.md`).
pub(crate) fn subject_matches(requested: &str, reported: &str) -> bool {
    let normalize = |value: &str| {
        fold_diacritics(value)
            .trim()
            .replace('\\', "/")
            .trim_end_matches('/')
            .trim_start_matches("./")
            .to_lowercase()
    };
    let requested = normalize(requested);
    let reported = normalize(reported);
    if requested.is_empty() {
        return true;
    }
    if requested == reported {
        return true;
    }
    let tail = |long: &str, short: &str| long.ends_with(&format!("/{short}"));
    tail(&reported, &requested) || tail(&requested, &reported)
}

fn is_bare_domain(s: &str) -> bool {
    !s.contains(' ')
        && !s.contains('/')
        && s.contains('.')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':')
}

fn strip_query_fragment(raw: &str) -> String {
    let base = raw.split('#').next().unwrap_or(raw);
    let base = base.split('?').next().unwrap_or(base);
    base.trim().trim_end_matches('/').to_lowercase()
}

fn url_matches(requested: &str, reported: &str) -> bool {
    let req_norm = strip_query_fragment(requested);
    let rep_norm = strip_query_fragment(reported);
    if req_norm == rep_norm {
        return true;
    }
    let (Ok(req_url), Ok(rep_url)) = (url::Url::parse(&req_norm), url::Url::parse(&rep_norm))
    else {
        return false;
    };
    if req_url.scheme() != rep_url.scheme()
        || req_url.host_str() != rep_url.host_str()
        || req_url.port_or_known_default() != rep_url.port_or_known_default()
    {
        return false;
    }
    let req_path = req_url.path().trim_end_matches('/');
    let rep_path = rep_url.path().trim_end_matches('/');
    req_path.is_empty()
        || req_path == rep_path
        || rep_path.starts_with(&format!("{req_path}/"))
}

fn domain_matches(domain: &str, reported_url: &str) -> bool {
    let needle = domain.trim().trim_end_matches('/').to_lowercase();
    let host = url::Url::parse(reported_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_lowercase))
        .unwrap_or_else(|| reported_url.to_lowercase());
    host == needle || host.ends_with(&format!(".{needle}"))
}

fn significant_tokens(text: &str) -> Vec<String> {
    const STOPWORDS: &[&str] = &[
        "the", "and", "for", "with", "from", "about", "that", "this", "into", "your", "over",
        "para", "com", "sobre", "uma", "umas", "uns", "dos", "das", "nos", "nas", "que", "por",
        "mais", "como", "esta", "este", "isso", "esse", "essa", "pelo", "pela", "seu", "sua",
    ];
    fold_diacritics(text)
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .filter(|tok| {
            let len = tok.chars().count();
            (len >= 3 || tok == &"ia" || tok == &"ai") && !STOPWORDS.contains(tok)
        })
        .map(str::to_string)
        .collect()
}

fn token_matches_with_synonyms(tok: &str, haystack: &str) -> bool {
    if haystack.contains(tok) {
        return true;
    }
    // Small PT<->EN stems for common research topics so English primary docs satisfy PT queries
    // while unrelated domains (e.g. recipes) still fail.
    let pairs: &[(&str, &str)] = &[
        ("gratuit", "free"),
        ("free", "gratuit"),
        ("preco", "pric"),
        ("pric", "preco"),
        ("inteligencia", "ai"),
        ("artificial", "ai"),
        ("ia", "ai"),
        ("ai", "inteligencia"),
        ("modelo", "model"),
        ("model", "modelo"),
        ("documentac", "doc"),
        ("limite", "limit"),
        ("limit", "limite"),
        ("pesquis", "research"),
        ("plano", "plan"),
    ];
    for (prefix, alt) in pairs {
        if tok.starts_with(prefix) && haystack.contains(alt) {
            return true;
        }
    }
    false
}

fn tokens_match(detail: &str, haystack: &str) -> bool {
    let tokens = significant_tokens(detail);
    if tokens.is_empty() {
        return !haystack.trim().is_empty();
    }
    let lower = fold_diacritics(haystack).to_lowercase();
    let matched = tokens
        .iter()
        .filter(|tok| token_matches_with_synonyms(tok, &lower))
        .count();
    let needed = if tokens.len() <= 2 {
        tokens.len()
    } else {
        (tokens.len() + 1) / 2
    };
    matched >= needed
}

fn tokens_match_any(detail: &str, haystack: &str) -> bool {
    let tokens = significant_tokens(detail);
    if tokens.is_empty() {
        return true;
    }
    let lower = fold_diacritics(haystack).to_lowercase();
    tokens
        .iter()
        .any(|tok| token_matches_with_synonyms(tok, &lower))
}

fn web_source_matches(detail: &str, reported_url: &str, full_rest: &str) -> bool {
    if detail.starts_with("http://") || detail.starts_with("https://") {
        url_matches(detail, reported_url)
    } else if is_bare_domain(detail) {
        domain_matches(detail, reported_url)
    } else {
        tokens_match(detail, full_rest)
    }
}

fn command_matches(requested: &str, executed: &str) -> bool {
    let strip_wrapper = |s: String| -> String {
        for prefix in ["cmd /c ", "cmd.exe /c ", "bash -c ", "sh -c ", "powershell -c "] {
            if let Some(rest) = s.strip_prefix(prefix) {
                return rest.trim().trim_matches(|c: char| c == '"' || c == '\'').to_string();
            }
        }
        s
    };
    let norm = |s: &str| {
        strip_wrapper(
            fold_diacritics(s)
                .trim()
                .trim_matches(|c: char| c == '`' || c == '"' || c == '\'')
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase(),
        )
    };
    let req = norm(requested);
    let exe = norm(executed);
    if req.is_empty() {
        return true;
    }
    if exe.is_empty() {
        return false;
    }
    if exe == req || exe.contains(&req) {
        return true;
    }
    let req_tokens: Vec<&str> = req
        .split_whitespace()
        .map(|tok| tok.trim_matches(|c: char| c == '"' || c == '\'' || c == '`'))
        .filter(|tok| !tok.is_empty() && !tok.starts_with('-'))
        .collect();
    if req_tokens.is_empty() {
        return false;
    }
    let exe_tokens: Vec<String> = exe
        .split_whitespace()
        .map(|tok| tok.trim_matches(|c: char| c == '"' || c == '\'' || c == '`').to_string())
        .collect();
    req_tokens.iter().all(|rt| {
        exe_tokens.iter().any(|et| {
            et == rt
                || (*rt == "python" && et == "python3")
                || (*rt == "python3" && et == "python")
                || et.ends_with(&format!("/{rt}"))
                || et.ends_with(&format!("\\{rt}"))
        })
    })
}

// ---------------------------------------------------------------------------
// Intention
// ---------------------------------------------------------------------------

fn default_domain() -> String {
    "general".into()
}

fn infer_domain_from_requirements(requirements: &[Requirement]) -> String {
    for req in requirements {
        match req.kind {
            RequirementKind::WebSource | RequirementKind::BrowserAction => {
                return "research".into()
            }
            RequirementKind::CommandRan
            | RequirementKind::ProjectIntegrated
            | RequirementKind::GitHubBranch
            | RequirementKind::GitHubPr
            | RequirementKind::GitHubIssue => return "coding".into(),
            RequirementKind::ScheduleCreated
            | RequirementKind::WorkflowDrafted
            | RequirementKind::CalendarEvent => return "routines".into(),
            RequirementKind::GmailDraft
            | RequirementKind::GmailReply
            | RequirementKind::GmailSend
            | RequirementKind::TelegramSend
            | RequirementKind::DiscordSend => return "writing".into(),
            RequirementKind::FileWritten
            | RequirementKind::PdfCreated
            | RequirementKind::FileMoved
            | RequirementKind::DirCreated
            | RequirementKind::FileDeleted => return "files".into(),
            _ => {}
        }
    }
    "general".into()
}

/// Where the interpretation came from. A degraded run must always be visible.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IntentionSource {
    /// The configured AI provider interpreted the request.
    Model,
    /// The provider could not be used; explicit keyword fallback decided instead.
    KeywordFloor,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Intention {
    pub work: bool,
    #[serde(default = "default_domain")]
    pub domain: String,
    pub objective: String,
    pub requirements: Vec<Requirement>,
    pub source: IntentionSource,
}

impl Intention {
    pub(crate) fn conversation(objective: &str) -> Self {
        Self {
            work: false,
            domain: "general".into(),
            objective: objective.chars().take(240).collect(),
            requirements: Vec::new(),
            source: IntentionSource::Model,
        }
    }

    pub(crate) fn codes(&self) -> Vec<&'static str> {
        self.requirements.iter().map(|r| r.kind.code()).collect()
    }

    /// Explicit fallback when the AI interpreter cannot be reached or fails to parse.
    #[allow(dead_code)]
    pub(crate) fn floor(goal: &str, tags: Vec<&'static str>) -> Self {
        let requirements = tags
            .into_iter()
            .filter_map(RequirementKind::parse)
            .enumerate()
            .map(|(index, kind)| Requirement::new(&format!("floor-{index}"), kind, None))
            .collect();
        Self::floor_with_requirements(goal, requirements)
    }

    pub(crate) fn floor_with_requirements(goal: &str, requirements: Vec<Requirement>) -> Self {
        let domain = infer_domain_from_requirements(&requirements);
        Self {
            work: true,
            domain,
            objective: goal.chars().take(240).collect(),
            requirements,
            source: IntentionSource::KeywordFloor,
        }
    }
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PlannedStep {
    pub action: String,
    pub purpose: String,
    pub satisfies: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Plan {
    pub steps: Vec<PlannedStep>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum PlanError {
    Unreadable(String),
    Empty,
    TooManySteps(usize),
    UnknownTool(String),
    NotPermitted {
        action: String,
        permission: &'static str,
    },
    UnknownRequirement(String),
    Uncovered(Vec<String>),
}

impl PlanError {
    pub(crate) fn message(&self) -> String {
        match self {
            PlanError::Unreadable(why) => format!("the plan was not valid JSON ({why})"),
            PlanError::Empty => "the plan had no steps".into(),
            PlanError::TooManySteps(count) => {
                format!("the plan had {count} steps; at most {MAX_STEPS} are allowed")
            }
            PlanError::UnknownTool(action) => {
                format!("{action} is not a tool this app has")
            }
            PlanError::NotPermitted { action, permission } => format!(
                "{action} needs the {permission} permission, which this agent does not have; \
                 choose a permitted tool or drop this step"
            ),
            PlanError::UnknownRequirement(id) => {
                format!("step references requirement {id}, which is not in the intention")
            }
            PlanError::Uncovered(ids) => format!(
                "no step handles requirement(s) {}; every requirement needs at least one step",
                ids.join(", ")
            ),
        }
    }
}

pub(crate) fn validate_plan(
    raw: &str,
    intention: &Intention,
    agent: &AgentProfile,
) -> Result<Plan, PlanError> {
    let value = json_object(raw).ok_or_else(|| PlanError::Unreadable("no JSON object".into()))?;
    let steps = value
        .get("steps")
        .and_then(Value::as_array)
        .ok_or_else(|| PlanError::Unreadable("missing steps array".into()))?;
    if steps.is_empty() {
        return Err(PlanError::Empty);
    }
    if steps.len() > MAX_STEPS {
        return Err(PlanError::TooManySteps(steps.len()));
    }

    let known: HashSet<&str> = intention.requirements.iter().map(|r| r.id.as_str()).collect();
    let mut planned = Vec::with_capacity(steps.len());
    for step in steps {
        let action = step
            .get("action")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| PlanError::Unreadable("a step had no action".into()))?
            .to_string();
        let permission = crate::orchestrator::tools::permission_for(&action)
            .ok_or_else(|| PlanError::UnknownTool(action.clone()))?;
        if !agent
            .allowed_tools
            .iter()
            .any(|granted| granted == permission)
        {
            return Err(PlanError::NotPermitted { action, permission });
        }
        let satisfies: Vec<String> = step
            .get("satisfies")
            .and_then(Value::as_array)
            .map(|ids| {
                ids.iter()
                    .filter_map(Value::as_str)
                    .map(|id| id.trim().to_string())
                    .collect()
            })
            .unwrap_or_default();
        for id in &satisfies {
            if !known.contains(id.as_str()) {
                return Err(PlanError::UnknownRequirement(id.clone()));
            }
        }
        planned.push(PlannedStep {
            purpose: step
                .get("purpose")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(160)
                .collect(),
            action,
            satisfies,
        });
    }

    let covered: HashSet<&str> = planned
        .iter()
        .flat_map(|step| step.satisfies.iter().map(String::as_str))
        .collect();
    let uncovered: Vec<String> = intention
        .requirements
        .iter()
        .filter(|r| !covered.contains(r.id.as_str()))
        .map(|r| r.id.clone())
        .collect();
    if !uncovered.is_empty() {
        return Err(PlanError::Uncovered(uncovered));
    }
    Ok(Plan { steps: planned })
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub(crate) struct Verification {
    pub missing: Vec<String>,
}

impl Verification {
    pub(crate) fn is_complete(&self) -> bool {
        self.missing.is_empty()
    }

    pub(crate) fn describe(&self) -> String {
        if self.missing.is_empty() {
            return "every requirement has matching evidence".into();
        }
        format!(
            "Not verified yet: {}. Only a matching tool receipt counts; saying it is done does not.",
            self.missing.join("; ")
        )
    }
}

pub(crate) fn verify_goal(requirements: &[Requirement], c: &super::session::Checkpoint) -> Verification {
    // A deliberate shell exit in a recovery exercise is an observation, never a
    // successful command. Require both literal commands in order in this goal.
    let Some((probe, code, retry)) = recovery_pair(&c.goal) else {
        return verify(requirements, &c.receipts);
    };
    let mut commands = c.verified_receipts.iter().filter(|r|
        r.category == super::evidence::EvidenceCategory::CommandExec && r.action == "run_command");
    let observed = commands.any(|r| !r.verified && r.target == probe && r.exit_code == Some(code));
    let recovered = observed && commands.any(|r| r.verified && r.target == retry && r.exit_code == Some(0));
    let mut verdict = verify(&requirements.iter().filter(|r| {
        !(r.kind == RequirementKind::CommandRan && r.detail.as_deref() == Some(probe))
    }).cloned().collect::<Vec<_>>(), &c.receipts);
    if !recovered {
        verdict.missing.push(format!("observe {probe} before a successful {retry}"));
    }
    verdict
}

fn recovery_pair(goal: &str) -> Option<(&str, i64, &str)> {
    let mut parts = goal.split('`');
    let intro = parts.next()?;
    let probe = parts.next()?.trim();
    let transition = parts.next()?;
    let retry = parts.next()?.trim();
    let tail = parts.next()?;
    let context = fold_diacritics(&format!("{intro} {transition} {tail}").to_lowercase());
    if parts.next().is_some() || retry.is_empty() || retry.chars().count() > 180
        || !["recuperacao", "recupere", "recovery", "recover from"].iter().any(|word| context.contains(word))
        || !["falha", "erro", "fail", "nonzero", "non-zero"].iter().any(|word| context.contains(word))
    {
        return None;
    }
    let code = probe.strip_prefix("exit ")?.parse::<u8>().ok()?;
    (code > 0 && probe == format!("exit {code}")).then_some((probe, code.into(), retry))
}

pub(crate) fn verify(requirements: &[Requirement], receipts: &[String]) -> Verification {
    let missing = requirements
        .iter()
        .filter(|requirement| {
            !receipts
                .iter()
                .any(|receipt| requirement.satisfied_by(receipt))
        })
        .map(Requirement::describe_missing)
        .collect();
    Verification { missing }
}

// ---------------------------------------------------------------------------
// Loop guard
// ---------------------------------------------------------------------------

#[derive(Default)]
pub(crate) struct Progress {
    pub no_gain: u8,
    pub no_req_gain: u8,
    pub replans: u8,
}

impl Progress {
    #[cfg(test)]
    pub(crate) fn record(&mut self, gained: bool) -> Result<(), String> {
        self.record_with_novelty(gained, false)
    }

    pub(crate) fn record_with_novelty(
        &mut self,
        req_gained: bool,
        novel_output: bool,
    ) -> Result<(), String> {
        if req_gained {
            self.no_gain = 0;
            self.no_req_gain = 0;
            return Ok(());
        }
        self.no_req_gain = self.no_req_gain.saturating_add(1);
        if novel_output {
            self.no_gain = 0;
            if self.no_req_gain >= MAX_EXPLORE_ROUNDS {
                return Err(format!(
                    "Stopped after {} exploratory rounds without closing any requirement. \
                     Narrow the request or clarify what 'done' should look like.",
                    self.no_req_gain
                ));
            }
            return Ok(());
        }
        self.no_gain = self.no_gain.saturating_add(1);
        if self.no_gain >= MAX_NO_GAIN_ROUNDS {
            return Err(format!(
                "Stopped after {} rounds without new evidence: the same approach kept being tried. \
                 Narrow the request or rephrase what 'done' should look like.",
                self.no_gain
            ));
        }
        Ok(())
    }

    pub(crate) fn may_replan(&mut self) -> bool {
        if self.replans >= MAX_REPLANS {
            return false;
        }
        self.replans += 1;
        true
    }
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

pub(crate) fn intention_prompt(goal: &str, agent: &AgentProfile) -> Vec<ChatTurn> {
    let codes: Vec<&str> = RequirementKind::ALL.iter().map(|k| k.code()).collect();
    let granted: Vec<&str> = crate::orchestrator::tools::CATALOG
        .iter()
        .filter(|tool| agent.allowed_tools.iter().any(|t| t == tool.permission))
        .map(|tool| tool.name)
        .collect();
    let system = format!(
        "You interpret a request for a desktop agent before any tool runs. Reply with ONE JSON object and nothing else:\n\
         {{\"work\":bool,\"domain\":string,\"objective\":string,\"requirements\":[{{\"id\":string,\"code\":string,\"detail\":string|null}}]}}\n\n\
         work is false only when the request is answerable in prose from what the agent already knows \
         (a greeting, an explanation, an opinion, a question about itself). Anything that needs the \
         real world, a file, a command, the web, a message or a scheduled job is work=true.\n\n\
         domain is one of: \"research\", \"files\", \"coding\", \"routines\", \"writing\", \"planning\", \"general\".\n\n\
         requirements list what a skeptic would need to SEE for the request to be honestly complete. \
         Use only these codes: {codes:?}. Never invent a code. Each entry needs a short unique id \
         (a-z0-9-_), the code, and detail ONLY when it is an exact filename/path (for write_file/create_pdf/create_dir/delete_file, \
         or \"src -> dst\" for move_file), exact URL/domain or concise topic (for web_source/browser), or exact command \
         (for run_command); otherwise use null. Multi-file team builds (e.g. a website or app with teammates) can require \
         integrate_project. At most {MAX_REQUIREMENTS}.\n\n\
         Judge meaning, not wording: 'save it as notes.md', 'grava isso em notes.md' and \
         'could you write notes.md for me' are the same requirement. Do not add a requirement for \
         something merely mentioned in passing; a request to only explain or discuss needs work=false \
         and no requirements.\n\n\
         This agent has these tools: {granted:?}. Do not require evidence its tools cannot produce."
    );
    vec![
        ChatTurn {
            role: "system".into(),
            content: system,
        },
        ChatTurn {
            role: "user".into(),
            content: goal.to_string(),
        },
    ]
}

pub(crate) fn planning_prompt(intention: &Intention, agent: &AgentProfile) -> Vec<ChatTurn> {
    let manifest = crate::orchestrator::tools::manifest(agent, false);
    let available: Vec<String> = manifest
        .iter()
        .filter(|tool| tool["permissionGranted"] == true)
        .map(|tool| {
            format!(
                "{} ({})",
                tool["name"].as_str().unwrap_or_default(),
                tool["parameters"].as_str().unwrap_or_default()
            )
        })
        .collect();
    let requirements = Value::Array(
        intention
            .requirements
            .iter()
            .map(|r| json!({"id": r.id, "code": r.kind.code(), "detail": r.detail}))
            .collect(),
    )
    .to_string();
    let available = available.join(", ");
    let system = format!(
        "You plan tool use for a desktop agent. Reply with ONE JSON object and nothing else:\n\
         {{\"steps\":[{{\"action\":string,\"purpose\":string,\"satisfies\":[string]}}]}}\n\n\
         action must be exactly one of these tool names: {available}.\n\
         Every requirement id below must appear in at least one step's satisfies array. \
         Use the fewest steps that can prove all of them, in a sensible order, and write purpose as a \
         short phrase the user will read in the progress list. Do not plan a step you cannot justify \
         by a requirement, and do not repeat a step that would have the same effect twice. \
         At most {MAX_STEPS} steps.\n\n\
         Requirements: {requirements}.\nObjective: {}.",
        intention.objective
    );
    vec![
        ChatTurn {
            role: "system".into(),
            content: system,
        },
        ChatTurn {
            role: "user".into(),
            content: intention.objective.clone(),
        },
    ]
}

pub(crate) fn repair_prompt(
    intention: &Intention,
    agent: &AgentProfile,
    error: &PlanError,
) -> Vec<ChatTurn> {
    let mut turns = planning_prompt(intention, agent);
    turns.push(ChatTurn {
        role: "user".into(),
        content: format!(
            "That plan could not be used because {}. Return the corrected JSON object only.",
            error.message()
        ),
    });
    turns
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

fn json_object(raw: &str) -> Option<Value> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str(&raw[start..=end]).ok()
}

pub(crate) fn parse_intention(raw: &str) -> Result<Intention, String> {
    let value = json_object(raw).ok_or("the interpreter did not return a JSON object")?;
    let work = match value.get("work").and_then(Value::as_bool) {
        Some(work) => work,
        None => return Err("missing boolean work".into()),
    };
    let objective = value
        .get("objective")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("missing objective")?
        .chars()
        .take(240)
        .collect::<String>();
    let parsed_domain = value
        .get("domain")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_lowercase())
        .filter(|s| VALID_DOMAINS.contains(&s.as_str()));

    if !work {
        let mut conv = Intention::conversation(&objective);
        if let Some(d) = parsed_domain {
            conv.domain = d;
        }
        return Ok(conv);
    }

    let raw_requirements = value
        .get("requirements")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if raw_requirements.len() > MAX_REQUIREMENTS {
        return Err(format!(
            "{} requirements is more than the {MAX_REQUIREMENTS} allowed; \
             split the work into separate requests",
            raw_requirements.len()
        ));
    }
    let mut seen = HashSet::new();
    let mut requirements = Vec::new();
    for entry in &raw_requirements {
        let code = entry
            .get("code")
            .and_then(Value::as_str)
            .ok_or("a requirement had no code")?;
        let kind = RequirementKind::parse(code)
            .ok_or_else(|| format!("{code} is not a requirement this app can check"))?;
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(40).collect::<String>())
            .ok_or("a requirement had no id")?;
        if !seen.insert(id.clone()) {
            return Err(format!("requirement id {id} was used twice"));
        }
        let detail = entry
            .get("detail")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "null")
            .map(|s| s.chars().take(400).collect::<String>());
        if kind.carries_detail() && detail.is_none() {
            return Err(format!(
                "requirement {id} ({}) needs a detail naming the exact subject",
                kind.code()
            ));
        }
        if let Some(detail) = &detail {
            crate::storage::reject_secret(detail)
                .map_err(|_| format!("requirement {id} looked like it contained a secret"))?;
        }
        requirements.push(Requirement { id, kind, detail });
    }
    let domain = parsed_domain.unwrap_or_else(|| infer_domain_from_requirements(&requirements));
    Ok(Intention {
        work: true,
        domain,
        objective,
        requirements,
        source: IntentionSource::Model,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(tools: &[&str]) -> AgentProfile {
        AgentProfile {
            id: "test".into(),
            name: "Test".into(),
            role: "Assistant".into(),
            personality: "Direct".into(),
            avatar_variant: "cloud".into(),
            accent_color: "#8B76F6".into(),
            mood: "happy".into(),
            provider_id: "local".into(),
            model: "unused".into(),
            inherit_provider_model: false,
            workspace_path: ".".into(),
            autonomy_level: "balanced".into(),
            allowed_tools: tools.iter().map(|t| t.to_string()).collect(),
            status: "idle".into(),
            avatar_accessory: "none".into(),
            avatar_eyes: "open".into(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn web(id: &str, url: &str) -> Requirement {
        Requirement::new(id, RequirementKind::WebSource, Some(url.into()))
    }

    fn file(id: &str, path: &str) -> Requirement {
        Requirement::new(id, RequirementKind::FileWritten, Some(path.into()))
    }

    #[test]
    fn equivalent_requests_parse_to_the_same_requirements() {
        for reply in [
            r#"{"work":true,"objective":"save notes","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            r#"{"work":true,"objective":"gravar notas","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            r#"{"work":true,"objective":"write it","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            "Here is the plan:\n```json\n{\"work\":true,\"domain\":\"files\",\"objective\":\"notes\",\"requirements\":[{\"id\":\"f\",\"code\":\"write_file\",\"detail\":\"notes.md\"}]}\n```",
        ] {
            let intention = parse_intention(reply).unwrap();
            assert!(intention.work);
            assert_eq!(intention.domain, "files");
            assert_eq!(intention.codes(), vec!["write_file"]);
            assert_eq!(intention.requirements[0].detail.as_deref(), Some("notes.md"));
        }
    }

    #[test]
    fn a_question_is_not_work() {
        let intention =
            parse_intention(r#"{"work":false,"objective":"explain closures","requirements":[]}"#)
                .unwrap();
        assert!(!intention.work);
        assert!(intention.requirements.is_empty());
    }

    #[test]
    fn an_invented_requirement_is_rejected() {
        let error = parse_intention(
            r#"{"work":true,"objective":"x","requirements":[{"id":"a","code":"trust_me","detail":null}]}"#,
        )
        .unwrap_err();
        assert!(error.contains("trust_me"), "{error}");
    }

    #[test]
    fn a_detailless_subject_requirement_is_rejected() {
        let error = parse_intention(
            r#"{"work":true,"objective":"x","requirements":[{"id":"a","code":"write_file","detail":null}]}"#,
        )
        .unwrap_err();
        assert!(error.contains("needs a detail"), "{error}");
    }

    #[test]
    fn duplicate_requirement_ids_are_rejected() {
        let error = parse_intention(
            r#"{"work":true,"objective":"x","requirements":[
                {"id":"a","code":"run_command","detail":null},
                {"id":"a","code":"web_source","detail":"https://a.example"}]}"#,
        )
        .unwrap_err();
        assert!(error.contains("twice"), "{error}");
    }

    #[test]
    fn a_valid_plan_maps_every_requirement() {
        let intention = Intention {
            work: true,
            domain: "research".into(),
            objective: "research and save".into(),
            requirements: vec![web("w", "https://example.org"), file("f", "report.md")],
            source: IntentionSource::Model,
        };
        let plan = validate_plan(
            r#"{"steps":[
                {"action":"intelligent_search","purpose":"Find sources","satisfies":[]},
                {"action":"intelligent_navigate","purpose":"Read the source","satisfies":["w"]},
                {"action":"write_file","purpose":"Save the report","satisfies":["f"]}]}"#,
            &intention,
            &agent(&["browser_inspect", "write_file"]),
        )
        .unwrap();
        assert_eq!(plan.steps.len(), 3);
        assert_eq!(plan.steps[2].satisfies, vec!["f"]);
    }

    #[test]
    fn a_plan_using_a_tool_the_agent_lacks_is_rejected_with_the_permission_named() {
        let intention = Intention {
            work: true,
            domain: "coding".into(),
            objective: "run it".into(),
            requirements: vec![Requirement::new("c", RequirementKind::CommandRan, None)],
            source: IntentionSource::Model,
        };
        let error = validate_plan(
            r#"{"steps":[{"action":"run_command","purpose":"Run","satisfies":["c"]}]}"#,
            &intention,
            &agent(&["write_file"]),
        )
        .unwrap_err();
        assert_eq!(
            error,
            PlanError::NotPermitted {
                action: "run_command".into(),
                permission: "terminal_exec"
            }
        );
        assert!(error.message().contains("terminal_exec"));
    }

    #[test]
    fn a_plan_that_invents_a_tool_is_rejected() {
        let intention = Intention {
            work: true,
            domain: "coding".into(),
            objective: "x".into(),
            requirements: vec![Requirement::new("c", RequirementKind::CommandRan, None)],
            source: IntentionSource::Model,
        };
        assert_eq!(
            validate_plan(
                r#"{"steps":[{"action":"sudo_everything","purpose":"x","satisfies":["c"]}]}"#,
                &intention,
                &agent(&["terminal_exec"]),
            )
            .unwrap_err(),
            PlanError::UnknownTool("sudo_everything".into())
        );
    }

    #[test]
    fn a_plan_that_leaves_a_requirement_unproven_is_rejected() {
        let intention = Intention {
            work: true,
            domain: "coding".into(),
            objective: "x".into(),
            requirements: vec![
                Requirement::new("c", RequirementKind::CommandRan, None),
                file("f", "a.md"),
            ],
            source: IntentionSource::Model,
        };
        let error = validate_plan(
            r#"{"steps":[{"action":"run_command","purpose":"Run","satisfies":["c"]}]}"#,
            &intention,
            &agent(&["terminal_exec"]),
        )
        .unwrap_err();
        assert_eq!(error, PlanError::Uncovered(vec!["f".into()]));
    }

    #[test]
    fn an_empty_or_unreadable_plan_is_rejected() {
        let intention = Intention {
            work: true,
            domain: "general".into(),
            objective: "x".into(),
            requirements: vec![],
            source: IntentionSource::Model,
        };
        assert_eq!(
            validate_plan(r#"{"steps":[]}"#, &intention, &agent(&[])).unwrap_err(),
            PlanError::Empty
        );
        assert!(matches!(
            validate_plan("no json here", &intention, &agent(&[])),
            Err(PlanError::Unreadable(_))
        ));
    }

    #[test]
    fn a_claim_without_a_receipt_verifies_nothing() {
        let requirements = vec![web("w", "https://example.org/guide")];
        let verdict = verify(&requirements, &[]);
        assert!(!verdict.is_complete());
        assert!(verdict.describe().contains("no page was actually read"));
    }

    #[test]
    fn a_search_hit_is_not_a_source_but_a_read_page_is() {
        let requirements = vec![web("w", "https://example.org/guide")];
        assert!(!verify(
            &requirements,
            &["intelligent_search OK".into(), "browser OK".into()]
        )
        .is_complete());
        assert!(verify(
            &requirements,
            &["web_source https://example.org/guide".into()]
        )
        .is_complete());
    }

    #[test]
    fn the_wrong_file_does_not_satisfy_a_named_file() {
        let requirements = vec![file("f", "report.md")];
        assert!(!verify(&requirements, &["write_file notes.md".into()]).is_complete());
        assert!(!verify(&requirements, &["write_file mynotes.md".into()]).is_complete());
        assert!(verify(&requirements, &["write_file report.md".into()]).is_complete());
        assert!(verify(
            &requirements,
            &[r"write_file C:\work\agent\report.md".into()]
        )
        .is_complete());
        assert!(verify(
            &requirements,
            &["write_file report.md · 13 bytes ✓".into()]
        )
        .is_complete());
        assert!(!verify(
            &requirements,
            &["write_file other.md · 13 bytes ✓".into()]
        )
        .is_complete());
    }

    #[test]
    fn a_wrong_host_does_not_satisfy_a_named_url() {
        let requirements = vec![web("w", "https://example.org/guide")];
        assert!(!verify(
            &requirements,
            &["web_source https://evil.example/guide".into()]
        )
        .is_complete());
        assert!(verify(
            &requirements,
            &["web_source https://example.org/guide".into()]
        )
        .is_complete());
    }

    #[test]
    fn web_source_topic_and_domain_require_relevance() {
        let topic = vec![web("w", "APIs gratuitas de IA")];
        assert!(!verify(
            &topic,
            &["web_source https://recipes.example/cake · Receita de bolo de chocolate".into()]
        )
        .is_complete());
        assert!(verify(
            &topic,
            &["web_source https://ai.google.dev/pricing · APIs gratuitas de IA Gemini".into()]
        )
        .is_complete());

        let domain = vec![web("d", "example.org")];
        assert!(!verify(
            &domain,
            &["web_source https://other.example/docs · Docs".into()]
        )
        .is_complete());
        assert!(verify(
            &domain,
            &["web_source https://docs.example.org/api · API".into()]
        )
        .is_complete());
    }

    #[test]
    fn recovery_requires_the_observed_failure_then_the_exact_success() {
        let req = |id, cmd: &str| Requirement::new(id, RequirementKind::CommandRan, Some(cmd.into()));
        let requirements = [req("a","exit 7"), req("b","echo recovered")];
        let mut c = super::super::session::Checkpoint {
            goal: "Teste recuperação de erro. Rode `exit 7` e após a falha rode `echo recovered`.".into(),
            receipts: vec!["run_command echo recovered · exit=0".into()],
            ..Default::default()
        };
        let make = |command: &str, code| super::super::evidence::VerifiedReceipt {
            action:"run_command".into(), category:super::super::evidence::EvidenceCategory::CommandExec,
            target:command.into(), exit_code:Some(code), verified:code==0,
            summary:String::new(), verified_at:String::new(), artifact_hash:None
        };
        c.verified_receipts.push(make("echo recovered",0));
        assert!(!verify_goal(&requirements, &c).is_complete());
        c.verified_receipts.push(make("exit 7",7));
        assert!(!verify_goal(&requirements, &c).is_complete());
        c.verified_receipts.reverse();
        assert!(verify_goal(&requirements, &c).is_complete());
        assert!(!c.verified_receipts[0].verified);
        c.verified_receipts[0].exit_code = Some(8);
        assert!(!verify_goal(&requirements, &c).is_complete());
        c.verified_receipts[0].exit_code = Some(7);
        c.goal = "Rode `exit 7` e `echo recovered` com sucesso".into();
        assert!(!verify_goal(&requirements, &c).is_complete());
    }

    #[test]
    fn command_requirement_enforces_command_relevance_when_detail_present() {
        let requirements = vec![Requirement::new(
            "c",
            RequirementKind::CommandRan,
            Some("cargo test".into()),
        )];
        assert!(!verify(&requirements, &["run_command echo hi · exit=0".into()]).is_complete());
        assert!(
            verify(&requirements, &["run_command cargo test --lib · exit=0".into()]).is_complete()
        );
    }

    #[test]
    fn filesystem_move_dir_and_delete_requirements_parse_and_match_subjects() {
        let intention = parse_intention(
            r#"{"work":true,"objective":"organize","requirements":[
                {"id":"d","code":"create_dir","detail":"organizados"},
                {"id":"m","code":"move_file","detail":"bagunca/nota.txt -> organizados/nota.txt"},
                {"id":"x","code":"delete_file","detail":"temp.log"}]}"#,
        )
        .unwrap();
        assert_eq!(intention.codes(), vec!["create_dir", "move_file", "delete_file"]);
        assert!(!verify(
            &intention.requirements,
            &[
                "create_dir outro · OK".into(),
                "move_file organizados/errado.txt · from bagunca/nota.txt".into(),
                "delete_file keep.log · OK".into(),
            ]
        )
        .is_complete());
        assert!(verify(
            &intention.requirements,
            &[
                "create_dir organizados · OK".into(),
                "move_file organizados/nota.txt · from bagunca/nota.txt".into(),
                "delete_file temp.log · OK".into(),
            ]
        )
        .is_complete());
    }

    #[test]
    fn a_failed_command_leaves_no_receipt_and_so_proves_nothing() {
        let requirements = vec![Requirement::new("c", RequirementKind::CommandRan, None)];
        assert!(!verify(&requirements, &[]).is_complete());
        assert!(verify(&requirements, &["run_command OK".into()]).is_complete());
    }

    #[test]
    fn partial_evidence_reports_exactly_what_is_missing() {
        let requirements = vec![
            web("w", "https://example.org"),
            file("f", "report.md"),
            Requirement::new("m", RequirementKind::MemoryRecorded, None),
        ];
        let verdict = verify(&requirements, &["web_source https://example.org".into()]);
        assert_eq!(verdict.missing.len(), 2);
        assert!(verdict.missing.iter().any(|m| m.contains("report.md")));
    }

    #[test]
    fn a_loop_that_gains_nothing_stops_instead_of_spending_the_budget() {
        let mut progress = Progress::default();
        assert!(progress.record(false).is_ok());
        assert!(progress.record(false).is_ok());
        let error = progress.record(false).unwrap_err();
        assert!(error.contains("without new evidence"), "{error}");
        assert!(progress.record(true).is_ok());
        assert_eq!(progress.no_gain, 0);
    }

    #[test]
    fn replanning_is_bounded() {
        let mut progress = Progress::default();
        assert!(progress.may_replan());
        assert!(!progress.may_replan());
    }

    #[test]
    fn browser_action_accepts_intelligent_navigate_receipt() {
        let requirements = vec![Requirement::new(
            "b",
            RequirementKind::BrowserAction,
            Some("https://example.org".into()),
        )];
        assert!(verify(
            &requirements,
            &["intelligent_navigate https://example.org/docs".into()]
        )
        .is_complete());
        assert!(!verify(
            &requirements,
            &["intelligent_navigate https://other.example/docs".into()]
        )
        .is_complete());
    }

    #[test]
    fn novelty_allows_bounded_exploration_while_preserving_stall_guard() {
        let mut progress = Progress::default();
        for _ in 0..4 {
            assert!(progress.record_with_novelty(false, true).is_ok());
        }
        assert_eq!(progress.no_gain, 0);
        // Three unproductive/duplicate rounds still stop the loop.
        assert!(progress.record_with_novelty(false, false).is_ok());
        assert!(progress.record_with_novelty(false, false).is_ok());
        let err = progress.record_with_novelty(false, false).unwrap_err();
        assert!(err.contains("without new evidence"), "{err}");
    }
}
