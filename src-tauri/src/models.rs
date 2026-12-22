// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
pub enum NubiError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Security violation: {0}")]
    Security(String),
    #[error("Permission denied: {0}")]
    PermissionDenied(String),
    #[error("Provider error: {0}")]
    Provider(String),
    /// The user stopped the turn before any text arrived. Not a failure of the provider.
    #[error("The reply was stopped before it finished.")]
    Cancelled,
    #[error("Validation error: {0}")]
    Validation(String),
    #[error("Not found: {0}")]
    NotFound(String),
}

impl From<NubiError> for String {
    fn from(err: NubiError) -> Self {
        err.to_string()
    }
}

pub type NubiResult<T> = Result<T, NubiError>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: String,
    pub name: String,
    pub role: String,
    pub personality: String,
    pub avatar_variant: String,
    pub accent_color: String,
    pub mood: String,
    pub provider_id: String,
    pub model: String,
    pub workspace_path: String,
    pub autonomy_level: String, // "supervised" | "balanced" | "autonomous"
    pub allowed_tools: Vec<String>,
    pub status: String, // "idle" | "thinking" | "working" | "waiting_approval"
    pub avatar_accessory: String,
    pub avatar_eyes: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAgentInput {
    pub name: String,
    pub role: String,
    pub personality: String,
    pub avatar_variant: String,
    pub accent_color: String,
    pub provider_id: String,
    pub model: String,
    pub autonomy_level: String,
    pub allowed_tools: Vec<String>,
    /// Optional avatar customization; empty means "use the variant's default look".
    #[serde(default)]
    pub avatar_accessory: String,
    #[serde(default)]
    pub avatar_eyes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub display_name: String,
    pub category: String, // "cli_agent" | "cloud_api" | "local_runtime"
    pub auth_mode: String, // "api_key" | "cli_account" | "local_no_auth" | "github_account"
    pub base_url: String,
    pub binary_command: String,
    pub default_model: String,
    pub enabled: bool,
    pub has_secret: bool,
    pub official_docs_url: String,
    pub last_status: String,
    pub last_checked_at: Option<String>,
    /// Max seconds Nubi waits for the next chunk of a reply before giving up on a stalled model.
    pub idle_timeout_secs: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProviderInput {
    pub id: String,
    pub auth_mode: String,
    pub base_url: String,
    pub binary_command: String,
    pub default_model: String,
    pub enabled: bool,
    pub api_secret: Option<String>,
    /// `None` keeps the stored idle timeout.
    #[serde(default)]
    pub idle_timeout_secs: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHealthReport {
    pub provider_id: String,
    pub reachable: bool,
    pub auth_ready: bool,
    pub binary_found: Option<String>,
    pub protocol: String,
    pub available_models: Vec<String>,
    pub summary: String,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRoom {
    pub id: String,
    pub title: String,
    pub kind: String, // "direct" | "team"
    pub goal: String,
    pub agent_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRoomInput {
    pub title: String,
    pub kind: String,
    pub goal: String,
    pub agent_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomMessage {
    pub id: String,
    pub room_id: String,
    pub sender_kind: String, // "user" | "agent" | "system" | "tool"
    pub sender_id: Option<String>,
    pub sender_name: String,
    pub content: String,
    pub metadata_json: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEntry {
    pub id: String,
    pub agent_id: Option<String>, // None = shared team memory
    pub category: String,         // "fact" | "preference" | "decision" | "episodic"
    pub content: String,
    pub tags: Vec<String>,
    pub importance: i32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTask {
    pub id: String,
    pub parent_task_id: Option<String>,
    pub room_id: Option<String>,
    pub assigned_agent_id: String,
    pub assigned_agent_name: String,
    pub title: String,
    pub instructions: String,
    pub status: String, // "queued" | "running" | "completed" | "failed" | "awaiting_approval"
    pub output: Option<String>,
    pub parallel_group: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParallelTaskItemInput {
    pub agent_id: String,
    pub title: String,
    pub instructions: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub transport: String, // "stdio" | "http"
    pub command_or_url: String,
    pub args: Vec<String>,
    pub enabled: bool,
    pub discovered_tools_json: String,
    pub last_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub tags: Vec<String>,
    pub installed: bool,
    pub enabled: bool,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub hook_event: String, // "on_message" | "on_task_complete" | "tool_extension"
    pub entrypoint_command: String,
    pub permissions: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledJob {
    pub id: String,
    pub name: String,
    pub cron_expr: String,
    pub interval_seconds: i64,
    pub agent_id: String,
    pub room_id: Option<String>,
    pub prompt: String,
    pub proactive: bool,
    pub enabled: bool,
    pub last_run_at: Option<String>,
    pub last_result: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    pub scope: String, // "filesystem_write" | "terminal_exec" | "computer_control" | "github_write" | "network"
    pub target: String,
    pub reason: String,
    pub status: String, // "pending" | "approved" | "denied"
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageSummary {
    pub total_prompt_tokens: i64,
    pub total_completion_tokens: i64,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
    pub by_provider: Vec<ProviderTokenStat>,
    pub by_agent: Vec<AgentTokenStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTokenStat {
    pub provider_id: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTokenStat {
    pub agent_id: String,
    pub agent_name: String,
    pub total_tokens: i64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub id: String,
    pub actor: String,
    pub action: String,
    pub target: String,
    pub details: String,
    pub severity: String, // "info" | "warn" | "security"
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntry {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExecResult {
    pub command: String,
    pub cwd: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAccessStatus {
    pub enabled: bool,
    pub bind_host: String,
    pub port: u16,
    pub ws_url: String,
    pub access_token_preview: String,
    pub connected_clients: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub title: String,
    pub body: String,
    pub category: String,
    pub read: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub cpu_usage_percent: f32,
    pub process_memory_mb: f64,
    pub total_system_memory_mb: u64,
    pub os_name: String,
    pub arch: String,
}

// --- Nubi Agent Creator (Natural-Language Team Blueprints) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamBlueprintRequest {
    pub goal: String,
    #[serde(default = "default_locale")]
    pub locale: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

fn default_locale() -> String {
    "pt-BR".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlueprintAgentSpec {
    pub name: String,
    pub role: String,
    pub personality: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub responsibilities: Vec<String>,
    #[serde(default)]
    pub initial_memories: Vec<String>,
    #[serde(default = "default_avatar_variant")]
    pub avatar_variant: String,
    #[serde(default)]
    pub avatar_accessory: String,
    #[serde(default = "default_avatar_eyes")]
    pub avatar_eyes: String,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default)]
    pub recommended_provider_id: String,
    #[serde(default)]
    pub recommended_model: String,
    #[serde(default)]
    pub model_reason: String,
    #[serde(default = "default_autonomy")]
    pub autonomy_level: String,
    #[serde(default)]
    pub allowed_tools: Vec<String>,
    #[serde(default)]
    pub recommended_skills: Vec<String>,
    #[serde(default)]
    pub recommended_mcp_tags: Vec<String>,
}

fn default_avatar_variant() -> String {
    "cloud".into()
}
fn default_avatar_eyes() -> String {
    "round".into()
}
fn default_accent_color() -> String {
    "#8B76F6".into()
}
fn default_autonomy() -> String {
    "balanced".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlueprintAutomationSpec {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_trigger_type")]
    pub trigger_type: String,
    #[serde(default = "default_interval_secs")]
    pub interval_seconds: i64,
    pub agent_name: String,
    pub prompt: String,
}

fn default_trigger_type() -> String {
    "schedule".into()
}
fn default_interval_secs() -> i64 {
    3600
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamBlueprint {
    pub team_name: String,
    pub summary: String,
    pub goal: String,
    pub collaboration_plan: String,
    pub room_title: String,
    pub agents: Vec<BlueprintAgentSpec>,
    #[serde(default)]
    pub automations: Vec<BlueprintAutomationSpec>,
    /// `"ai"` when generated live by a connected model; `"smart_template"` when generated locally.
    pub generated_by: String,
    #[serde(default)]
    pub provider_used: Option<String>,
    #[serde(default)]
    pub model_used: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateBlueprintRequest {
    pub blueprint: TeamBlueprint,
    #[serde(default = "default_true")]
    pub activate_automations: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateBlueprintResult {
    pub room: ChatRoom,
    pub agents: Vec<AgentProfile>,
    pub memories_created: usize,
    pub schedules_created: usize,
    pub skills_enabled: usize,
}
