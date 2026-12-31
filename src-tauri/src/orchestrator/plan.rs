// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Semantic coordination: intention, plan, execution, verification.
//!
//! This module replaces the phrase tables that used to decide what a request
//! meant. The four phases are separate on purpose, and only two of them involve
//! a model:
//!
//! | Phase | Who decides | What it produces |
//! | :--- | :--- | :--- |
//! | intention | the configured model, parsed and validated here | what is wanted, and what evidence would prove it |
//! | planning | the configured model, validated here against the real tool catalog | which tools achieve it |
//! | execution | the existing `goal_loop` | tool receipts |
//! | verification | **this module, deterministically** | which requirements have matching evidence |
//!
//! Three rules follow from that split and are what make it trustworthy:
//!
//! 1. **A model can describe work; it cannot certify it.** `verify` reads tool
//!    receipts and nothing else. Prose, a `finish` action, and a plan that says
//!    "done" are all just text to it.
//! 2. **Requirements are a closed set.** The model picks codes from
//!    [`RequirementKind`]; it cannot invent an obligation that only it can
//!    check, and it cannot drop one the backend knows it must honour.
//! 3. **Interpretation never grants permission.** An intention says what
//!    evidence is expected. It does not authorise a tool: every call still goes
//!    through `policy` and the approval queue in `step`.
//!
//! When the model cannot be reached, [`Intention::floor`] falls back to the old
//! phrase tables and says so in [`IntentionSource`], so a degraded run is
//! visible rather than silently weaker.

use crate::models::*;
use crate::providers::ChatTurn;
use serde_json::{json, Value};
use std::collections::HashSet;

/// A plan may not ask for more steps than this; it is a plan, not a backlog.
pub(crate) const MAX_STEPS: usize = 24;
/// Requirements per intention. Beyond this the objective is really several goals.
pub(crate) const MAX_REQUIREMENTS: usize = 8;
/// A plan that fails validation is sent back once with the reason, then the run
/// proceeds on the keyword floor rather than spending the budget on repairs.
pub(crate) const MAX_REPLANS: u8 = 1;
/// Consecutive rounds that execute something but satisfy no requirement. A
/// productive loop almost never does this twice in a row; a stuck one does it
/// forever, which is what this guard exists to stop.
pub(crate) const MAX_NO_GAIN_ROUNDS: u8 = 3;

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

/// The closed set of things a request can require evidence for.
///
/// Each variant answers one question: *which receipt proves this?* The answer is
/// a list of receipt prefixes, so verification is a lookup and never a judgement
/// call by the model.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum RequirementKind {
    /// A page whose readable text was actually returned, not a search hit.
    WebSource,
    /// A file that exists in the agent's workspace, read back independently.
    FileWritten,
    /// A PDF that starts with `%PDF-`.
    PdfCreated,
    /// A command that exited 0 without being cancelled.
    CommandRan,
    /// A schedule row the scheduler will actually pick up.
    ScheduleCreated,
    /// A workflow draft the automations screen can open.
    WorkflowDrafted,
    /// A team whose agents and room exist.
    TeamCreated,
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
    /// Every code the interpreter is allowed to emit, in one place.
    pub(crate) const ALL: &'static [RequirementKind] = &[
        RequirementKind::WebSource,
        RequirementKind::FileWritten,
        RequirementKind::PdfCreated,
        RequirementKind::CommandRan,
        RequirementKind::ScheduleCreated,
        RequirementKind::WorkflowDrafted,
        RequirementKind::TeamCreated,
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

    /// The code the model writes in its JSON and the prefix of the receipt that
    /// satisfies it. They are the same string on purpose: one vocabulary for the
    /// plan, the receipt and the error message.
    pub(crate) fn code(self) -> &'static str {
        match self {
            RequirementKind::WebSource => "web_source",
            RequirementKind::FileWritten => "write_file",
            RequirementKind::PdfCreated => "create_pdf",
            RequirementKind::CommandRan => "run_command",
            RequirementKind::ScheduleCreated => "create_schedule",
            RequirementKind::WorkflowDrafted => "draft_workflow",
            RequirementKind::TeamCreated => "create_team",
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

    /// Receipt prefixes that count. A web source is the one case with two: a
    /// deep read through the browser and one through the intelligent navigator
    /// both produce `web_source`, but a bare page interaction produces `browser`.
    fn receipts(self) -> &'static [&'static str] {
        match self {
            RequirementKind::WebSource => &["web_source"],
            RequirementKind::FileWritten => &["write_file"],
            RequirementKind::PdfCreated => &["create_pdf"],
            RequirementKind::CommandRan => &["run_command"],
            RequirementKind::ScheduleCreated => &["create_schedule"],
            RequirementKind::WorkflowDrafted => &["draft_workflow"],
            RequirementKind::TeamCreated => &["create_team"],
            RequirementKind::MemoryRecorded => &["remember_fact"],
            RequirementKind::BrowserAction => &["browser"],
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
        Self::ALL
            .iter()
            .copied()
            .find(|kind| kind.code() == code.trim())
    }

    /// Whether a requirement of this kind can name a specific subject — a path,
    /// a URL, a repository. Those are checked literally; a bare `write_file`
    /// receipt for the wrong file does not satisfy "save it as report.md".
    fn carries_detail(self) -> bool {
        matches!(
            self,
            RequirementKind::WebSource
                | RequirementKind::FileWritten
                | RequirementKind::PdfCreated
                | RequirementKind::BrowserAction
        )
    }

    /// A sentence a person reads when this evidence is missing.
    pub(crate) fn missing_text(self) -> &'static str {
        match self {
            RequirementKind::WebSource => "no page was actually read",
            RequirementKind::FileWritten => "the file was not written",
            RequirementKind::PdfCreated => "the PDF was not created",
            RequirementKind::CommandRan => "no command completed successfully",
            RequirementKind::ScheduleCreated => "the schedule was not created",
            RequirementKind::WorkflowDrafted => "the workflow draft was not saved",
            RequirementKind::TeamCreated => "the team was not created",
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

/// One piece of evidence the objective demands.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Requirement {
    /// Short slug supplied by the interpreter, used by plan steps to say which
    /// requirement they serve. Unique inside one intention.
    pub id: String,
    pub kind: RequirementKind,
    /// The subject, when the kind carries one: a workspace path, an https URL.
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

    /// Whether one receipt proves this requirement.
    fn satisfied_by(&self, receipt: &str) -> bool {
        let Some(rest) = self
            .kind
            .receipts()
            .iter()
            .find_map(|prefix| receipt.strip_prefix(prefix))
        else {
            return false;
        };
        // A prefix match on "write_file" would also accept "write_file2"; the
        // receipt format is always "<tag> <detail>", so require the boundary.
        if !rest.is_empty() && !rest.starts_with(' ') {
            return false;
        }
        // A write receipt reads "write_file report.md · 13 bytes ✓": the subject
        // comes first and the status follows the separator, the same convention
        // `recheck_workspace_receipts` relies on.
        let subject = rest.split(" · ").next().unwrap_or(rest).trim();
        match (&self.detail, self.kind.carries_detail()) {
            (Some(detail), true) => subject_matches(detail, subject),
            _ => true,
        }
    }
}

/// Compare a requested subject with the subject a receipt reports.
///
/// Paths arrive absolute from the tool and relative from the user, so the
/// comparison accepts a full match, a case-insensitive match, or one form ending
/// at a path boundary of the other. It never accepts a different file that
/// merely shares a suffix of characters: `notes.md` must not match `mynotes.md`,
/// which is why the comparison is on whole path components.
fn subject_matches(requested: &str, reported: &str) -> bool {
    let normalize = |value: &str| {
        value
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

// ---------------------------------------------------------------------------
// Intention
// ---------------------------------------------------------------------------

/// Where the interpretation came from. A degraded run must be visible.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum IntentionSource {
    /// The configured provider interpreted the request.
    Model,
    /// The provider could not be used; the phrase tables decided instead.
    KeywordFloor,
}

#[derive(Clone, Debug)]
pub(crate) struct Intention {
    /// False for a request that is answerable in prose (a question, an opinion).
    pub work: bool,
    /// The objective restated in one sentence, so a resumed run knows what it
    /// was doing without replaying the chat.
    pub objective: String,
    pub requirements: Vec<Requirement>,
    pub source: IntentionSource,
}

impl Intention {
    /// A conversational request: nothing to execute, nothing to prove.
    pub(crate) fn conversation(objective: &str) -> Self {
        Self {
            work: false,
            objective: objective.chars().take(240).collect(),
            requirements: Vec::new(),
            source: IntentionSource::Model,
        }
    }

    pub(crate) fn codes(&self) -> Vec<&'static str> {
        self.requirements.iter().map(|r| r.kind.code()).collect()
    }

    /// The interpretation used when no provider can be reached, or when a plan
    /// cannot be repaired. It is the old phrase-table behaviour, kept as a floor
    /// and labelled as such.
    pub(crate) fn floor(goal: &str, tags: Vec<&'static str>) -> Self {
        let requirements = tags
            .into_iter()
            .filter_map(RequirementKind::parse)
            .enumerate()
            .map(|(index, kind)| Requirement::new(&format!("floor-{index}"), kind, None))
            .collect();
        Self {
            work: true,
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
    /// A tool name from the catalog, already checked against the agent's grants.
    pub action: String,
    /// What this step is for, in the user's language. Shown in the progress spine.
    pub purpose: String,
    /// Requirement ids this step is expected to prove.
    pub satisfies: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Plan {
    pub steps: Vec<PlannedStep>,
}

/// Why a plan was rejected. The message is written to be fed back to the model
/// verbatim, so it has to say what to change, not just that something is wrong.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum PlanError {
    Unreadable(String),
    Empty,
    TooManySteps(usize),
    UnknownTool(String),
    NotPermitted { action: String, permission: &'static str },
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

/// Validate a model-authored plan against reality.
///
/// This is the boundary the requirement "plans validated by the backend" means:
/// everything the model can get wrong about tools is rejected here, before a
/// single call is made, and the rejection is specific enough to be repaired.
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

/// What the receipts actually prove.
#[derive(Clone, Debug, Default)]
pub(crate) struct Verification {
    pub missing: Vec<String>,
}

impl Verification {
    pub(crate) fn is_complete(&self) -> bool {
        self.missing.is_empty()
    }

    /// One line for the model and for the chat, naming what is still unproven.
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

/// Decide, from receipts alone, which requirements the objective still lacks.
///
/// Deliberately pure: no provider, no clock, no database. That is what makes it
/// testable against false success, and what keeps the answer stable across a
/// resume.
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

/// Bounds against an unproductive loop.
///
/// The receipt fingerprint check in `goal_loop` stops the *same* call twice; this
/// stops a loop that keeps varying its calls without getting anywhere.
#[derive(Default)]
pub(crate) struct Progress {
    pub no_gain: u8,
    pub replans: u8,
}

impl Progress {
    /// Record a round. Returns `Err` with the reason the run should stop when it
    /// has gone too long without satisfying anything new.
    pub(crate) fn record(&mut self, gained: bool) -> Result<(), String> {
        if gained {
            self.no_gain = 0;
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

/// The interpreter's brief. It sees the requirement vocabulary and the granted
/// permissions, and nothing else — no chat history, so a long conversation
/// cannot dilute the current objective.
pub(crate) fn intention_prompt(goal: &str, agent: &AgentProfile) -> Vec<ChatTurn> {
    let codes: Vec<&str> = RequirementKind::ALL.iter().map(|k| k.code()).collect();
    let granted: Vec<&str> = crate::orchestrator::tools::CATALOG
        .iter()
        .filter(|tool| agent.allowed_tools.iter().any(|t| t == tool.permission))
        .map(|tool| tool.name)
        .collect();
    let system = format!(
        "You interpret a request for a desktop agent before any tool runs. Reply with ONE JSON object and nothing else:\n\
         {{\"work\":bool,\"objective\":string,\"requirements\":[{{\"id\":string,\"code\":string,\"detail\":string|null}}]}}\n\n\
         work is false only when the request is answerable in prose from what the agent already knows \
         (a greeting, an explanation, an opinion, a question about itself). Anything that needs the \
         real world, a file, a command, the web, a message or a scheduled job is work=true.\n\n\
         requirements list what a skeptic would need to SEE for the request to be honestly complete. \
         Use only these codes: {codes:?}. Never invent a code. Each entry needs a short unique id \
         (a-z0-9-_), the code, and detail when the code names a subject: the exact workspace path for \
         write_file/create_pdf, the exact https URL for web_source, or null otherwise. At most {MAX_REQUIREMENTS}.\n\n\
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

/// The planner's brief. It receives the validated intention and the tool
/// manifest, and must map every requirement onto at least one permitted tool.
pub(crate) fn planning_prompt(intention: &Intention, agent: &AgentProfile) -> Vec<ChatTurn> {
    let manifest = crate::orchestrator::tools::manifest(agent, false);
    // Only the tools this agent may actually call: a plan that names a tool it
    // cannot use is rejected below, so offering them here would only waste a
    // repair round.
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

/// A correction brief after a rejected plan. It keeps the planning brief and
/// appends the exact reason, so the second attempt is a repair of a known defect
/// rather than another guess.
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

/// Pull the first JSON object out of a reply. Models add prose and fences even
/// when told not to; the plan is still the object, so it is read rather than
/// rejected on formatting.
fn json_object(raw: &str) -> Option<Value> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str(&raw[start..=end]).ok()
}

/// Parse and validate an interpreter reply.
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
    if !work {
        return Ok(Intention::conversation(&objective));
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
            // A requirement is not a place to smuggle a credential into a prompt
            // or a receipt.
            crate::storage::reject_secret(detail)
                .map_err(|_| format!("requirement {id} looked like it contained a secret"))?;
        }
        requirements.push(Requirement {
            id,
            kind,
            detail,
        });
    }
    Ok(Intention {
        work: true,
        objective,
        requirements,
        source: IntentionSource::Model,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal agent whose only interesting property is what it may call.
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

    // -- interpretation -----------------------------------------------------

    #[test]
    fn equivalent_requests_parse_to_the_same_requirements() {
        // Same intent, four surface forms, two languages, no shared keywords the
        // old tables could have matched on.
        for reply in [
            r#"{"work":true,"objective":"save notes","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            r#"{"work":true,"objective":"gravar notas","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            r#"{"work":true,"objective":"write it","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}"#,
            r#"Here is the plan:
```json
{"work":true,"objective":"notes","requirements":[{"id":"f","code":"write_file","detail":"notes.md"}]}
```"#,
        ] {
            let intention = parse_intention(reply).unwrap();
            assert!(intention.work);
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

    // -- plan validation ----------------------------------------------------

    #[test]
    fn a_valid_plan_maps_every_requirement() {
        let intention = Intention {
            work: true,
            objective: "research and save".into(),
            requirements: vec![
                web("w", "https://example.org"),
                file("f", "report.md"),
            ],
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

    // -- verification -------------------------------------------------------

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
        // Search results and page interactions never produce `web_source`.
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
        // An absolute path from the tool satisfies a relative request.
        assert!(verify(
            &requirements,
            &[r"write_file C:\work\agent\report.md".into()]
        )
        .is_complete());
        // And the receipt exactly as `goal_loop` writes it, status suffix and all.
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
    fn a_failed_command_leaves_no_receipt_and_so_proves_nothing() {
        // `goal_loop` only pushes a receipt for a command that exited 0, so the
        // verifier seeing no receipt is the honest reading of a failure.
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

    // -- loop guard ---------------------------------------------------------

    #[test]
    fn a_loop_that_gains_nothing_stops_instead_of_spending_the_budget() {
        let mut progress = Progress::default();
        assert!(progress.record(false).is_ok());
        assert!(progress.record(false).is_ok());
        let error = progress.record(false).unwrap_err();
        assert!(error.contains("without new evidence"), "{error}");
        // One productive round clears the count.
        assert!(progress.record(true).is_ok());
        assert_eq!(progress.no_gain, 0);
    }

    #[test]
    fn replanning_is_bounded() {
        let mut progress = Progress::default();
        assert!(progress.may_replan());
        assert!(!progress.may_replan());
    }
}
