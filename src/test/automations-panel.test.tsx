import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AutomationsPanel } from "../components/AutomationsPanel";
import type {
  AgentProfile,
  AutomationWorkflow,
  ChatRoom,
  ProviderConfig,
  ReusableTemplate,
  WorkflowBlueprintResponse,
  WorkflowRunRecord,
} from "../types/nubi";

const agents: AgentProfile[] = [
  {
    id: "agent-nubi-lead",
    name: "Nubi",
    role: "Coordinator",
    personality: "Warm",
    avatarVariant: "cloud",
    accentColor: "#8B76F6",
    mood: "happy",
    providerId: "ollama",
    model: "llama3.2",
    workspacePath: "/ws/nubi",
    autonomyLevel: "balanced",
    allowedTools: ["remember_fact"],
    status: "idle",
    createdAt: "",
    updatedAt: "",
  },
];

const rooms: ChatRoom[] = [
  {
    id: "room-hq",
    title: "Cloud HQ",
    kind: "team",
    goal: "Collaborate",
    agentIds: ["agent-nubi-lead"],
    createdAt: "",
    updatedAt: "",
  },
];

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

const generatedBp: WorkflowBlueprintResponse = {
  generatedBy: "smart_template",
  explanation: "Fluxo montado com gatilho agendado e notificação.",
  suggestedAgents: [],
  recommendedSkills: [],
  workflow: {
    name: "Fluxo: Resumo matinal",
    description: "Resumo diário automático",
    goal: "Toda manhã resumir prioridades",
    triggerKind: "schedule",
    triggerConfig: { intervalSeconds: 86400 },
    roomId: "room-hq",
    enabled: false,
    proactive: true,
    generatedBy: "smart_template",
    steps: [
      {
        id: "s1",
        name: "Gerar resumo",
        kind: "agent_task",
        agentId: "agent-nubi-lead",
        instructions: "Resuma as prioridades do dia.",
        conditionKind: "always",
        conditionValue: "",
        maxRetries: 1,
        onError: "continue",
        requireApproval: false,
      },
      {
        id: "s2",
        name: "Avisar equipe",
        kind: "notify",
        agentId: "agent-nubi-lead",
        instructions: "Bom dia: {{prev_output}}",
        conditionKind: "previous_succeeded",
        conditionValue: "",
        maxRetries: 0,
        onError: "continue",
        requireApproval: false,
      },
    ],
  },
};

const savedWf: AutomationWorkflow = {
  ...generatedBp.workflow,
  id: "wf-123",
  lastRunAt: null,
  lastStatus: "idle",
  createdAt: "2026-12-21T00:00:00Z",
  updatedAt: "2026-12-21T00:00:00Z",
};

const runRecord: WorkflowRunRecord = {
  id: "wfr-1",
  workflowId: "wf-123",
  workflowName: savedWf.name,
  triggerReason: "manual",
  status: "completed",
  summary: "Tudo pronto!",
  startedAt: "2026-12-21T10:00:00Z",
  finishedAt: "2026-12-21T10:00:02Z",
  stepResults: [
    {
      stepId: "s1",
      stepName: "Gerar resumo",
      kind: "agent_task",
      agentId: "agent-nubi-lead",
      agentName: "Nubi",
      status: "completed",
      conditionPassed: true,
      attempts: 1,
      output: "Prioridade 1: cuidar da loja.",
      durationMs: 1200,
    },
  ],
};

const templates: ReusableTemplate[] = [
  {
    id: "tpl-team-1",
    kind: "team",
    name: "Equipe Loja Virtual",
    description: "Atendimento e campanhas",
    category: "ecommerce",
    iconSpecies: "bunny",
    accentColor: "#EC6D98",
    payloadJson: JSON.stringify({ prompt: "Equipe para loja virtual" }),
    builtin: true,
    createdAt: "",
  },
];

const rpcMock = vi.fn(async (cmd: string, _args?: unknown) => {
  switch (cmd) {
    case "list_workflows":
      return [];
    case "list_workflow_runs":
      return [runRecord];
    case "list_templates":
      return templates;
    case "generate_workflow_blueprint":
      return generatedBp;
    case "create_workflow":
      return savedWf;
    case "run_workflow_now":
      return runRecord;
    default:
      return [];
  }
});

vi.mock("../api/bridge", () => ({
  nubiRpc: (cmd: string, args?: unknown) => rpcMock(cmd, args),
  subscribeNubiEvents: () => () => {},
  isEvent: () => null,
}));

describe("AutomationsPanel", () => {
  beforeEach(() => {
    rpcMock.mockClear();
  });

  it("generates a workflow from natural language, saves and runs it, and opens templates", async () => {
    const onOpenCreatorWithPrompt = vi.fn();
    render(
      <AutomationsPanel
        locale="pt-BR"
        agents={agents}
        rooms={rooms}
        providers={providers}
        onRefreshCore={async () => {}}
        onOpenCreatorWithPrompt={onOpenCreatorWithPrompt}
        onNotify={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId("workflow-nl-input"), {
      target: { value: "Toda manhã resumir prioridades e avisar equipe" },
    });
    fireEvent.click(screen.getByTestId("btn-generate-workflow"));

    await waitFor(() => {
      expect(screen.getByTestId("workflow-name-input")).toHaveValue("Fluxo: Resumo matinal");
    });

    expect(screen.getByTestId("workflow-step-0")).toBeInTheDocument();
    expect(screen.getByTestId("workflow-step-1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-run-workflow"));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("create_workflow", expect.any(Object));
      expect(rpcMock).toHaveBeenCalledWith("run_workflow_now", { id: "wf-123" });
    });

    fireEvent.click(screen.getByTestId("tab-automations-runs"));
    await waitFor(() => {
      expect(screen.getByTestId("workflow-run-wfr-1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("tab-automations-templates"));
    await waitFor(() => {
      expect(screen.getByTestId("template-card-tpl-team-1")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Usar modelo"));
    expect(onOpenCreatorWithPrompt).toHaveBeenCalledWith("Equipe para loja virtual");
  });
});
