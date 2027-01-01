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
    #[serde(default = "default_true")]
    pub inherit_provider_model: bool,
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
    #[serde(default)]
    pub inherit_provider_model: Option<bool>,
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
    #[serde(default)]
    pub installed: bool,
    #[serde(default)]
    pub authenticated: bool,
    #[serde(default)]
    pub model_available: bool,
    #[serde(default)]
    pub inference_verified: bool,
    #[serde(default)]
    pub catalog_supported: bool,
    #[serde(default)]
    pub status: String,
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
    /// "legacy" for the original FTS store, "cognitive" for learned/extracted memories.
    #[serde(default = "default_memory_store")]
    pub store: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub memory_type: Option<String>,
}

fn default_memory_store() -> String {
    "legacy".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillProposal {
    pub id: String,
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub tags: Vec<String>,
    pub agent_id: Option<String>,
    pub status: String,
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
    #[serde(default)]
    pub id: Option<String>,
    pub agent_id: String,
    pub title: String,
    pub instructions: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub deliver: Vec<String>,
    #[serde(default)]
    pub consolidate_in_agent_id: Option<String>,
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
    #[serde(default)]
    pub room_id: Option<String>,
    #[serde(default)]
    pub goal_id: Option<String>,
    pub scope: String, // "filesystem_write" | "terminal_exec" | "computer_control" | "github_write" | "network"
    pub target: String,
    pub reason: String,
    pub status: String, // "pending" | "approved" | "denied" | "cancelled" | "expired"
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
    #[serde(default)]
    pub cancelled: bool,
    /// Which OS confinement layer executed the command (see `sandbox.rs`).
    #[serde(default)]
    pub sandbox: String,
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

// --- Nubi No-Code Automations & Reusable Templates ---

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowTriggerConfig {
    #[serde(default)]
    pub interval_seconds: Option<i64>,
    #[serde(default)]
    pub event_topic: Option<String>,
    #[serde(default)]
    pub filter_keyword: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStep {
    pub id: String,
    pub name: String,
    #[serde(default = "default_step_kind")]
    pub kind: String, // "agent_task" | "delegate_handoff" | "write_note" | "memory_save" | "notify"
    pub agent_id: String,
    pub instructions: String,
    #[serde(default = "default_condition_kind")]
    pub condition_kind: String, // "always" | "previous_succeeded" | "previous_failed" | "previous_contains" | "previous_not_contains"
    #[serde(default)]
    pub condition_value: String,
    #[serde(default)]
    pub max_retries: u8,
    #[serde(default = "default_on_error")]
    pub on_error: String, // "stop" | "continue" | "fallback_agent"
    #[serde(default)]
    pub fallback_agent_id: Option<String>,
    #[serde(default)]
    pub require_approval: bool,
    #[serde(default)]
    pub note_path: Option<String>,
}

fn default_step_kind() -> String {
    "agent_task".into()
}
fn default_condition_kind() -> String {
    "always".into()
}
fn default_on_error() -> String {
    "stop".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationWorkflow {
    pub id: String,
    pub name: String,
    pub description: String,
    pub goal: String,
    pub trigger_kind: String, // "manual" | "schedule" | "event"
    pub trigger_config: WorkflowTriggerConfig,
    pub room_id: Option<String>,
    pub steps: Vec<WorkflowStep>,
    pub enabled: bool,
    pub proactive: bool,
    pub generated_by: String,
    pub last_run_at: Option<String>,
    pub last_status: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkflowInput {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default = "default_manual_trigger")]
    pub trigger_kind: String,
    #[serde(default)]
    pub trigger_config: WorkflowTriggerConfig,
    #[serde(default)]
    pub room_id: Option<String>,
    pub steps: Vec<WorkflowStep>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub proactive: bool,
    #[serde(default = "default_generated_manual")]
    pub generated_by: String,
}

fn default_manual_trigger() -> String {
    "manual".into()
}
fn default_generated_manual() -> String {
    "manual".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStepResult {
    pub step_id: String,
    pub step_name: String,
    pub kind: String,
    pub agent_id: String,
    pub agent_name: String,
    pub status: String, // "completed" | "recovered" | "failed" | "skipped" | "awaiting_approval"
    pub condition_passed: bool,
    pub attempts: u32,
    pub output: String,
    pub error: Option<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRunRecord {
    pub id: String,
    pub workflow_id: String,
    pub workflow_name: String,
    pub trigger_reason: String,
    pub status: String, // "running" | "completed" | "recovered" | "failed" | "awaiting_approval"
    pub step_results: Vec<WorkflowStepResult>,
    pub summary: String,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowBlueprintRequest {
    pub goal: String,
    #[serde(default = "default_locale")]
    pub locale: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub room_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowBlueprintResponse {
    pub workflow: CreateWorkflowInput,
    #[serde(default)]
    pub suggested_agents: Vec<BlueprintAgentSpec>,
    #[serde(default)]
    pub recommended_skills: Vec<String>,
    pub explanation: String,
    pub generated_by: String,
    #[serde(default)]
    pub model_used: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReusableTemplate {
    pub id: String,
    pub kind: String, // "agent" | "team" | "workflow"
    pub name: String,
    pub description: String,
    pub category: String,
    pub icon_species: String,
    pub accent_color: String,
    pub payload_json: String,
    pub builtin: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTemplateInput {
    pub kind: String,
    pub name: String,
    pub description: String,
    #[serde(default = "default_template_cat")]
    pub category: String,
    #[serde(default = "default_avatar_variant")]
    pub icon_species: String,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    pub payload_json: String,
}

fn default_template_cat() -> String {
    "general".into()
}

// --- Smart Setup, Discovery & Diagnostics ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedCliTool {
    pub id: String,
    pub label: String,
    pub binary: String,
    pub installed: bool,
    pub resolved_path: Option<String>,
    pub category: String, // "ai_cli" | "mcp_runtime"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRuntimeProbe {
    pub provider_id: String,
    pub name: String,
    pub base_url: String,
    pub running: bool,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRecommendation {
    pub purpose: String, // "daily_fast" | "creative" | "coding_tools" | "private_local"
    pub title: String,
    pub provider_id: String,
    pub provider_name: String,
    pub recommended_model: String,
    pub cost_tier: String, // "free_local" | "cli_subscription" | "low_cost_api" | "premium_api"
    pub availability: String, // "ready_now" | "needs_setup"
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentScanReport {
    pub os: String,
    pub arch: String,
    pub clis: Vec<DetectedCliTool>,
    pub local_runtimes: Vec<LocalRuntimeProbe>,
    pub recommendations: Vec<ModelRecommendation>,
    pub ready_provider_count: usize,
    pub scanned_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverableMcpRecipe {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub transport: String,
    pub command_or_url: String,
    pub args: Vec<String>,
    pub required_runtime: String,
    pub runtime_available: bool,
    pub already_added: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverableSkillPack {
    pub slug: String,
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub tags: Vec<String>,
    pub already_installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyPlaybook {
    pub id: String,
    pub title: String,
    pub binary: String,
    pub installed: bool,
    pub summary: String,
    pub manual_command: String,
    pub docs_url: String,
    pub can_auto_install: bool,
    pub auto_install_package: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EcosystemDiscoveryReport {
    pub mcp_recipes: Vec<DiscoverableMcpRecipe>,
    pub skill_packs: Vec<DiscoverableSkillPack>,
    pub dependency_playbooks: Vec<DependencyPlaybook>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticIssue {
    pub id: String,
    pub severity: String, // "critical" | "warning" | "tip"
    pub category: String,
    pub title: String,
    pub explanation: String,
    pub suggested_fix: String,
    pub fix_action: Option<String>,
    pub fix_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDiagnosticReport {
    pub healthy: bool,
    pub summary: String,
    pub issues: Vec<DiagnosticIssue>,
    pub checked_at: String,
}
