import { AvatarVariant, MascotMood } from "../components/NubiMascot";

export interface AgentProfile {
  id: string;
  name: string;
  role: string;
  personality: string;
  avatarVariant: AvatarVariant;
  accentColor: string;
  mood: MascotMood;
  providerId: string;
  model: string;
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
  providerId: string;
  model: string;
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

export interface MemoryEntry {
  id: string;
  agentId?: string | null;
  category: "fact" | "preference" | "decision" | "episodic";
  content: string;
  tags: string[];
  importance: number;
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
  scope: string;
  target: string;
  reason: string;
  status: "pending" | "approved" | "denied";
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
