import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { detectIntentWhispers } from "../components/intentWhisper";
import { ActivityCapsule } from "../components/ActivityCapsule";
import { StudioDrawer } from "../components/StudioDrawer";
import type { ChatRoom, ProviderConfig, RoomMessage } from "../types/nubi";

const mockState = {
  providers: [] as ProviderConfig[],
  personalRoom: null as ChatRoom | null,
};

const READY_PROVIDER: ProviderConfig = {
  id: "ollama",
  displayName: "Ollama (Local)",
  category: "local_runtime",
  authMode: "local_no_auth",
  baseUrl: "http://127.0.0.1:11434",
  binaryCommand: "ollama",
  defaultModel: "llama3.2",
  enabled: true,
  hasSecret: false,
  officialDocsUrl: "https://ollama.com",
  lastStatus: "ready",
  idleTimeoutSecs: 90,
};

const PERSONAL_ROOM: ChatRoom = {
  id: "room-personal",
  title: "Nubi",
  kind: "direct",
  goal: "",
  agentIds: ["agent-nubi"],
  createdAt: "2026-12-28T00:00:00Z",
  updatedAt: "2026-12-28T00:00:00Z",
};

vi.mock("../api/bridge", () => ({
  isTauriDesktop: () => true,
  getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
  saveRemoteCredentials: vi.fn(),
  subscribeNubiEvents: () => () => {},
  isEvent: () => null,
  dockNativeBrowser: vi.fn(async () => true),
  closeNativeBrowser: vi.fn(async () => {}),
  nubiRpc: vi.fn(async (command: string, args?: Record<string, unknown>) => {
    switch (command) {
      case "list_agents":
        return mockState.personalRoom
          ? [
              {
                id: "agent-nubi",
                name: "Nubi",
                role: "Unified Coordinator",
                personality: "Warm and helpful.",
                avatarVariant: "nubi-core",
                accentColor: "#8B76F6",
                mood: "happy",
                providerId: "ollama",
                model: "llama3.2",
                workspacePath: "/workspaces/nubi",
                autonomyLevel: "balanced",
                allowedTools: ["write_file", "create_schedule"],
                status: "idle",
                createdAt: "",
                updatedAt: "",
              },
            ]
          : [];
      case "list_providers":
        return mockState.providers;
      case "list_rooms":
        return mockState.personalRoom ? [mockState.personalRoom] : [];
      case "personal_room":
        if (args?.existingOnly) return mockState.personalRoom;
        return mockState.personalRoom ?? PERSONAL_ROOM;
      case "get_token_usage":
        return {
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          byProvider: [],
          byAgent: [],
        };
      case "list_permission_requests":
      case "list_notifications":
      case "list_messages":
      case "list_active_turns":
      case "goal_runs":
        return [];
      case "memory_privacy":
        return false;
      case "goal_budget":
        return { maxSteps: 12, maxSeconds: 180, maxTokens: 40000 };
      case "sanctuary_summary":
        return {
          room: mockState.personalRoom,
          agent: null,
          readyProvidersCount: mockState.providers.filter((p) => p.enabled && p.lastStatus === "ready").length,
          activeProviderName: mockState.providers[0]?.displayName ?? null,
          schedules: [],
          recentFiles: [],
          memoryCount: 0,
        };
      case "get_system_snapshot":
        return {
          cpuUsagePercent: 1,
          processMemoryMb: 32,
          totalSystemMemoryMb: 16384,
          osName: "Linux",
          arch: "x86_64",
        };
      default:
        return [];
    }
  }),
}));

import App from "../App";

function makeToolMessage(id: string, phase: string, tool: string, content: string, approval?: string): RoomMessage {
  return {
    id,
    roomId: "room-personal",
    senderKind: "tool",
    senderId: "agent-nubi",
    senderName: "Nubi",
    content,
    metadataJson: JSON.stringify({ phase, tool, ...(approval ? { approval } : {}) }),
    promptTokens: 0,
    completionTokens: 0,
    createdAt: "2026-12-28T00:00:00Z",
  };
}

describe("detectIntentWhispers", () => {
  it("returns empty for short input", () => {
    expect(detectIntentWhispers("")).toEqual([]);
    expect(detectIntentWhispers("oi")).toEqual([]);
  });

  it("detects bilingual multi-domain intents capped at 2", () => {
    const ptHints = detectIntentWhispers("Pesquise preços e crie o arquivo plano.pdf todo dia às 9h");
    expect(ptHints.length).toBe(2);
    expect(ptHints.map((h) => h.domain)).toEqual(expect.arrayContaining(["files", "routines"]));

    const ptResearch = detectIntentWhispers("Pesquise preços e salve em uma nota");
    expect(ptResearch.map((h) => h.domain)).toEqual(expect.arrayContaining(["research", "files"]));

    const enHints = detectIntentWhispers("Search docs and fix the TypeScript bug in app.tsx");
    expect(enHints.length).toBe(2);
    expect(enHints.map((h) => h.domain)).toEqual(expect.arrayContaining(["research", "coding"]));
  });
});

describe("ActivityCapsule", () => {
  it("groups steps, auto-expands on approval, invokes decide callbacks and PDF download", () => {
    const onDecide = vi.fn();
    const onDownloadPdf = vi.fn();
    const messages = [
      makeToolMessage("m1", "verified", "create_pdf", "resumo.pdf · 2 KB"),
      makeToolMessage("m2", "approval", "create_schedule", "Agendar rotina diária", "perm-1"),
    ];

    render(
      <ActivityCapsule
        messages={messages}
        pt={true}
        toolLabels={{ create_pdf: "Criar PDF", create_schedule: "Agendar rotina" }}
        pendingApprovals={["perm-1"]}
        deciding={[]}
        routineAllowTools={new Set(["run_command"])}
        approveLabel="Aprovar"
        denyLabel="Negar"
        onDecide={onDecide}
        onDownloadPdf={onDownloadPdf}
      />,
    );

    expect(screen.getByTestId("activity-capsule")).toHaveClass("is-approval");
    expect(screen.getByText(/Confirmação rápida/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Baixar PDF/i }));
    expect(onDownloadPdf).toHaveBeenCalledWith("agent-nubi", "resumo.pdf · 2 KB");

    fireEvent.click(screen.getByRole("button", { name: "Negar" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", false);

    fireEvent.click(screen.getByRole("button", { name: "Aprovar" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true);
  });

  it("shows Allow always for routine-allowable tools and collapses done capsules", () => {
    const onDecide = vi.fn();
    const doneMessages = [makeToolMessage("d1", "verified", "write_file", "OK")];
    const { rerender } = render(
      <ActivityCapsule
        messages={doneMessages}
        pt={false}
        toolLabels={{ write_file: "Save file" }}
        pendingApprovals={[]}
        deciding={[]}
        routineAllowTools={new Set(["run_command"])}
        approveLabel="Approve"
        denyLabel="Deny"
        onDecide={onDecide}
        onDownloadPdf={vi.fn()}
      />,
    );
    const header = screen.getByRole("button", { name: /Nubi completed 1 step for you/i });
    expect(header).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(header);
    expect(screen.getByText("Completed.")).toBeInTheDocument();

    rerender(
      <ActivityCapsule
        messages={[makeToolMessage("p1", "approval", "run_command", "echo hi", "perm-2")]}
        pt={false}
        toolLabels={{ run_command: "Run command" }}
        pendingApprovals={["perm-2"]}
        deciding={[]}
        routineAllowTools={new Set(["run_command"])}
        approveLabel="Approve"
        denyLabel="Deny"
        onDecide={onDecide}
        onDownloadPdf={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Allow always" }));
    expect(onDecide).toHaveBeenCalledWith("perm-2", true, "run_command");
  });
});

describe("StudioDrawer", () => {
  it("opens, keeps Advanced collapsed by default, expands it, and selects nav items", () => {
    const onToggleAdvanced = vi.fn();
    const onSelect = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <StudioDrawer
        open={true}
        onClose={onClose}
        pt={true}
        slogan="Sua pequena equipe de agentes de IA"
        activeNav="personal"
        primaryItems={[{ id: "personal", label: "Conversar com Nubi", icon: <span /> }]}
        advancedItems={[{ id: "agents", label: "Equipe de Agentes", icon: <span /> }]}
        advancedExpanded={false}
        onToggleAdvanced={onToggleAdvanced}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByTestId("studio-drawer")).toHaveAttribute("open");
    expect(screen.getByTestId("advanced-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("nav-agents")).toBeNull();

    fireEvent.click(screen.getByTestId("advanced-toggle"));
    expect(onToggleAdvanced).toHaveBeenCalledTimes(1);

    rerender(
      <StudioDrawer
        open={true}
        onClose={onClose}
        pt={true}
        slogan="Sua pequena equipe de agentes de IA"
        activeNav="personal"
        primaryItems={[{ id: "personal", label: "Conversar com Nubi", icon: <span /> }]}
        advancedItems={[{ id: "agents", label: "Equipe de Agentes", icon: <span /> }]}
        advancedExpanded={true}
        onToggleAdvanced={onToggleAdvanced}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByTestId("nav-agents"));
    expect(onSelect).toHaveBeenCalledWith("agents");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("App unified Sanctuary landing", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("nubi_locale", "pt-BR");
    mockState.providers = [];
    mockState.personalRoom = null;
  });

  it("renders inline QuickConnectCard with zero ready providers instead of a blocking dead-end", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId("sanctuary-welcome")).toBeInTheDocument();
    });
    expect(screen.getByTestId("nubi-stage-hero")).toBeInTheDocument();
    expect(screen.getByTestId("quick-connect-card")).toBeInTheDocument();
    expect(screen.getByTestId("chat-composer-input")).toBeInTheDocument();
  });

  it("renders clean welcome Sanctuary and opens StudioDrawer when a provider is ready", async () => {
    mockState.providers = [READY_PROVIDER];
    mockState.personalRoom = PERSONAL_ROOM;

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId("sanctuary-welcome")).toBeInTheDocument();
    });
    expect(screen.getByTestId("nubi-stage-hero")).toBeInTheDocument();
    expect(screen.getByTestId("chat-composer-input")).toBeInTheDocument();
    expect(screen.queryByTestId("quick-connect-card")).toBeNull();

    fireEvent.click(screen.getByTestId("btn-studio-menu"));
    expect(screen.getByTestId("studio-drawer")).toHaveAttribute("open");
    expect(screen.getByTestId("advanced-toggle")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByTestId("advanced-toggle"));
    expect(screen.getByTestId("nav-agents")).toBeInTheDocument();
  });
});
