import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type {
  AgentProfile,
  AutomationWorkflow,
  ChatRoom,
  PermissionRequest,
  ProviderConfig,
  ScheduledJob,
} from "../types/nubi";

const mockRpc = vi.fn();
const mockSubscribers = new Set<(ev: { topic: string; payload: unknown }) => void>();

vi.mock("../api/bridge", () => ({
  isTauriDesktop: () => true,
  getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
  saveRemoteCredentials: vi.fn(),
  nubiRpc: (...args: unknown[]) => mockRpc(...args),
  subscribeNubiEvents: (cb: (ev: { topic: string; payload: unknown }) => void) => {
    mockSubscribers.add(cb);
    return () => {
      mockSubscribers.delete(cb);
    };
  },
}));

import { AgentsPanel } from "../components/AgentsPanel";
import { NubiHomePanel } from "../components/NubiHomePanel";
import { NubiWorkspacePanel } from "../components/NubiWorkspacePanel";
import { ChatRoomsPanel } from "../components/ChatRoomsPanel";
import { RoutinesSanctuaryPanel } from "../components/RoutinesSanctuaryPanel";

const READY_PROVIDER: ProviderConfig = {
  id: "openai-compatible",
  displayName: "OpenAI-Compatible",
  category: "cloud_api",
  authMode: "api_key",
  baseUrl: "https://api.example.com/v1",
  binaryCommand: "",
  defaultModel: "free-model-v2",
  enabled: true,
  hasSecret: true,
  officialDocsUrl: "",
  lastStatus: "ready",
  idleTimeoutSecs: 120,
};

const PERSONAL_AGENT: AgentProfile = {
  id: "agent-nubi",
  name: "Nubi",
  role: "Personal assistant",
  personality: "Helpful",
  avatarVariant: "nubi-core",
  accentColor: "#8B76F6",
  mood: "happy",
  providerId: "openai-compatible",
  model: "free-model-v2",
  inheritProviderModel: true,
  workspacePath: "/ws/nubi",
  autonomyLevel: "balanced",
  allowedTools: ["write_file", "run_command"],
  status: "idle",
  createdAt: "",
  updatedAt: "",
};

const ROOM: ChatRoom = {
  id: "room-personal",
  title: "Nubi",
  kind: "direct",
  goal: "",
  agentIds: ["agent-nubi"],
  createdAt: "",
  updatedAt: "",
};

describe("Manual usability & execution regressions (P1–P6)", () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockSubscribers.clear();
  });

  it("P1: AgentsPanel inherit toggle disables custom model and submits inheritProviderModel correctly", async () => {
    const onCreate = vi.fn(async () => {});
    render(
      <AgentsPanel
        locale="pt-BR"
        agents={[PERSONAL_AGENT]}
        providers={[READY_PROVIDER]}
        onCreateAgent={onCreate}
        onUpdateAgent={vi.fn(async () => {})}
        onDeleteAgent={vi.fn(async () => {})}
        onStartDirectChat={vi.fn(async () => {})}
        onNotify={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-new-agent"));
    const toggle = screen.getByTestId("toggle-inherit-model") as HTMLInputElement;
    const modelInput = screen.getByTestId("input-agent-model") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(modelInput.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("input-agent-name"), { target: { value: "Helper Inherit" } });
    fireEvent.click(screen.getByTestId("btn-save-agent"));
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Helper Inherit",
          inheritProviderModel: true,
          model: "",
        }),
      ),
    );

    // Now reopen and uncheck inherit to save an explicit custom model.
    fireEvent.click(screen.getByTestId("btn-new-agent"));
    const toggle2 = screen.getByTestId("toggle-inherit-model") as HTMLInputElement;
    fireEvent.click(toggle2);
    const modelInput2 = screen.getByTestId("input-agent-model") as HTMLInputElement;
    expect(modelInput2.disabled).toBe(false);
    fireEvent.change(screen.getByTestId("input-agent-name"), { target: { value: "Helper Custom" } });
    fireEvent.change(modelInput2, { target: { value: "pinned-model-x" } });
    fireEvent.click(screen.getByTestId("btn-save-agent"));
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Helper Custom",
          inheritProviderModel: false,
          model: "pinned-model-x",
        }),
      ),
    );
  });

  it("P3: NubiWorkspacePanel isolates approvals and paused state from other goals", async () => {
    mockRpc.mockImplementation(async (cmd: string) => {
      if (cmd === "list_messages") return [];
      if (cmd === "goal_runs") {
        return [{ id: "goal-A", goal: "Old paused task", status: "paused" }];
      }
      if (cmd === "list_workspace_files") return [];
      return [];
    });

    const goalAApproval: PermissionRequest = {
      id: "perm-a",
      agentId: "agent-nubi",
      agentName: "Nubi",
      roomId: "room-personal",
      goalId: "goal-A",
      scope: "goal.run_command",
      target: "rm -rf old",
      reason: "Old task permission",
      status: "pending",
      createdAt: "",
    };

    render(
      <NubiWorkspacePanel
        locale="pt-BR"
        hasReadyProvider={true}
        room={ROOM}
        agent={PERSONAL_AGENT}
        activeGoalId="goal-B"
        pausedGoals={[{ id: "goal-A", goal: "Old paused task", status: "paused" }]}
        activePlan={null}
        browserActivity={null}
        terminalLines={[]}
        liveSteps={[]}
        pendingApprovals={[goalAApproval]}
        turnPhase="started"
        onRefreshCore={vi.fn(async () => {})}
        onSendGuidance={vi.fn(async () => {})}
        onNewTask={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("workspace-approvals")).toBeNull();
    expect(screen.getByTestId("btn-workspace-pause")).toHaveTextContent("Pausar");
    expect(screen.getByTestId("workspace-other-paused")).toHaveTextContent("Old paused task");
  });

  it("P4: NubiHomePanel, NubiWorkspacePanel, and ChatRoomsPanel preserve draft on send failure and clear only after confirmation", async () => {
    const failingSubmit = vi.fn(async () => {
      throw new Error("HTTP 402 Payment Required");
    });
    const { unmount: u1 } = render(
      <NubiHomePanel
        locale="pt-BR"
        hasReadyProvider={true}
        providers={[READY_PROVIDER]}
        onSubmitGoal={failingSubmit}
        onConnected={vi.fn(async () => {})}
        onOpenAdvancedProviders={vi.fn()}
      />,
    );

    const homeInput = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;
    fireEvent.change(homeInput, { target: { value: "Meu pedido importante" } });
    fireEvent.click(screen.getByTestId("chat-send-btn"));
    await waitFor(() => expect(screen.getByTestId("home-send-error")).toHaveTextContent("HTTP 402"));
    expect(homeInput.value).toBe("Meu pedido importante");
    u1();

    mockRpc.mockImplementation(async (cmd: string) => {
      if (cmd === "list_messages" || cmd === "goal_runs" || cmd === "list_workspace_files") return [];
      return [];
    });
    const failingGuidance = vi.fn(async () => {
      throw new Error("Gateway RPC error (500)");
    });
    const { unmount: u2 } = render(
      <NubiWorkspacePanel
        locale="pt-BR"
        hasReadyProvider={true}
        room={ROOM}
        agent={PERSONAL_AGENT}
        activeGoalId="goal-B"
        activePlan={null}
        browserActivity={null}
        terminalLines={[]}
        liveSteps={[]}
        pendingApprovals={[]}
        turnPhase="idle"
        onRefreshCore={vi.fn(async () => {})}
        onSendGuidance={failingGuidance}
        onNewTask={vi.fn()}
        onNotify={vi.fn()}
      />,
    );
    const guideInput = screen.getByTestId("workspace-guidance-input") as HTMLInputElement;
    fireEvent.change(guideInput, { target: { value: "Continue com fontes oficiais" } });
    fireEvent.submit(guideInput.closest("form")!);
    await waitFor(() => expect(screen.getByTestId("workspace-send-error")).toBeInTheDocument());
    expect(guideInput.value).toBe("Continue com fontes oficiais");
    u2();

    mockRpc.mockImplementation(async (cmd: string) => {
      if (cmd === "send_room_message") throw new Error("Connection refused");
      if (
        cmd === "list_permission_requests" ||
        cmd === "list_messages" ||
        cmd === "list_active_turns" ||
        cmd === "list_memories"
      ) {
        return [];
      }
      return false;
    });
    render(
      <ChatRoomsPanel
        locale="pt-BR"
        rooms={[ROOM]}
        activeRoomId={ROOM.id}
        agents={[PERSONAL_AGENT]}
        onSelectRoom={vi.fn()}
        onRefreshRooms={vi.fn(async () => {})}
        onNotify={vi.fn()}
        onOpenProviders={vi.fn()}
        onTypingChange={vi.fn()}
      />,
    );
    const roomInput = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;
    fireEvent.change(roomInput, { target: { value: "Texto preservado" } });
    fireEvent.click(screen.getByTestId("chat-send-btn"));
    await waitFor(() => expect(screen.getByText(/Seu texto foi mantido/i)).toBeInTheDocument());
    expect(roomInput.value).toBe("Texto preservado");
  });

  it("P5: NubiWorkspacePanel shows HTTP 402 guidance and Open AI Providers button", () => {
    const onOpenProviders = vi.fn();
    mockRpc.mockResolvedValue([]);
    render(
      <NubiWorkspacePanel
        locale="pt-BR"
        hasReadyProvider={true}
        room={ROOM}
        agent={PERSONAL_AGENT}
        activeGoalId="goal-402"
        turnError={{ message: "HTTP 402 Payment Required", errorCode: "billing_required" }}
        activePlan={null}
        browserActivity={null}
        terminalLines={[]}
        liveSteps={[]}
        pendingApprovals={[]}
        turnPhase="failed"
        onRefreshCore={vi.fn(async () => {})}
        onSendGuidance={vi.fn(async () => {})}
        onNewTask={vi.fn()}
        onOpenProviders={onOpenProviders}
        onNotify={vi.fn()}
      />,
    );
    expect(screen.getByTestId("workspace-turn-error")).toHaveTextContent(/HTTP 402/);
    expect(screen.getByTestId("workspace-turn-error")).toHaveTextContent(/sem novas tentativas/i);
    fireEvent.click(screen.getByTestId("btn-open-providers-from-error"));
    expect(onOpenProviders).toHaveBeenCalledTimes(1);
  });

  it("P6: RoutinesSanctuaryPanel shows workflows + schedules, respects empty list over fallbackSchedules, and routes Edit to full editor", async () => {
    const staleFallback: ScheduledJob[] = [
      {
        id: "stale-1",
        name: "Rotina Antiga Deletada",
        cronExpr: "0 9 * * *",
        intervalSeconds: 86400,
        agentId: "agent-nubi",
        prompt: "não deveria aparecer",
        proactive: true,
        enabled: true,
      },
    ];
    const wf: AutomationWorkflow = {
      id: "wf-1",
      name: "Resumo Matinal",
      description: "Fluxo visual real",
      goal: "Resumir tarefas",
      triggerKind: "manual",
      triggerConfig: {},
      steps: [],
      enabled: true,
      proactive: true,
      generatedBy: "manual",
      lastStatus: "idle",
      createdAt: "",
      updatedAt: "",
    };
    mockRpc.mockImplementation(async (cmd: string) => {
      if (cmd === "list_schedules") return [];
      if (cmd === "list_workflows") return [wf];
      return [];
    });
    const onOpenFull = vi.fn();
    render(
      <RoutinesSanctuaryPanel
        locale="pt-BR"
        agentId="agent-nubi"
        roomId="room-personal"
        fallbackSchedules={staleFallback}
        onOpenFullAutomations={onOpenFull}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText("Resumo Matinal")).toBeInTheDocument());
    expect(screen.queryByText("Rotina Antiga Deletada")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Editar/i }));
    expect(onOpenFull).toHaveBeenCalledWith({ tab: "builder", workflowId: "wf-1" });
  });
});
