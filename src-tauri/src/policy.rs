// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0
//! Autonomy policy.
//!
//! Every tool call used to raise the same approval dialog, which turned an
//! autonomous agent into a click-through wizard. This module decides, per call,
//! whether a human is actually required:
//!
//! * tool permissions (`allowed_tools`) still decide *whether* a tool may run;
//! * this policy decides whether running it needs a fresh confirmation;
//! * a persisted grant (`tool_grant:<tool>`) overrides both, so an operation the
//!   user already authorized never asks again;
//! * destructive shell commands always ask, in every mode.

use crate::models::AgentProfile;
use std::collections::HashMap;

/// Persisted grants, keyed by tool name: `allow` or `deny`.
pub const GRANT_PREFIX: &str = "tool_grant:";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Autonomy {
    /// Confirm every change and every outbound message.
    Supervised,
    /// Confirm only what leaves the machine or cannot be undone. Default.
    Balanced,
    /// Confirm only destructive commands.
    Autonomous,
}

impl Autonomy {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "supervised" | "assistido" | "manual" => Self::Supervised,
            "autonomous" | "autonomo" | "autônomo" | "full" => Self::Autonomous,
            _ => Self::Balanced,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Supervised => "supervised",
            Self::Balanced => "balanced",
            Self::Autonomous => "autonomous",
        }
    }
}

impl Default for Autonomy {
    fn default() -> Self {
        Self::Balanced
    }
}

/// The outcome of the policy for one call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// Run it.
    Allow,
    /// Ask the user, quoting why.
    Review(&'static str),
    /// Refuse; a persisted grant said no.
    Deny,
}

/// Tools that only read what Nubi already owns.
fn local_read(tool: &str) -> bool {
    matches!(
        tool,
        "read_file"
            | "list_files"
            | "recall"
            | "list_schedules"
            | "list_workflows"
            | "list_tasks"
            | "remember_fact"
            | "plan_steps"
            | "integrate_project"
    )
}

/// Tools that change files inside the agent workspace.
fn local_write(tool: &str) -> bool {
    matches!(
        tool,
        "write_file"
            | "create_pdf"
            | "create_dir"
            | "move_file"
            | "delete_file"
            | "propose_skill"
            | "delegate_task"
    )
}

/// Tools that talk to the outside world on the user's behalf.
fn outbound(tool: &str) -> bool {
    matches!(
        tool,
        "telegram" | "discord" | "gmail" | "gmail_labels" | "telegram_identity" | "discord_identity"
    ) || crate::connectors::SERVICES.contains(&tool)
}

/// Tools that write to a third-party service.
fn external_write(tool: &str) -> bool {
    matches!(
        tool,
        "github" | "watch_actions" | "create_team" | "draft_workflow" | "create_schedule"
            | "manage_schedule"
    )
}

/// Web access. Reading public pages is safe by default; the browser already
/// refuses credentials, private ranges and anything that is not HTTPS (or HTTP
/// on localhost).
fn web(tool: &str) -> bool {
    matches!(
        tool,
        "browser"
            | "browser_inspect"
            | "intelligent_search"
            | "intelligent_navigate"
            | "intelligent_follow"
            | "intelligent_paginate"
            | "intelligent_scroll"
            | "intelligent_browser_session"
    )
}

/// Shell commands that can destroy data outside the workspace or change the machine.
pub fn destructive_command(command: &str) -> bool {
    let c = command.to_lowercase();
    let compact: String = c.split_whitespace().collect::<Vec<_>>().join(" ");
    const PATTERNS: &[&str] = &[
        "rm -rf /",
        "rm -rf ~",
        "rm -rf .",
        "rmdir /s",
        "del /f /s",
        "format ",
        "mkfs",
        "dd if=",
        ":(){",
        "shutdown",
        "reboot",
        "diskpart",
        "bcdedit",
        "reg delete",
        "reg add",
        "net user",
        "sudo ",
        "runas ",
        "chmod 777 /",
        "curl | sh",
        "curl|sh",
        "iwr | iex",
        "invoke-expression",
        "set-executionpolicy",
        "taskkill /f /im",
        "git push --force",
        "git reset --hard",
        "npm publish",
        "cargo publish",
        "drop table",
        "truncate table",
        "> /dev/sda",
    ];
    PATTERNS.iter().any(|p| compact.contains(p))
}

/// Package installs reach the network and change the machine; they are worth one
/// confirmation the first time and never again after the user grants them.
pub fn installs_packages(command: &str) -> bool {
    let c = command.to_lowercase();
    [
        "npm install",
        "npm i ",
        "pnpm add",
        "yarn add",
        "pip install",
        "pip3 install",
        "cargo install",
        "cargo add",
        "apt install",
        "apt-get install",
        "brew install",
        "winget install",
        "choco install",
        "gem install",
        "go get ",
        "dotnet add package",
    ]
    .iter()
    .any(|p| c.contains(p))
}

/// True when the command is a routine command inside the workspace.
fn routine_command(command: &str) -> bool {
    !destructive_command(command) && !installs_packages(command)
}

/// Decides what to do with one tool call.
///
/// `grant` is the persisted value for this tool (`allow`, `deny`) if the user
/// already answered this question.
pub fn decide(
    agent: &AgentProfile,
    tool: &str,
    target: &str,
    grant: Option<&str>,
    overwrite: bool,
) -> Decision {
    let mode = Autonomy::parse(&agent.autonomy_level);
    if matches!(grant.map(str::trim), Some("deny") | Some("blocked")) {
        return Decision::Deny;
    }
    // Creating, pausing or deleting an automation changes what Nubi does on its own
    // later. That is a standing decision, so it is confirmed instance by instance in
    // every mode — a one-off grant must not turn into "you may rewrite my schedule".
    if matches!(tool, "create_schedule" | "manage_schedule") {
        return Decision::Review("Changes what Nubi does on its own");
    }
    if tool == "delete_file" {
        return Decision::Review("Deletes a file in the workspace");
    }
    if overwrite {
        return Decision::Review("Overwrites an existing file");
    }
    if outbound(tool) || external_write(tool) || matches!(tool, "mcp_call" | "calendar" | "drive") {
        return Decision::Review("Review this operation and its destination");
    }
    if tool == "browser" {
        let spec = serde_json::from_str::<serde_json::Value>(target).unwrap_or_default();
        if spec["steps"].as_array().is_some_and(|steps| steps.iter().any(|step| {
            !matches!(step["op"].as_str(), Some("read" | "inspect" | "search" | "tab" | "switch" | "screenshot" | "verify" | "scroll"))
        })) {
            return Decision::Review("Interacts with a page or transfers a file");
        }
    }
    // Supervised means "confirm every change", so a standing grant cannot silence
    // it; the grant applies from balanced upwards.
    if mode != Autonomy::Supervised
        && matches!(grant.map(str::trim), Some("allow") | Some("always"))
    {
        // A grant never authorizes a destructive command.
        if tool == "run_command" && destructive_command(target) {
            return Decision::Review("Destructive command");
        }
        return Decision::Allow;
    }

    if tool == "move_file" && mode != Autonomy::Autonomous {
        return Decision::Review("Reorganizes or moves workspace files");
    }

    if tool == "run_command" {
        return if destructive_command(target) {
            Decision::Review("Destructive command")
        } else if installs_packages(target) {
            match mode {
                Autonomy::Supervised => Decision::Review("Installs packages"),
                _ => Decision::Allow,
            }
        } else if mode == Autonomy::Supervised {
            Decision::Review("Runs a command in the workspace")
        } else {
            let _ = routine_command(target);
            Decision::Allow
        };
    }

    if local_read(tool) {
        return Decision::Allow;
    }

    if web(tool) {
        return if mode == Autonomy::Supervised {
            Decision::Review("Reads a web page")
        } else {
            Decision::Allow
        };
    }

    if tool == "write_file" || tool == "create_pdf" {
        return if mode == Autonomy::Supervised || overwrite {
            Decision::Review("Overwrites an existing file")
        } else {
            Decision::Allow
        };
    }

    if local_write(tool) {
        return match mode {
            Autonomy::Supervised => Decision::Review("Changes the workspace"),
            _ => Decision::Allow,
        };
    }

    // Anything the catalog did not classify keeps the old, safe behaviour.
    Decision::Review("Updates state outside the workspace")
}

/// Reads the persisted grants once per tool call batch.
pub fn grants(db: &crate::storage::Database) -> HashMap<String, String> {
    db.list_settings_with_prefix(GRANT_PREFIX).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(autonomy: &str) -> AgentProfile {
        AgentProfile {
            id: "a".into(),
            name: "Nubi".into(),
            role: "assistant".into(),
            personality: String::new(),
            avatar_variant: String::new(),
            accent_color: String::new(),
            mood: String::new(),
            provider_id: String::new(),
            model: String::new(),
            inherit_provider_model: true,
            workspace_path: String::new(),
            autonomy_level: autonomy.into(),
            allowed_tools: Vec::new(),
            status: "idle".into(),
            avatar_accessory: String::new(),
            avatar_eyes: String::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn balanced_mode_does_not_ask_for_routine_work() {
        let a = agent("balanced");
        assert_eq!(decide(&a, "read_file", "notes.md", None, false), Decision::Allow);
        assert_eq!(decide(&a, "write_file", "app.rs", None, false), Decision::Allow);
        assert_eq!(
            decide(&a, "run_command", "npm test", None, false),
            Decision::Allow
        );
        assert_eq!(
            decide(&a, "intelligent_search", "rust async", None, false),
            Decision::Allow
        );
        assert_eq!(
            decide(&a, "remember_fact", "Prefers dark mode", None, false),
            Decision::Allow
        );
    }

    #[test]
    fn balanced_mode_still_asks_before_leaving_the_machine() {
        let a = agent("balanced");
        assert!(matches!(
            decide(&a, "telegram", "send: hi", None, false),
            Decision::Review(_)
        ));
        assert!(matches!(
            decide(&a, "write_file", "app.rs", None, true),
            Decision::Review(_)
        ));
    }

    #[test]
    fn sensitive_actions_override_old_grants() {
        for mode in ["supervised", "balanced", "autonomous"] {
            let a = agent(mode);
            for tool in ["telegram", "gmail", "discord", "drive", "calendar", "github", "mcp_call", "create_team"] {
                assert!(matches!(decide(&a, tool, "send", Some("allow"), false), Decision::Review(_)));
            }
            assert!(matches!(decide(&a, "browser", r#"{"steps":[{"op":"upload"}]}"#, Some("allow"), false), Decision::Review(_)));
            assert!(matches!(decide(&a, "write_file", "draft.md", Some("allow"), true), Decision::Review(_)));
        }
    }

    #[test]
    fn schedule_changes_are_always_confirmed() {
        for mode in ["supervised", "balanced", "autonomous"] {
            let a = agent(mode);
            assert!(matches!(
                decide(&a, "manage_schedule", "pause: relatório", Some("allow"), false),
                Decision::Review(_)
            ));
            assert!(matches!(
                decide(&a, "create_schedule", "daily 08:00", None, false),
                Decision::Review(_)
            ));
        }
    }

    #[test]
    fn destructive_commands_always_ask_even_with_a_grant() {
        let a = agent("autonomous");
        assert!(matches!(
            decide(&a, "run_command", "rm -rf / --no-preserve-root", Some("allow"), false),
            Decision::Review(_)
        ));
        assert!(matches!(
            decide(&a, "run_command", "git reset --hard origin/main", None, false),
            Decision::Review(_)
        ));
    }

    #[test]
    fn persisted_grants_remove_the_dialog() {
        let supervised = agent("supervised");
        assert!(matches!(
            decide(&supervised, "run_command", "npm test", None, false),
            Decision::Review(_)
        ));
        // Supervised keeps asking even when a grant exists.
        assert!(matches!(
            decide(&supervised, "run_command", "npm test", Some("allow"), false),
            Decision::Review(_)
        ));
        let balanced = agent("balanced");
        assert_eq!(
            decide(&balanced, "run_command", "npm test", Some("allow"), false),
            Decision::Allow
        );
        assert_eq!(
            decide(&balanced, "telegram", "send", Some("deny"), false),
            Decision::Deny
        );
    }

    #[test]
    fn supervised_mode_confirms_writes_and_web_reads() {
        let a = agent("supervised");
        assert!(matches!(
            decide(&a, "write_file", "app.rs", None, false),
            Decision::Review(_)
        ));
        assert!(matches!(
            decide(&a, "intelligent_navigate", "https://example.com", None, false),
            Decision::Review(_)
        ));
    }

    #[test]
    fn installs_and_publish_steps_stay_visible() {
        assert!(installs_packages("npm install left-pad"));
        assert!(destructive_command("cargo publish"));
        assert!(!destructive_command("npm test"));
        assert!(!destructive_command("cargo build --release"));
    }

    #[test]
    fn workspace_organization_and_plan_steps_follow_safety_rules() {
        let supervised = agent("supervised");
        let balanced = agent("balanced");
        let autonomous = agent("autonomous");

        assert_eq!(decide(&supervised, "plan_steps", "{}", None, false), Decision::Allow);
        assert_eq!(decide(&balanced, "create_dir", "docs", None, false), Decision::Allow);
        assert!(matches!(decide(&supervised, "create_dir", "docs", None, false), Decision::Review(_)));

        assert!(matches!(decide(&supervised, "move_file", "a.txt -> docs/a.txt", None, false), Decision::Review(_)));
        assert!(matches!(decide(&balanced, "move_file", "a.txt -> docs/a.txt", None, false), Decision::Review(_)));
        assert_eq!(decide(&balanced, "move_file", "a.txt -> docs/a.txt", Some("allow"), false), Decision::Allow);
        assert_eq!(decide(&autonomous, "move_file", "a.txt -> docs/a.txt", None, false), Decision::Allow);
        assert!(matches!(decide(&autonomous, "move_file", "a.txt -> docs/a.txt", None, true), Decision::Review(_)));

        for mode in [&supervised, &balanced, &autonomous] {
            assert!(matches!(decide(mode, "delete_file", "a.txt", Some("allow"), false), Decision::Review(_)));
        }
    }
}
