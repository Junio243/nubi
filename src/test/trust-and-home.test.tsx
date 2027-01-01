import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type {
  AgentProfile,
  ChatRoom,
  GoalRunSummary,
  PermissionRequest,
  ProviderConfig,
  ProviderHealthReport,
} from "../types/nubi";

const mockRpc = vi.fn();

vi.mock("../api/bridge", () => ({
  isTauriDesktop: () => true,
  getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
  saveRemoteCredentials: vi.fn(),
  nubiRpc: (...args: unknown[]) => mockRpc(...args),
  subscribeNubiEvents: () => () => {},
}));

import { ProvidersPanel } from "../components/ProvidersPanel";
import { MemorySanctuaryPanel } from "../components/MemorySanctuaryPanel";
import { NubiHomePanel } from "../components/NubiHomePanel";

const COPILOT_PROVIDER: ProviderConfig = {
  id: "github-copilot",
  displayName: "GitHub Copilot",
  category: "cli_agent",
  authMode: "github_account",
  baseUrl: "",
  binaryCommand: "gh",
  defaultModel: "gpt-4o",
  enabled: true,
  hasSecret: false,
  officialDocsUrl: "https://docs.github.com/copilot",
  lastStatus: "authenticated",
  idleTimeoutSecs: 120,
};

const LM_STUDIO: ProviderConfig = {
  id: "lm-studio",
  displayName: "LM Studio",
  category: "local_runtime",
  authMode: "local_no_auth",
  baseUrl: "http://127.0.0.1:1234/v1",
  binaryCommand: "",
  defaultModel: "qwen2.5-7b",
  enabled: true,
  hasSecret: false,
  officialDocsUrl: "https://lmstudio.ai",
  lastStatus: "model_unavailable",
  idleTimeoutSecs: 120,
};

const AGENT_NUBI: AgentProfile = {
  id: "ag-nubi",
  name: "Nubi",
  role: "Coordinator",
  personality: "Helpful",
  avatarVariant: "nubi-core",
  accentColor: "#8B76F6",
  mood: "happy",
  providerId: "lm-studio",
  model: "qwen2.5-7b",
  workspacePath: "/ws/nubi",
  autonomyLevel: "balanced",
  allowedTools: ["run_command", "write_file"],
  status: "working",
  createdAt: "",
  updatedAt: "",
};

const AGENT_DEV: AgentProfile = {
  ...AGENT_NUBI,
  id: "ag-dev",
  name: "Dev",
  role: "Developer",
  avatarVariant: "cat",
  status: "idle",
};

const PERSONAL_ROOM: ChatRoom = {
  id: "room-personal",
  title: "Nubi",
  kind: "direct",
  goal: "",
  agentIds: ["ag-nubi"],
  createdAt: "",
  updatedAt: "",
};

const TEAM_ROOM: ChatRoom = {
  id: "room-team",
  title: "Site Alxia",
  kind: "team",
  goal: "Build website",
  agentIds: ["ag-nubi", "ag-dev"],
  createdAt: "",
  updatedAt: "",
};

describe("Round-2 trust, provider honesty, memory review, and unified Home hub", () => {
  beforeEach(() => {
    mockRpc.mockReset();
  });

  it("ProvidersPanel shows 4 capability pills, keeps Copilot unready until inference, and refreshes catalog", async () => {
    const copilotReport: ProviderHealthReport = {
      providerId: "github-copilot",
      reachable: true,
      authReady: false,
      binaryFound: "/usr/bin/gh",
      protocol: "gh-cli",
      availableModels: [],
      summary: "gh authenticated, inference not verified",
      checkedAt: new Date().toISOString(),
      installed: true,
      authenticated: true,
      modelAvailable: false,
      inferenceVerified: false,
      catalogSupported: false,
      status: "authenticated",
    };
    const catalogReport: ProviderHealthReport = {
      providerId: "lm-studio",
      reachable: true,
      authReady: false,
      protocol: "openai-compatible",
      availableModels: ["alpha-1", "beta-2"],
      summary: "Configured model missing",
      checkedAt: new Date().toISOString(),
      installed: true,
      authenticated: true,
      modelAvailable: false,
      inferenceVerified: false,
      catalogSupported: true,
      status: "model_unavailable",
    };
    mockRpc.mockImplementation(async (cmd: string, args?: { id?: string }) => {
      if (cmd === "probe_provider" && args?.id === "github-copilot") return copilotReport;
      if (cmd === "refresh_provider_models" && args?.id === "lm-studio") {
        return {
          providerId: "lm-studio",
          models: ["alpha-1", "beta-2"],
          catalogSupported: true,
          modelAvailable: false,
          status: "model_unavailable",
          summary: "Catalog refreshed",
          report: catalogReport,
        };
      }
      return [];
    });

    const onRefresh = vi.fn(async () => {});
    const onNotify = vi.fn();
    render(
      <ProvidersPanel
        locale="pt-BR"
        providers={[COPILOT_PROVIDER, LM_STUDIO]}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />,
    );

    const copilotCard = screen.getByTestId("provider-card-github-copilot");
    expect(copilotCard.textContent).toContain("Autenticado — testar inferência");
    expect(copilotCard.textContent).not.toContain("Pronto");

    const probeBtn = copilotCard.querySelector("button");
    expect(probeBtn).toBeTruthy();
    fireEvent.click(probeBtn!);

    await waitFor(() => {
      expect(screen.getByTestId("provider-checks-github-copilot")).toBeTruthy();
    });
    const checks = screen.getByTestId("provider-checks-github-copilot");
    expect(checks.textContent).toContain("Instalação");
    expect(checks.textContent).toContain("Autenticação");
    expect(checks.textContent).toContain("Modelo");
    expect(checks.textContent).toContain("Inferência");

    fireEvent.click(screen.getByTestId("btn-refresh-models-lm-studio"));
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("refresh_provider_models", { id: "lm-studio" });
    });
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith("2 modelo(s) atualizado(s).", "success");
    });
  });

  it("MemorySanctuaryPanel renders flagged legacy memories and resolves confirm/dismiss", async () => {
    mockRpc.mockImplementation(async (cmd: string) => {
      if (cmd === "list_memory_reviews") {
        return [
          {
            id: "mem-rev-1",
            content: "Ran build.sh with exit code 1",
            category: "execution.success",
            createdAt: new Date().toISOString(),
            reason: "non-zero exit recorded as success",
          },
        ];
      }
      if (cmd === "resolve_memory_review") {
        return { resolved: true, kept: true };
      }
      return [];
    });

    const onNotify = vi.fn();
    render(<MemorySanctuaryPanel locale="pt-BR" agentId="ag-nubi" onNotify={onNotify} />);

    await waitFor(() => {
      expect(screen.getByTestId("memory-review-panel")).toBeTruthy();
    });
    const item = screen.getByTestId("memory-review-item-mem-rev-1");
    expect(item.textContent).toContain("exit code 1");

    fireEvent.click(item.querySelector("button.btn-soft")!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("resolve_memory_review", {
        id: "mem-rev-1",
        keep: true,
      });
    });
  });

  it("NubiHomePanel supports conversation validation/create/delete and renders full Mission Hub", async () => {
    const onCreate = vi.fn(async () => TEAM_ROOM);
    const onDelete = vi.fn(async () => {});
    const onApprove = vi.fn(async () => {});
    const recentGoal: GoalRunSummary = {
      id: "goal-42",
      room: "room-team",
      agent: "ag-nubi",
      goal: "Criar site integrado",
      status: "running",
      tokens: 1240,
      promptTokens: 900,
      completionTokens: 340,
      llmCalls: 2,
      usd: 0.0018,
      involvedAgents: ["ag-nubi", "ag-dev"],
      resultSummary: "style.css e index.html verificados.",
      lastError: "Provedor temporariamente indisponível",
    };
    const approval: PermissionRequest = {
      id: "perm-9",
      agentId: "ag-dev",
      agentName: "Dev",
      roomId: "room-team",
      goalId: "goal-42",
      scope: "goal.run_command",
      target: "npm run build",
      reason: "Validar build do site",
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    render(
      <NubiHomePanel
        locale="pt-BR"
        hasReadyProvider={true}
        providers={[LM_STUDIO]}
        agentId="ag-nubi"
        roomId="room-team"
        rooms={[PERSONAL_ROOM, TEAM_ROOM]}
        agents={[AGENT_NUBI, AGENT_DEV]}
        personalRoomId="room-personal"
        selectedRoomId="room-team"
        activeGoalId="goal-42"
        recentGoals={[recentGoal]}
        liveSteps={[
          {
            roomId: "room-team",
            agentId: "ag-nubi",
            goalId: "goal-42",
            phase: "verified",
            tool: "delegate_task",
            label: "Delegou style.css para Dev",
            detail: "OK",
          },
        ]}
        pendingApprovals={[approval]}
        turnPhase="started"
        onCreateConversation={onCreate}
        onDeleteConversation={onDelete}
        onApprovePermission={onApprove}
        onSubmitGoal={vi.fn()}
        onConnected={async () => {}}
        onOpenAdvancedProviders={() => {}}
      />,
    );

    expect(screen.getByTestId("home-conversations-bar")).toBeTruthy();
    expect(screen.getByTestId("home-mission-hub")).toBeTruthy();
    expect(screen.getByTestId("home-involved-agents").textContent).toContain("Dev");
    expect(screen.getByTestId("home-progress-steps").textContent).toContain("Delegou style.css");
    expect(screen.getByTestId("home-goal-usage").textContent).toContain("1.240 tok · $0.0018");
    expect(screen.getByTestId("home-mission-error").textContent).toContain("indisponível");

    fireEvent.click(screen.getByTestId("btn-home-approve-perm-9"));
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith("perm-9", true, undefined);
    });

    // 2-click delete on non-personal room
    const delBtn = screen.getByTestId("btn-home-delete-room-room-team");
    fireEvent.click(delBtn);
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(delBtn);
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith("room-team");
    });

    // Open New Conversation modal and validate empty title
    fireEvent.click(screen.getByTestId("btn-home-new-conversation"));
    fireEvent.click(screen.getByTestId("btn-home-create-room-submit"));
    expect(screen.getByTestId("home-room-form-error")).toBeTruthy();
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("home-room-title-input"), {
      target: { value: "Nova Equipe" },
    });
    fireEvent.click(screen.getByTestId("btn-home-create-room-submit"));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        title: "Nova Equipe",
        kind: "team",
        goal: "",
        agentIds: ["ag-nubi", "ag-dev"],
      });
    });
  });
});
