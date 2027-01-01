import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type {
  BrowserActivitySnapshot,
  ChatRoom,
  MemoryEntry,
  NubiAppearancePrefs,
  PermissionRequest,
  ProviderConfig,
  ScheduledJob,
} from "../types/nubi";

const rpcMock = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
  switch (command) {
    case "list_messages":
      return [
        {
          id: "m1",
          roomId: "room-personal",
          senderKind: "user",
          senderId: null,
          senderName: "Você",
          content: "Pesquisar APIs gratuitas de IA",
          metadataJson: "{}",
          promptTokens: 0,
          completionTokens: 0,
          createdAt: "2026-12-28T10:00:00Z",
        },
        {
          id: "m2",
          roomId: "room-personal",
          senderKind: "tool",
          senderId: "agent-nubi",
          senderName: "Nubi",
          content: "Buscando fontes oficiais",
          metadataJson: JSON.stringify({ phase: "verified", tool: "intelligent_search", plan: "Buscar fontes oficiais" }),
          promptTokens: 0,
          completionTokens: 0,
          createdAt: "2026-12-28T10:00:02Z",
        },
      ];
    case "list_workspace_files":
      return [
        {
          name: "relatorio-apis.md",
          relativePath: "relatorio-apis.md",
          isDir: false,
          sizeBytes: 1240,
          modifiedAt: "2026-12-28T10:01:00Z",
        },
      ];
    case "read_workspace_file":
      return { content: "# Relatório\n\nComparativo de APIs gratuitas." };
    case "list_memories":
      return [
        {
          id: "mem-1",
          agentId: "agent-nubi",
          category: "preference",
          content: "Prefere respostas organizadas em tabela",
          tags: ["formato"],
          importance: 4,
          createdAt: "2026-12-28T09:00:00Z",
          source: "auto",
        },
        {
          id: "mem-2",
          agentId: "agent-nubi",
          category: "fact",
          content: "Projeto principal é o Nubi 2.0",
          tags: ["nubi"],
          importance: 4,
          createdAt: "2026-12-28T09:05:00Z",
        },
      ] satisfies MemoryEntry[];
    case "memory_privacy":
      return false;
    case "store_memory":
      return { id: "mem-new" };
    case "list_schedules":
      return [
        {
          id: "job-1",
          name: "Resumo da manhã",
          cronExpr: "0 9 * * *",
          intervalSeconds: 86400,
          agentId: "agent-nubi",
          roomId: "room-personal",
          prompt: "Resuma minhas prioridades do dia.",
          proactive: true,
          enabled: true,
        },
      ] satisfies ScheduledJob[];
    case "create_schedule":
      return { id: "job-2" };
    case "set_tool_grant":
      return true;
    case "resolve_permission_request":
      return { status: "approved" };
    case "exec_workspace_terminal":
      return {
        command: "ls",
        cwd: "/tmp",
        exitCode: 0,
        stdout: "relatorio-apis.md\n",
        stderr: "",
        durationMs: 12,
      };
    default:
      return [];
  }
});

vi.mock("../api/bridge", () => ({
  isTauriDesktop: () => true,
  getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
  saveRemoteCredentials: vi.fn(),
  subscribeNubiEvents: () => () => {},
  nubiRpc: (command: string, args?: Record<string, unknown>) => rpcMock(command, args),
}));

import { NubiHomePanel } from "../components/NubiHomePanel";
import { NubiWorkspacePanel } from "../components/NubiWorkspacePanel";
import { MemorySanctuaryPanel } from "../components/MemorySanctuaryPanel";
import { RoutinesSanctuaryPanel } from "../components/RoutinesSanctuaryPanel";
import { SettingsHubPanel } from "../components/SettingsHubPanel";

const DEFAULT_APPEARANCE: NubiAppearancePrefs = {
  roomTheme: "cloud-room",
  timeOfDay: "auto",
  species: "cloud",
  color: "#8B76F6",
  accessory: "none",
  eyes: "sparkle",
};

const READY_PROVIDER: ProviderConfig = {
  id: "lm-studio",
  displayName: "LM Studio",
  category: "local_runtime",
  authMode: "local_no_auth",
  baseUrl: "http://127.0.0.1:1234/v1",
  binaryCommand: "",
  defaultModel: "local-model",
  enabled: true,
  hasSecret: false,
  officialDocsUrl: "https://lmstudio.ai",
  lastStatus: "ready",
  idleTimeoutSecs: 90,
};

const ROOM: ChatRoom = {
  id: "room-personal",
  title: "Nubi",
  kind: "direct",
  goal: "Pesquisar APIs gratuitas de IA",
  agentIds: ["agent-nubi"],
  createdAt: "2026-12-28T09:00:00Z",
  updatedAt: "2026-12-28T10:00:00Z",
};

const AGENT = {
  id: "agent-nubi",
  name: "Nubi",
  role: "Coordinator",
  personality: "Warm",
  avatarVariant: "cloud" as const,
  accentColor: "#8B76F6",
  mood: "happy" as const,
  providerId: "lm-studio",
  model: "local-model",
  workspacePath: "/tmp/nubi",
  autonomyLevel: "balanced" as const,
  allowedTools: ["intelligent_search", "write_file"],
  status: "idle" as const,
  createdAt: "",
  updatedAt: "",
};

const BROWSER_ACT: BrowserActivitySnapshot = {
  agentId: "agent-nubi",
  roomId: "room-personal",
  action: "navigate",
  status: "ready",
  url: "https://docs.ai.dev/limites-api",
  title: "Limites da API",
  tabs: [
    { title: "Limites da API", url: "https://docs.ai.dev/limites-api" },
    { title: "Visão geral", url: "https://docs.ai.dev/overview" },
    { title: "Guias", url: "https://docs.ai.dev/guides" },
  ],
  summary: "Resumo oficial de limites por minuto e cotas gratuitas.",
  results: [],
  tables: [
    {
      headers: ["Plano", "Limite", "Custo"],
      rows: [
        ["Gratuito", "10 por minuto", "R$ 0"],
        ["Pro", "100 por minuto", "R$ 49/mês"],
      ],
    },
  ],
  headings: [],
  citations: [{ label: "Docs AI", url: "https://docs.ai.dev/limites-api" }],
  updatedAt: "2026-12-28T10:01:00Z",
};

describe("Nubi 2.0 experience", () => {
  beforeEach(() => {
    rpcMock.mockClear();
  });

  it("renders NubiHomePanel with 3 quick actions, resume pill, plush hero, and prompt submit", async () => {
    const onSubmitGoal = vi.fn();
    const onOpenActiveTask = vi.fn();

    render(
      <NubiHomePanel
        locale="pt-BR"
        hasReadyProvider={true}
        providers={[READY_PROVIDER]}
        activeTaskLabel="Pesquisar APIs gratuitas de IA"
        onOpenActiveTask={onOpenActiveTask}
        onSubmitGoal={onSubmitGoal}
        onConnected={vi.fn()}
        onOpenAdvancedProviders={vi.fn()}
      />,
    );

    expect(screen.getByText("O que vamos fazer hoje?")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Me conta sua ideia...")).toBeInTheDocument();
    expect(screen.getByTestId("quick-action-research")).toBeInTheDocument();
    expect(screen.getByTestId("quick-action-files")).toBeInTheDocument();
    expect(screen.getByTestId("quick-action-routine")).toBeInTheDocument();
    expect(screen.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "home");

    fireEvent.click(screen.getByTestId("home-resume-task-banner"));
    expect(onOpenActiveTask).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId("chat-composer-input"), {
      target: { value: "Compare APIs de IA" },
    });
    fireEvent.click(screen.getByTestId("chat-send-btn"));
    await waitFor(() => expect(onSubmitGoal).toHaveBeenCalledWith("Compare APIs de IA"));
  });

  it("renders NubiWorkspacePanel timeline, pastel browser table highlight, ARIA roving tabs, pause/resume, and normalized approval grant", async () => {
    const approval: PermissionRequest = {
      id: "perm-9",
      agentId: "agent-nubi",
      agentName: "Nubi",
      scope: "goal.run_command",
      target: "ls -la",
      reason: "Listar arquivos do workspace",
      status: "pending",
      createdAt: "2026-12-28T10:02:00Z",
    };

    render(
      <NubiWorkspacePanel
        locale="pt-BR"
        hasReadyProvider={true}
        room={ROOM}
        agent={AGENT}
        activePlan={null}
        browserActivity={BROWSER_ACT}
        terminalLines={["$ echo oi", "oi"]}
        liveSteps={[]}
        pendingApprovals={[approval]}
        turnPhase="idle"
        onRefreshCore={vi.fn(async () => {})}
        onSendGuidance={vi.fn(async () => {})}
        onNewTask={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByText("Pesquisar APIs gratuitas de IA")).toBeInTheDocument();
    expect(screen.getByTestId("workspace-timeline")).toBeInTheDocument();
    expect(screen.getByTestId("live-browser-chrome")).toBeInTheDocument();
    expect(screen.getByText("10 por minuto")).toBeInTheDocument();
    expect(screen.getByText("Gratuito").closest("tr")).toHaveClass("is-highlighted");
    expect(screen.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "approval");

    // Pause action calls pause_goal RPC
    fireEvent.click(screen.getByTestId("btn-workspace-pause"));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("pause_goal", { roomId: "room-personal" });
    });

    // Routine allow strips the "goal." prefix before calling set_tool_grant
    fireEvent.click(screen.getByRole("button", { name: "Permitir rotina" }));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("set_tool_grant", {
        tool: "run_command",
        decision: "allow",
      });
      expect(rpcMock).toHaveBeenCalledWith("resolve_permission_request", {
        id: "perm-9",
        approved: true,
      });
    });

    // Keyboard roving focus on WAI-ARIA tablist
    const browserTab = screen.getByTestId("ws-tab-browser");
    browserTab.focus();
    fireEvent.keyDown(browserTab, { key: "ArrowRight" });
    expect(screen.getByTestId("workspace-terminal-pane")).toBeInTheDocument();
    expect(screen.getByText("$ echo oi")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ws-tab-files"));
    await waitFor(() => expect(screen.getAllByText("relatorio-apis.md").length).toBeGreaterThanOrEqual(1));

    fireEvent.click(screen.getByTestId("ws-tab-chat"));
    expect(screen.getByTestId("workspace-chat-pane")).toBeInTheDocument();
  });

  it("filters learned preferences and stores new memory in MemorySanctuaryPanel", async () => {
    render(<MemorySanctuaryPanel locale="pt-BR" agentId="agent-nubi" onNotify={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Prefere respostas organizadas em tabela")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: "Preferências aprendidas" }));
    expect(screen.getByText("Prefere respostas organizadas em tabela")).toBeInTheDocument();
    expect(screen.queryByText("Projeto principal é o Nubi 2.0")).toBeNull();

    fireEvent.change(screen.getByTestId("memory-add-input"), {
      target: { value: "Gosto de resumos objetivos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lembrar" }));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith(
        "store_memory",
        expect.objectContaining({ content: "Gosto de resumos objetivos", category: "preference" }),
      );
    });
  });

  it("lists and creates proactive routines in RoutinesSanctuaryPanel", async () => {
    render(
      <RoutinesSanctuaryPanel
        locale="pt-BR"
        agentId="agent-nubi"
        roomId="room-personal"
        onOpenFullAutomations={vi.fn()}
        onNotify={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText("Resumo da manhã")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("routine-prompt-input"), {
      target: { value: "Organizar meus e-mails pendentes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar rotina" }));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith(
        "create_schedule",
        expect.objectContaining({ prompt: "Organizar meus e-mails pendentes", agentId: "agent-nubi" }),
      );
    });
  });

  it("switches realistic plush companion moods in SettingsHubPanel", () => {
    render(
      <SettingsHubPanel
        locale="pt-BR"
        theme="light"
        palette="lavender"
        accentColor="#8B76F6"
        providers={[READY_PROVIDER]}
        hasReadyProvider={true}
        appearance={DEFAULT_APPEARANCE}
        onAppearanceChange={vi.fn()}
        onThemeChange={vi.fn()}
        onPaletteChange={vi.fn()}
        onLocaleChange={vi.fn()}
        onRefresh={vi.fn(async () => {})}
        onOpenAdvancedSection={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByTestId("companion-showcase")).toBeInTheDocument();
    expect(screen.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "home");

    fireEvent.click(screen.getByTestId("showcase-state-approval"));
    expect(screen.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "approval");

    fireEvent.click(screen.getByTestId("showcase-state-done"));
    expect(screen.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "celebrating");
  });
});
