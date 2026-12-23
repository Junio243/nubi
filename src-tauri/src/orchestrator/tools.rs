// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::AgentProfile;
use serde_json::{json, Value};

pub(super) struct ToolSpec {
    pub name: &'static str,
    pub permission: &'static str,
    pub parameters: &'static str,
}

pub(super) const CATALOG: &[ToolSpec] = &[
    ToolSpec { name: "gmail", permission: "gmail_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "calendar", permission: "calendar_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "drive", permission: "drive_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "github", permission: "github_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "telegram", permission: "telegram_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "discord", permission: "discord_api", parameters: "arguments.op and named parameters" },
    ToolSpec { name: "read_file", permission: "read_file", parameters: "path" },
    ToolSpec { name: "list_files", permission: "read_file", parameters: "path" },
    ToolSpec { name: "write_file", permission: "write_file", parameters: "path,content" },
    ToolSpec { name: "remember_fact", permission: "remember_fact", parameters: "content,category" },
    ToolSpec { name: "recall", permission: "remember_fact", parameters: "content" },
    ToolSpec { name: "run_command", permission: "terminal_exec", parameters: "command" },
    ToolSpec { name: "browser", permission: "browser_inspect", parameters: "arguments {url: HTTPS, steps: [{op, selector?, value?, file?, url?, index?}]}. Ops: read, inspect, click, fill, select, search, tab, switch, manual, upload, download, screenshot, verify. CSS selectors. End in verify(expected text as value), read, inspect, screenshot or download. Verify after clicks. Same origin. Manual for authentication." },
    ToolSpec { name: "create_pdf", permission: "write_file", parameters: "path (plain filename.pdf), content" },
    ToolSpec { name: "browser_inspect", permission: "browser_inspect", parameters: "path (HTTPS URL)" },
    ToolSpec { name: "github_list", permission: "github_action", parameters: "path (owner/repo)" },
    ToolSpec { name: "mcp_call", permission: "mcp_call", parameters: "server (id),tool,arguments (object)" },
    ToolSpec { name: "delegate_task", permission: "delegate_task", parameters: "target_agent,instructions,title" },
    ToolSpec { name: "list_workflows", permission: "automation", parameters: "" },
    ToolSpec { name: "create_team", permission: "create_team", parameters: "content (goal), category (pt-BR or en)" },
    ToolSpec { name: "draft_workflow", permission: "automation", parameters: "content (goal), category (pt-BR or en)" },
    ToolSpec { name: "gmail_labels", permission: "gmail_labels", parameters: "" },
    ToolSpec { name: "calendar_next", permission: "calendar_next", parameters: "" },
    ToolSpec { name: "telegram_identity", permission: "telegram_identity", parameters: "" },
    ToolSpec { name: "discord_identity", permission: "discord_identity", parameters: "" },
    ToolSpec { name: "create_schedule", permission: "automation", parameters: "title,instructions,arguments {interval_seconds: number}" },
    ToolSpec { name: "watch_actions", permission: "github_api", parameters: "path (owner/repo)" },
    ToolSpec { name: "manage_schedule", permission: "automation", parameters: "title (exact name), arguments {op: pause/resume/delete}" },
    ToolSpec { name: "list_schedules", permission: "automation", parameters: "" },
];

pub(super) fn permission_for(name: &str) -> Option<&'static str> {
    CATALOG
        .iter()
        .find(|tool| tool.name == name)
        .map(|tool| tool.permission)
}

pub(super) fn manifest(agent: &AgentProfile, mcp_tool_available: bool) -> Vec<Value> {
    CATALOG
        .iter()
        .map(|tool| {
            let granted = agent
                .allowed_tools
                .iter()
                .any(|permission| permission == tool.permission);
            let operational_state = if !granted {
                "permission_required"
            } else if tool.name == "mcp_call" && !mcp_tool_available {
                "unavailable_no_connected_tools"
            } else {
                "available_on_demand"
            };
            let approval = if crate::actions::OPS
                .iter()
                .any(|(name, _, _)| *name == tool.name)
                || matches!(
                    tool.name,
                    "watch_actions"
                        | "create_team"
                        | "draft_workflow"
                        | "create_schedule"
                        | "manage_schedule"
                        | "remember_fact"
                        | "browser"
                        | "create_pdf"
                        | "browser_inspect"
                        | "github_list"
                        | "mcp_call"
                        | "run_command"
                        | "delegate_task"
                ) {
                "user approval may be required"
            } else if tool.name == "write_file" && agent.autonomy_level == "supervised" {
                "user approval required in supervised mode"
            } else {
                "no additional approval by default"
            };
            json!({
                "name": tool.name,
                "permission": tool.permission,
                "permissionGranted": granted,
                "operationalState": operational_state,
                "parameters": crate::actions::OPS
                    .iter()
                    .find(|(name, _, _)| *name == tool.name)
                    .map(|entry| entry.2)
                    .unwrap_or(tool.parameters),
                "approval": approval
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_is_unique_and_reports_permissions_and_approval() {
        let agent: AgentProfile = serde_json::from_value(json!({
            "id":"agent",
            "name":"Nubi",
            "role":"assistant",
            "personality":"",
            "avatarVariant":"nubi-core",
            "accentColor":"#8B76F6",
            "mood":"idle",
            "providerId":"openai-compatible",
            "model":"test",
            "workspacePath":".",
            "autonomyLevel":"supervised",
            "allowedTools":["terminal_exec"],
            "status":"idle",
            "avatarAccessory":"",
            "avatarEyes":"",
            "createdAt":"",
            "updatedAt":""
        }))
        .unwrap();
        let entries = manifest(&agent, false);
        let names: std::collections::HashSet<_> = entries
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();

        assert_eq!(names.len(), CATALOG.len());
        let terminal = entries
            .iter()
            .find(|tool| tool["name"] == "run_command")
            .unwrap();
        assert_eq!(terminal["permissionGranted"], true);
        assert_eq!(terminal["operationalState"], "available_on_demand");
        assert_eq!(
            entries
                .iter()
                .find(|tool| tool["name"] == "browser")
                .unwrap()["permissionGranted"],
            false
        );
        assert_eq!(
            entries
                .iter()
                .find(|tool| tool["name"] == "write_file")
                .unwrap()["approval"],
            "user approval required in supervised mode"
        );
        assert_eq!(
            entries
                .iter()
                .find(|tool| tool["name"] == "mcp_call")
                .unwrap()["operationalState"],
            "permission_required"
        );

        let mut connected_agent = agent;
        connected_agent.allowed_tools.push("mcp_call".into());
        let connected_entries = manifest(&connected_agent, false);
        assert_eq!(
            connected_entries
                .iter()
                .find(|tool| tool["name"] == "mcp_call")
                .unwrap()["operationalState"],
            "unavailable_no_connected_tools"
        );
    }
}
