import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SmartSetupBanner } from "../components/SmartSetupBanner";
import type {
  EcosystemDiscoveryReport,
  EnvironmentScanReport,
  SystemDiagnosticReport,
} from "../types/nubi";

const mockEnv: EnvironmentScanReport = {
  os: "windows",
  arch: "x86_64",
  readyProviderCount: 1,
  scannedAt: "",
  clis: [
    { id: "gemini", label: "Gemini CLI", binary: "gemini", installed: true, resolvedPath: "/bin/gemini", category: "ai_cli" },
  ],
  localRuntimes: [
    { providerId: "ollama", name: "Ollama (Local)", baseUrl: "http://127.0.0.1:11434", running: false, models: [] },
  ],
  recommendations: [
    {
      purpose: "daily_fast",
      title: "Dia a Dia & Rapidez",
      providerId: "gemini",
      providerName: "Google Gemini",
      recommendedModel: "gemini-2.5-flash",
      costTier: "low_cost_api",
      availability: "ready_now",
      reason: "Rápido e econômico.",
    },
  ],
};

const mockDiag: SystemDiagnosticReport = {
  healthy: false,
  summary: "1 ajuste recomendado.",
  checkedAt: "",
  issues: [
    {
      id: "diag-stranded-agents",
      severity: "warning",
      category: "agent",
      title: "Agentes em provedor offline",
      explanation: "Mova para Gemini.",
      suggestedFix: "Clique em Corrigir agora.",
      fixAction: "switch_agents_to_ready_provider",
      fixTarget: "gemini",
    },
  ],
};

const mockEco: EcosystemDiscoveryReport = {
  mcpRecipes: [
    {
      id: "mcp-memory",
      name: "MCP Memory Graph",
      description: "Memória persistente",
      category: "memory",
      transport: "stdio",
      commandOrUrl: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory"],
      requiredRuntime: "npx",
      runtimeAvailable: true,
      alreadyAdded: false,
    },
  ],
  skillPacks: [
    {
      slug: "ecommerce-care",
      name: "Atendimento Loja",
      description: "Respostas acolhedoras",
      instructions: "Responda com empatia.",
      tags: ["loja"],
      alreadyInstalled: false,
    },
  ],
  dependencyPlaybooks: [
    {
      id: "codex-cli",
      title: "OpenAI Codex CLI",
      binary: "codex",
      installed: false,
      summary: "CLI oficial Codex",
      manualCommand: "npm install -g @openai/codex",
      docsUrl: "https://github.com/openai/codex",
      canAutoInstall: true,
      autoInstallPackage: "@openai/codex",
    },
  ],
};

const rpcMock = vi.fn(async (cmd: string, _args?: unknown) => {
  switch (cmd) {
    case "scan_environment":
      return mockEnv;
    case "diagnose_system":
      return mockDiag;
    case "discover_ecosystem":
      return mockEco;
    case "apply_diagnostic_fix":
      return { ok: true, updatedAgents: 2 };
    case "install_cli_dependency":
      return { exitCode: 0, stdout: "ok", stderr: "" };
    default:
      return [];
  }
});

vi.mock("../api/bridge", () => ({
  nubiRpc: (cmd: string, args?: unknown) => rpcMock(cmd, args),
}));

describe("SmartSetupBanner", () => {
  beforeEach(() => {
    rpcMock.mockClear();
  });

  it("detects CLIs, recommends models, runs 1-click diagnostic fix, and gates CLI install behind confirmation", async () => {
    render(
      <SmartSetupBanner
        mode="providers"
        locale="pt-BR"
        onRefresh={async () => {}}
        onNotify={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("btn-smart-scan"));

    await waitFor(() => {
      expect(screen.getByTestId("detected-cli-gemini")).toBeInTheDocument();
      expect(screen.getByTestId("model-rec-daily_fast")).toBeInTheDocument();
      expect(screen.getByTestId("diag-issue-diag-stranded-agents")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-fix-diag-stranded-agents"));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("apply_diagnostic_fix", {
        fixAction: "switch_agents_to_ready_provider",
        fixTarget: "gemini",
      });
    });

    // Open dependency assistant and verify explicit confirmation modal
    fireEvent.click(screen.getByText("Assistente de instalação de dependências"));
    fireEvent.click(screen.getByTestId("btn-dep-install-codex-cli"));
    expect(screen.getByTestId("modal-confirm-dep-install")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-confirm-dep-install-yes"));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("install_cli_dependency", {
        packageId: "@openai/codex",
        confirmed: true,
      });
    });
  });

  it("discovers MCP recipes and connects them in one click", async () => {
    render(
      <SmartSetupBanner
        mode="ecosystem"
        locale="pt-BR"
        onRefresh={async () => {}}
        onNotify={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("btn-discover-ecosystem"));
    await waitFor(() => {
      expect(screen.getByTestId("btn-connect-mcp-mcp-memory")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-connect-mcp-mcp-memory"));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith(
        "add_mcp_server",
        expect.objectContaining({
          name: "MCP Memory Graph",
          transport: "stdio",
        })
      );
    });
  });
});
