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
    ToolSpec { name: "create_dir", permission: "write_file", parameters: "path" },
    ToolSpec { name: "move_file", permission: "write_file", parameters: "path (source), destination (target path)" },
    ToolSpec { name: "delete_file", permission: "write_file", parameters: "path" },
    ToolSpec { name: "plan_steps", permission: "read_file", parameters: "arguments {steps: [{id, label_pt, label_en, status, detail?}]}" },
    ToolSpec { name: "remember_fact", permission: "remember_fact", parameters: "content,category" },
    ToolSpec { name: "recall", permission: "remember_fact", parameters: "content" },
    ToolSpec { name: "run_command", permission: "terminal_exec", parameters: "command" },
    ToolSpec { name: "browser", permission: "browser_inspect", parameters: "arguments {url: HTTPS or localhost HTTP, steps: [{op, selector?, value?, file?, url?, index?}]}. Ops: read, inspect, click, fill, select, search, tab, switch, manual, upload, download, screenshot, verify. CSS selectors. End in verify(expected text as value), read, inspect, screenshot or download. Verify after clicks. Same origin. Manual for authentication." },
    ToolSpec { name: "intelligent_search", permission: "browser_inspect", parameters: "content (search query), arguments? {engines?, max_results?, max_pages?}. Multi-engine search across Bing, DuckDuckGo and Brave. Returns ranked, deduplicated results with citations." },
    ToolSpec { name: "intelligent_navigate", permission: "browser_inspect", parameters: "path (HTTPS or localhost HTTP URL), arguments? {session_id?}. Opens the URL in the shared Playwright session and extracts structured content." },
    ToolSpec { name: "intelligent_browser_session", permission: "browser_inspect", parameters: "arguments? {config?}. Create or get persistent browser session for intelligent navigation." },
    ToolSpec { name: "intelligent_follow", permission: "browser_inspect", parameters: "arguments {session_id, href?, text?}. Follow a public HTTPS link already found on the current page." },
    ToolSpec { name: "intelligent_paginate", permission: "browser_inspect", parameters: "arguments {session_id, selector?}. Click the next-page control and extract the new page." },
    ToolSpec { name: "intelligent_scroll", permission: "browser_inspect", parameters: "arguments {session_id, steps?}. Scroll the current page to load additional dynamic content." },
    ToolSpec { name: "create_pdf", permission: "write_file", parameters: "path (plain filename.pdf), content" },
    ToolSpec { name: "browser_inspect", permission: "browser_inspect", parameters: "path (HTTPS URL, or HTTP on localhost)" },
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
    ToolSpec { name: "propose_skill", permission: "remember_fact", parameters: "title (skill name), content (instructions), plan (short description). The skill is stored only after the user approves the proposal." },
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
                        | "propose_skill"
                        | "browser"
                        | "create_pdf"
                        | "browser_inspect"
                        | "github_list"
                        | "mcp_call"
                        | "run_command"
                        | "delegate_task"
                        | "intelligent_search"
                        | "intelligent_navigate"
                        | "delete_file"
                        | "move_file"
                ) {
                "user approval may be required"
            } else if matches!(tool.name, "write_file" | "create_dir") && agent.autonomy_level == "supervised" {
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

pub(super) fn native_definitions(
    agent: &AgentProfile,
    mcp_tool_available: bool,
) -> Vec<Value> {
    let mut definitions: Vec<_> = CATALOG
        .iter()
        .filter(|tool| {
            agent
                .allowed_tools
                .iter()
                .any(|permission| permission == tool.permission)
                && (tool.name != "mcp_call" || mcp_tool_available)
        })
        .map(|tool| {
            let description = crate::actions::OPS
                .iter()
                .find(|(name, _, _)| *name == tool.name)
                .map(|entry| entry.2)
                .unwrap_or(tool.parameters);
            json!({
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": description,
                    "parameters": native_parameters(tool.name)
                }
            })
        })
        .collect();
    definitions.push(json!({
        "type":"function",
        "function":{
            "name":"finish",
            "description":"Finish the request after verifying it, with an evidence-based answer.",
            "parameters": object_schema(
                json!({"content":{"type":"string"}}),
                &["content"]
            )
        }
    }));
    definitions
}

fn object_schema(properties: Value, required: &[&str]) -> Value {
    json!({
        "type":"object",
        "properties":properties,
        "required":required,
        "additionalProperties":false
    })
}

fn native_parameters(name: &str) -> Value {
    let string = json!({"type":"string"});
    let path = json!({"path":string});
    let arguments = json!({"arguments":{
        "type":"object",
        "properties":{"op":{"type":"string"}},
        "required":["op"],
        "additionalProperties":true
    }});
    match name {
        "read_file" | "list_files" | "create_dir" | "delete_file" | "browser_inspect" | "github_list" | "watch_actions" => {
            object_schema(path, &["path"])
        }
        "move_file" => object_schema(
            json!({"path":string,"destination":{"type":"string"}}),
            &["path","destination"],
        ),
        "plan_steps" => object_schema(
            json!({
                "arguments":{
                    "type":"object",
                    "properties":{
                        "steps":{
                            "type":"array",
                            "items":{
                                "type":"object",
                                "properties":{
                                    "id":{"type":"string"},
                                    "label_pt":{"type":"string"},
                                    "label_en":{"type":"string"},
                                    "status":{"type":"string","enum":["pending","running","done","failed"]},
                                    "detail":{"type":"string"}
                                },
                                "required":["id","label_pt","status"],
                                "additionalProperties":false
                            }
                        }
                    },
                    "required":["steps"],
                    "additionalProperties":false
                }
            }),
            &["arguments"],
        ),
        "write_file" | "create_pdf" => object_schema(
            json!({"path":string,"content":{"type":"string"}}),
            &["path","content"],
        ),
        "remember_fact" => object_schema(
            json!({"content":{"type":"string"},"category":{"type":"string"}}),
            &["content"],
        ),
        "recall" => object_schema(json!({"content":{"type":"string"}}), &["content"]),
        "propose_skill" => object_schema(
            json!({"title":{"type":"string"},"content":{"type":"string"},"plan":{"type":"string"}}),
            &["title","content"],
        ),
        "run_command" => object_schema(json!({"command":{"type":"string"}}), &["command"]),
        "intelligent_search" => object_schema(
            json!({
                "content":{"type":"string"},
                "arguments":{
                    "type":"object",
                    "properties":{
                        "query":{"type":"string"},
                        "engines":{"type":"array","items":{"type":"string","enum":["google","bing","duckduckgo","brave","startpage"]}},
                        "max_results":{"type":"number"},
                        "max_pages":{"type":"number"}
                    },
                    "additionalProperties":false
                }
            }),
            &["content"],
        ),
        "intelligent_navigate" => object_schema(
            json!({
                "path":{"type":"string"},
                "arguments":{
                    "type":"object",
                    "properties":{
                        "session_id":{"type":"string"},
                        "url":{"type":"string"}
                    },
                    "additionalProperties":false
                }
            }),
            &["path"],
        ),
        "browser" | "mcp_call" => object_schema(
            json!({
                "server":{"type":"string"},
                "tool":{"type":"string"},
                "arguments":{"type":"object","additionalProperties":true}
            }),
            if name == "browser" {
                &["arguments"]
            } else {
                &["server","tool","arguments"]
            },
        ),
        "delegate_task" => object_schema(
            json!({
                "target_agent":{"type":"string"},
                "instructions":{"type":"string"},
                "title":{"type":"string"}
            }),
            &["target_agent","instructions"],
        ),
        "create_team" | "draft_workflow" => object_schema(
            json!({
                "content":{"type":"string"},
                "category":{"type":"string","enum":["pt-BR","en"]}
            }),
            &["content"],
        ),
        "create_schedule" => object_schema(
            json!({
                "title":{"type":"string"},
                "instructions":{"type":"string"},
                "arguments":{
                    "type":"object",
                    "properties":{"interval_seconds":{"type":"number"}},
                    "required":["interval_seconds"],
                    "additionalProperties":false
                }
            }),
            &["title","instructions","arguments"],
        ),
        "manage_schedule" => object_schema(
            json!({
                "title":{"type":"string"},
                "arguments":{
                    "type":"object",
                    "properties":{"op":{"type":"string","enum":["pause","resume","delete"]}},
                    "required":["op"],
                    "additionalProperties":false
                }
            }),
            &["title","arguments"],
        ),
        "gmail" | "calendar" | "drive" | "github" | "telegram" | "discord" => {
            object_schema(arguments, &["arguments"])
        }
        "intelligent_browser_session" => object_schema(
            json!({
                "arguments":{
                    "type":"object",
                    "properties":{"config":{"type":"object"}},
                    "additionalProperties":false
                }
            }),
            &[],
        ),
        "intelligent_follow" => object_schema(
            json!({
                "arguments":{
                    "type":"object",
                    "properties":{
                        "session_id":{"type":"string"},
                        "href":{"type":"string"},
                        "text":{"type":"string"}
                    },
                    "required":["session_id"],
                    "additionalProperties":false
                }
            }),
            &["arguments"],
        ),
        "intelligent_paginate" => object_schema(
            json!({
                "arguments":{
                    "type":"object",
                    "properties":{
                        "session_id":{"type":"string"},
                        "selector":{"type":"string"}
                    },
                    "required":["session_id"],
                    "additionalProperties":false
                }
            }),
            &["arguments"],
        ),
        "intelligent_scroll" => object_schema(
            json!({
                "arguments":{
                    "type":"object",
                    "properties":{
                        "session_id":{"type":"string"},
                        "steps":{"type":"number"}
                    },
                    "required":["session_id"],
                    "additionalProperties":false
                }
            }),
            &["arguments"],
        ),
        _ => object_schema(json!({}), &[]),
    }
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

    #[test]
    fn native_definitions_only_include_granted_tools_and_structured_finish() {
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
            "allowedTools":["write_file","mcp_call"],
            "status":"idle",
            "avatarAccessory":"",
            "avatarEyes":"",
            "createdAt":"",
            "updatedAt":""
        }))
        .unwrap();
        let definitions = native_definitions(&agent, false);
        let names: Vec<_> = definitions
            .iter()
            .map(|definition| definition["function"]["name"].as_str().unwrap())
            .collect();

        assert!(names.contains(&"write_file"));
        assert!(names.contains(&"finish"));
        assert!(!names.contains(&"run_command"));
        assert!(!names.contains(&"mcp_call"));
        let write_file = definitions
            .iter()
            .find(|definition| definition["function"]["name"] == "write_file")
            .unwrap();
        assert_eq!(
            write_file["function"]["parameters"]["required"],
            json!(["path","content"])
        );
    }
}
