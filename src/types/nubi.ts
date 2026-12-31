import { AccessoryKind, AvatarVariant, EyeStyle, MascotMood } from "../components/NubiMascot";

export interface AgentProfile {
  id: string;
  name: string;
  role: string;
  personality: string;
  avatarVariant: AvatarVariant;
  accentColor: string;
  mood: MascotMood;
  /** Avatar customisation; absent on agents created before the customizer existed. */
  avatarAccessory?: AccessoryKind;
  avatarEyes?: EyeStyle;
  providerId: string;
  model: string;
  inheritProviderModel?: boolean;
  workspacePath: string;
  autonomyLevel: "supervised" | "balanced" | "autonomous";
  allowedTools: string[];
  status: "idle" | "thinking" | "working" | "waiting_approval";
  createdAt: string;
  updatedAt: string;
}

export interface CreateAgentInput {
  name: string;
  role: string;
  personality: string;
  avatarVariant: AvatarVariant;
  accentColor: string;
  avatarAccessory?: AccessoryKind;
  avatarEyes?: EyeStyle;
  providerId: string;
  model: string;
  inheritProviderModel?: boolean;
  autonomyLevel: "supervised" | "balanced" | "autonomous";
  allowedTools: string[];
}

export interface ProviderConfig {
  id: string;
  displayName: string;
  category: "cli_agent" | "cloud_api" | "local_runtime";
  authMode: "api_key" | "cli_account" | "local_no_auth" | "github_account";
  baseUrl: string;
  binaryCommand: string;
  defaultModel: string;
  enabled: boolean;
  hasSecret: boolean;
  officialDocsUrl: string;
  lastStatus: string;
  lastCheckedAt?: string | null;
  /** Seconds Nubi waits for the next chunk of a reply before giving up on a stalled model. */
  idleTimeoutSecs: number;
}

/** Result of a real one-line conversation with a provider (`test_provider_turn`). */
export interface ProviderTurnTest {
  ok: boolean;
  model: string;
  reply?: string;
  error?: string;
  errorCode?: string | null;
  /** The user pressed Stop: not a failure of the provider. */
  stopped?: boolean;
  transport?: string;
  latencyMs: number;
  firstTokenMs?: number;
  promptTokens?: number;
  completionTokens?: number;
}

/** An agent turn that is running right now. */
export interface ActiveTurn {
  roomId: string;
  agentId: string;
  goalId?: string | null;
  elapsedMs: number;
  chars: number;
}

export interface ProviderHealthReport {
  providerId: string;
  reachable: boolean;
  authReady: boolean;
  binaryFound?: string | null;
  protocol: string;
  availableModels: string[];
  summary: string;
  checkedAt: string;
  installed?: boolean;
  authenticated?: boolean;
  modelAvailable?: boolean;
  inferenceVerified?: boolean;
  catalogSupported?: boolean;
  status?: string;
}

export interface ChatRoom {
  id: string;
  title: string;
  kind: "direct" | "team";
  goal: string;
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RoomMessage {
  id: string;
  roomId: string;
  senderKind: "user" | "agent" | "system" | "tool";
  senderId?: string | null;
  senderName: string;
  content: string;
  metadataJson: string;
  promptTokens: number;
  completionTokens: number;
  createdAt: string;
}

/** The structured part of a chat message, as the Rust core wrote it. */
export interface MessageMeta {
  goalId?: string | null;
  tool?: string;
  plan?: string;
  phase?: "running" | "approval" | "verified" | "failed";
  approval?: string;
  providerId?: string;
  model?: string;
  transport?: string;
  durationMs?: number;
  firstTokenMs?: number;
  truncated?: boolean;
  stopped?: boolean;
  paused?: boolean;
  error?: boolean;
  errorCode?: string | null;
  reason?: string;
  actions?: Array<{ action: string; target?: string; title?: string | null }>;
  unparsedActions?: number;
  goalTokens?: number;
  goalUsd?: number;
}

export function parseMessageMeta(metadataJson: string | null | undefined): MessageMeta {
  if (!metadataJson || metadataJson === "{}") return {};
  try {
    const parsed = JSON.parse(metadataJson) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as MessageMeta) : {};
  } catch {
    return {};
  }
}

export interface MemoryEntry {
  id: string;
  agentId?: string | null;
  category: string;
  content: string;
  tags: string[];
  importance: number;
  createdAt: string;
  store?: "legacy" | "cognitive";
  source?: string | null;
  memoryType?: string | null;
}

export interface MemoryReviewItem {
  id: string;
  content: string;
  category: string;
  createdAt: string;
  reason?: string | null;
  flaggedAt?: string | null;
}

export interface SkillProposal {
  id: string;
  name: string;
  description: string;
  instructions: string;
  tags: string[];
  agentId?: string | null;
  status: string;
  createdAt: string;
}

export interface AgentTask {
  id: string;
  parentTaskId?: string | null;
  roomId?: string | null;
  assignedAgentId: string;
  assignedAgentName: string;
  title: string;
  instructions: string;
  status: "queued" | "running" | "completed" | "failed" | "awaiting_approval";
  output?: string | null;
  parallelGroup?: string | null;
  createdAt: string;
  finishedAt?: string | null;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "stdio" | "http";
  commandOrUrl: string;
  args: string[];
  enabled: boolean;
  discoveredToolsJson: string;
  lastStatus: string;
}

export interface SkillEntry {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  tags: string[];
  installed: boolean;
  enabled: boolean;
  source: string;
}

export interface PluginEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  hookEvent: string;
  entrypointCommand: string;
  permissions: string[];
  enabled: boolean;
}

export interface ScheduledJob {
  id: string;
  name: string;
  cronExpr: string;
  intervalSeconds: number;
  agentId: string;
  roomId?: string | null;
  prompt: string;
  proactive: boolean;
  enabled: boolean;
  lastRunAt?: string | null;
  lastResult?: string | null;
}

export interface PermissionRequest {
  id: string;
  agentId: string;
  agentName: string;
  roomId?: string | null;
  goalId?: string | null;
  scope: string;
  target: string;
  reason: string;
  status: "pending" | "approved" | "denied" | "cancelled" | "expired";
  createdAt: string;
  resolvedAt?: string | null;
}

export interface TokenUsageSummary {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  byProvider: Array<{
    providerId: string;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
  }>;
  byAgent: Array<{
    agentId: string;
    agentName: string;
    totalTokens: number;
    costUsd: number;
  }>;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  severity: "info" | "warn" | "security";
  createdAt: string;
}

export interface WorkspaceFileEntry {
  name: string;
  relativePath: string;
  isDir: boolean;
  sizeBytes: number;
  modifiedAt: string;
}

export interface TerminalExecResult {
  command: string;
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  cancelled?: boolean;
  /** OS confinement layer that executed the command (e.g. "linux-landlock"). */
  sandbox?: string;
}

export interface RemoteAccessStatus {
  enabled: boolean;
  bindHost: string;
  port: number;
  wsUrl: string;
  accessTokenPreview: string;
  connectedClients: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: string;
  read: boolean;
  createdAt: string;
}

export interface SystemSnapshot {
  cpuUsagePercent: number;
  processMemoryMb: number;
  totalSystemMemoryMb: number;
  osName: string;
  arch: string;
}

export interface GitHubIssueOrPr {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  user: string;
  isPullRequest: boolean;
}

export interface ComputerActionOutput {
  action: string;
  summary: string;
  textData?: string | null;
  imageBase64?: string | null;
}

export interface BrowserPageExtract {
  url: string;
  statusCode: number;
  title: string;
  textPreview: string;
}

export interface BrowserSessionSnapshot {
  source: string;
  title: string;
  observations: string[];
  tabs: string[];
  activeTab: number;
  screenshotMimeType: string;
  screenshotBase64: string;
}

/** How strongly a toast should be noticed. */
export type ToastKind = "info" | "success" | "error";

/** Reports something to the user as a transient toast. */
export type Notify = (message: string, kind?: ToastKind) => void;

// --- Nubi Agent Creator (Natural-Language Team Blueprints) ---

export interface TeamBlueprintRequest {
  goal: string;
  locale: string;
  providerId?: string | null;
  model?: string | null;
}

export interface BlueprintAgentSpec {
  name: string;
  role: string;
  personality: string;
  instructions: string;
  responsibilities: string[];
  initialMemories: string[];
  avatarVariant: AvatarVariant;
  avatarAccessory: AccessoryKind;
  avatarEyes: EyeStyle;
  accentColor: string;
  recommendedProviderId: string;
  recommendedModel: string;
  modelReason: string;
  autonomyLevel: "supervised" | "balanced" | "autonomous";
  allowedTools: string[];
  recommendedSkills: string[];
  recommendedMcpTags: string[];
}

export interface BlueprintAutomationSpec {
  name: string;
  description: string;
  triggerType: string;
  intervalSeconds: number;
  agentName: string;
  prompt: string;
}

export interface TeamBlueprint {
  teamName: string;
  summary: string;
  goal: string;
  collaborationPlan: string;
  roomTitle: string;
  agents: BlueprintAgentSpec[];
  automations: BlueprintAutomationSpec[];
  generatedBy: "ai" | "smart_template" | string;
  providerUsed?: string | null;
  modelUsed?: string | null;
}

export interface ActivateBlueprintResult {
  room: ChatRoom;
  agents: AgentProfile[];
  memoriesCreated: number;
  schedulesCreated: number;
  skillsEnabled: number;
}

// --- Nubi No-Code Automations & Reusable Templates ---

export type WorkflowTriggerKind = "manual" | "schedule" | "event";
export type WorkflowStepKind =
  | "agent_task"
  | "delegate_handoff"
  | "write_note"
  | "memory_save"
  | "notify";
export type WorkflowConditionKind =
  | "always"
  | "previous_succeeded"
  | "previous_failed"
  | "previous_contains"
  | "previous_not_contains";
export type WorkflowOnError = "stop" | "continue" | "fallback_agent";

export interface WorkflowTriggerConfig {
  intervalSeconds?: number | null;
  eventTopic?: string | null;
  filterKeyword?: string | null;
}

export interface WorkflowStep {
  id: string;
  name: string;
  kind: WorkflowStepKind;
  agentId: string;
  instructions: string;
  conditionKind: WorkflowConditionKind;
  conditionValue: string;
  maxRetries: number;
  onError: WorkflowOnError;
  fallbackAgentId?: string | null;
  requireApproval: boolean;
  notePath?: string | null;
}

export interface AutomationWorkflow {
  id: string;
  name: string;
  description: string;
  goal: string;
  triggerKind: WorkflowTriggerKind;
  triggerConfig: WorkflowTriggerConfig;
  roomId?: string | null;
  steps: WorkflowStep[];
  enabled: boolean;
  proactive: boolean;
  generatedBy: string;
  lastRunAt?: string | null;
  lastStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWorkflowInput {
  name: string;
  description: string;
  goal: string;
  triggerKind: WorkflowTriggerKind;
  triggerConfig: WorkflowTriggerConfig;
  roomId?: string | null;
  steps: WorkflowStep[];
  enabled: boolean;
  proactive: boolean;
  generatedBy: string;
}

export interface WorkflowStepResult {
  stepId: string;
  stepName: string;
  kind: string;
  agentId: string;
  agentName: string;
  status: "completed" | "recovered" | "failed" | "skipped" | "awaiting_approval" | string;
  conditionPassed: boolean;
  attempts: number;
  output: string;
  error?: string | null;
  durationMs: number;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  triggerReason: string;
  status: "running" | "completed" | "recovered" | "failed" | "awaiting_approval" | string;
  stepResults: WorkflowStepResult[];
  summary: string;
  startedAt: string;
  finishedAt?: string | null;
}

export interface WorkflowBlueprintResponse {
  workflow: CreateWorkflowInput;
  suggestedAgents: BlueprintAgentSpec[];
  recommendedSkills: string[];
  explanation: string;
  generatedBy: "ai" | "smart_template" | string;
  modelUsed?: string | null;
}

export interface ReusableTemplate {
  id: string;
  kind: "agent" | "team" | "workflow" | string;
  name: string;
  description: string;
  category: string;
  iconSpecies: AvatarVariant;
  accentColor: string;
  payloadJson: string;
  builtin: boolean;
  createdAt: string;
}

// --- Smart Setup, Discovery & Diagnostics ---

export interface DetectedCliTool {
  id: string;
  label: string;
  binary: string;
  installed: boolean;
  resolvedPath?: string | null;
  category: "ai_cli" | "mcp_runtime" | string;
}

export interface LocalRuntimeProbe {
  providerId: string;
  name: string;
  baseUrl: string;
  running: boolean;
  models: string[];
}

export interface ModelRecommendation {
  purpose: "daily_fast" | "creative" | "coding_tools" | "private_local" | string;
  title: string;
  providerId: string;
  providerName: string;
  recommendedModel: string;
  costTier: "free_local" | "cli_subscription" | "low_cost_api" | "premium_api" | string;
  availability: "ready_now" | "needs_setup" | string;
  reason: string;
}

export interface EnvironmentScanReport {
  os: string;
  arch: string;
  clis: DetectedCliTool[];
  localRuntimes: LocalRuntimeProbe[];
  recommendations: ModelRecommendation[];
  readyProviderCount: number;
  scannedAt: string;
}

export interface DiscoverableMcpRecipe {
  id: string;
  name: string;
  description: string;
  category: string;
  transport: "stdio" | "http" | string;
  commandOrUrl: string;
  args: string[];
  requiredRuntime: string;
  runtimeAvailable: boolean;
  alreadyAdded: boolean;
}

export interface DiscoverableSkillPack {
  slug: string;
  name: string;
  description: string;
  instructions: string;
  tags: string[];
  alreadyInstalled: boolean;
}

export interface DependencyPlaybook {
  id: string;
  title: string;
  binary: string;
  installed: boolean;
  summary: string;
  manualCommand: string;
  docsUrl: string;
  canAutoInstall: boolean;
  autoInstallPackage?: string | null;
}

export interface EcosystemDiscoveryReport {
  mcpRecipes: DiscoverableMcpRecipe[];
  skillPacks: DiscoverableSkillPack[];
  dependencyPlaybooks: DependencyPlaybook[];
}

export interface DiagnosticIssue {
  id: string;
  severity: "critical" | "warning" | "tip" | string;
  category: string;
  title: string;
  explanation: string;
  suggestedFix: string;
  fixAction?: string | null;
  fixTarget?: string | null;
}

export interface SystemDiagnosticReport {
  healthy: boolean;
  summary: string;
  issues: DiagnosticIssue[];
  checkedAt: string;
}

// --- Unified Single-Chat Auto-Coordinator & Sanctuary ---

export interface HelperSpec {
  id: string;
  name: string;
  species: AvatarVariant;
  accessory: AccessoryKind;
  accentColor: string;
  rolePt: string;
  roleEn: string;
}

export interface PlanStep {
  id: string;
  labelPt: string;
  labelEn: string;
  status?: "pending" | "running" | "done" | "failed" | string;
  detail?: string | null;
}

export interface CoordinationPlan {
  domain: "general" | "research" | "files" | "writing" | "coding" | "routines" | "planning" | "communication" | string;
  purpose: "daily_fast" | "creative" | "coding_tools" | string;
  companionState:
    | "idle"
    | "researching"
    | "coding"
    | "thinking"
    | "approval"
    | "done"
    | "error"
    | "sleeping"
    | "collaborating"
    | string;
  headlinePt: string;
  headlineEn: string;
  capabilities: string[];
  helpers: HelperSpec[];
  steps: PlanStep[];
}

export interface CoordinatorPlanEvent {
  roomId: string;
  agentId: string;
  goalId?: string | null;
  plan: CoordinationPlan;
  providerId: string;
  providerName: string;
  model: string;
}

export interface BrowserTabItem {
  title: string;
  url: string;
}

export interface BrowserSearchResult {
  title: string;
  url: string;
  snippet?: string;
  engine?: string;
}

export interface BrowserTableData {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface BrowserCitation {
  label?: string;
  title?: string;
  url: string;
}

export interface BrowserActivitySnapshot {
  agentId: string;
  roomId?: string | null;
  goalId?: string | null;
  action: "search" | "navigate" | "browser" | "inspect" | string;
  status: "loading" | "ready" | "error" | string;
  query?: string;
  url: string;
  title: string;
  tabs: BrowserTabItem[];
  summary: string;
  results: BrowserSearchResult[];
  tables: BrowserTableData[];
  headings: string[];
  citations: BrowserCitation[];
  screenshotMimeType?: string;
  screenshotBase64?: string;
  updatedAt: string;
}

export interface WorkspaceStepEvent {
  roomId?: string | null;
  agentId: string;
  goalId?: string | null;
  phase: "running" | "approval" | "verified" | "failed" | string;
  tool: string;
  label: string;
  detail: string;
  approval?: string | null;
}

export interface TerminalOutputEvent {
  agentId: string;
  roomId?: string | null;
  goalId?: string | null;
  command: string;
  chunk: string;
  stream: "stdout" | "stderr" | "system" | string;
}

export interface GoalRunSummary {
  id: string;
  room?: string;
  agent?: string;
  goal: string;
  status: string;
  calls?: number;
  llmCalls?: number;
  tokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  usd?: number;
  elapsedMs?: number;
  involvedAgents?: string[];
  lastError?: string | null;
  resultSummary?: string | null;
  receipts?: string[];
  verifiedReceipts?: Array<{
    category?: string;
    tool: string;
    target: string;
    summary: string;
    verified: boolean;
    exitCode?: number | null;
  }>;
  planSteps?: PlanStep[];
}

export interface NubiAppearancePrefs {
  roomTheme: "cloud-room" | "wood-studio" | "star-garden";
  timeOfDay: "auto" | "morning" | "day" | "sunset" | "night";
  species: AvatarVariant;
  color: string;
  accessory: AccessoryKind;
  eyes: "round" | "sparkle" | "sleepy" | "happy";
}

export interface SanctuarySummary {
  room: ChatRoom | null;
  agent: AgentProfile | null;
  activeGoalId?: string | null;
  pausedGoals?: GoalRunSummary[];
  recentGoals?: GoalRunSummary[];
  otherPendingApprovalsCount?: number;
  readyProvidersCount: number;
  activeProviderName?: string | null;
  schedules: ScheduledJob[];
  recentFiles: WorkspaceFileEntry[];
  memoryCount: number;
  browserActivity?: BrowserActivitySnapshot | null;
  terminalLines?: string[];
  recentMemories?: MemoryEntry[];
  pendingApprovals?: PermissionRequest[];
}

