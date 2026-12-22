import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AgentCreatorPanel } from "../components/AgentCreatorPanel";
import { ProviderConfig, TeamBlueprint, ActivateBlueprintResult } from "../types/nubi";

const mockBlueprint: TeamBlueprint = {
  teamName: "Equipe Loja Encantada",
  summary: "Time completo para loja virtual",
  goal: "Administrar minha loja virtual",
  collaborationPlan: "Mia atende, Pip escreve copy e Momo acompanha pedidos.",
  roomTitle: "Loja Virtual — Equipe",
  generatedBy: "smart_template",
  providerUsed: "ollama",
  modelUsed: "llama3.2",
  agents: [
    {
      name: "Mia",
      role: "Atendimento",
      personality: "Empática e rápida.",
      instructions: "Responda clientes com carinho.",
      responsibilities: ["Responder clientes"],
      initialMemories: ["Atendimento acolhedor primeiro."],
      avatarVariant: "bunny",
      avatarAccessory: "headphones",
      avatarEyes: "sparkle",
      accentColor: "#EC6D98",
      recommendedProviderId: "ollama",
      recommendedModel: "llama3.2",
      modelReason: "Bom equilíbrio de velocidade.",
      autonomyLevel: "supervised",
      allowedTools: ["delegate_task", "remember_fact"],
      recommendedSkills: ["bilingual-product-copy"],
      recommendedMcpTags: ["crm"],
    },
    {
      name: "Pip",
      role: "Copy & Promoções",
      personality: "Criativo.",
      instructions: "Escreva descrições envolventes.",
      responsibilities: ["Descrições"],
      initialMemories: ["Destaque benefícios."],
      avatarVariant: "fox",
      avatarAccessory: "beret",
      avatarEyes: "wink",
      accentColor: "#F59376",
      recommendedProviderId: "ollama",
      recommendedModel: "llama3.2",
      modelReason: "Bom equilíbrio de velocidade.",
      autonomyLevel: "balanced",
      allowedTools: ["remember_fact", "write_file"],
      recommendedSkills: [],
      recommendedMcpTags: [],
    },
  ],
  automations: [
    {
      name: "Resumo matinal",
      description: "Checklist diário",
      triggerType: "schedule",
      intervalSeconds: 86400,
      agentName: "Mia",
      prompt: "Resuma as prioridades do dia.",
    },
  ],
};

const mockActivateResult: ActivateBlueprintResult = {
  room: {
    id: "room-loja",
    title: "Loja Virtual — Equipe",
    kind: "team",
    goal: "Administrar minha loja virtual",
    agentIds: ["a1", "a2"],
    createdAt: "",
    updatedAt: "",
  },
  agents: [
    {
      id: "a1",
      name: "Mia",
      role: "Atendimento",
      personality: "Empática",
      avatarVariant: "bunny",
      avatarAccessory: "headphones",
      avatarEyes: "sparkle",
      accentColor: "#EC6D98",
      mood: "happy",
      providerId: "ollama",
      model: "llama3.2",
      workspacePath: "/ws/a1",
      autonomyLevel: "supervised",
      allowedTools: ["remember_fact"],
      status: "idle",
      createdAt: "",
      updatedAt: "",
    },
  ],
  memoriesCreated: 3,
  schedulesCreated: 1,
  skillsEnabled: 1,
};

const nubiRpcMock = vi.fn(async (cmd: string, _args?: unknown) => {
  if (cmd === "generate_team_blueprint") return mockBlueprint;
  if (cmd === "activate_team_blueprint") return mockActivateResult;
  return [];
});

vi.mock("../api/bridge", () => ({
  nubiRpc: (cmd: string, args?: unknown) => nubiRpcMock(cmd, args as never),
}));

const providers: ProviderConfig[] = [
  {
    id: "ollama",
    displayName: "Ollama",
    category: "local_runtime",
    authMode: "local_no_auth",
    baseUrl: "http://127.0.0.1:11434",
    binaryCommand: "ollama",
    defaultModel: "llama3.2",
    enabled: true,
    hasSecret: false,
    officialDocsUrl: "https://ollama.com",
    lastStatus: "ready",
    idleTimeoutSecs: 120,
  },
];

describe("AgentCreatorPanel", () => {
  beforeEach(() => {
    nubiRpcMock.mockClear();
  });

  it("generates a blueprint from natural language, lets user customize it, and activates the team", async () => {
    const onTeamActivated = vi.fn(async () => {});
    const onNotify = vi.fn();

    render(
      <AgentCreatorPanel
        locale="pt-BR"
        providers={providers}
        onTeamActivated={onTeamActivated}
        onOpenProviders={() => {}}
        onNotify={onNotify}
      />
    );

    const input = screen.getByTestId("creator-goal-input");
    fireEvent.change(input, { target: { value: "Quero uma equipe de IAs para administrar minha loja virtual" } });
    fireEvent.click(screen.getByTestId("btn-generate-blueprint"));

    await waitFor(() => {
      expect(screen.getByTestId("blueprint-team-name")).toHaveValue("Equipe Loja Encantada");
    });

    expect(screen.getByTestId("blueprint-source-badge")).toHaveTextContent(/Assistente Inteligente Local/i);
    expect(screen.getByTestId("blueprint-agent-0")).toBeInTheDocument();
    expect(screen.getByTestId("blueprint-agent-1")).toBeInTheDocument();

    // Customize team name
    fireEvent.change(screen.getByTestId("blueprint-team-name"), {
      target: { value: "Super Loja Nubi" },
    });

    // Activate team
    fireEvent.click(screen.getByTestId("btn-activate-team"));

    await waitFor(() => {
      expect(nubiRpcMock).toHaveBeenCalledWith(
        "activate_team_blueprint",
        expect.objectContaining({
          activateAutomations: false,
          blueprint: expect.objectContaining({ teamName: "Super Loja Nubi" }),
        })
      );
      expect(onTeamActivated).toHaveBeenCalledWith(mockActivateResult);
    });
  });
});
