import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NubiMascot } from "../components/NubiMascot";
import { t } from "../i18n/translations";
import App from "../App";

// Mock RPC bridge in unit test to validate UI wiring, theme toggling, and bilingual PT-BR/EN switching
vi.mock("../api/bridge", () => {
  const starterAgents = [
    {
      id: "agent-nubi-lead",
      name: "Nubi",
      role: "Team Coordinator & Architect",
      personality: "Warm technical lead.",
      avatarVariant: "nubi-core",
      accentColor: "#8B76F6",
      mood: "happy",
      providerId: "ollama",
      model: "llama3.2",
      workspacePath: "/workspaces/agent-nubi-lead",
      autonomyLevel: "balanced",
      allowedTools: ["delegate_task", "remember_fact"],
      status: "idle",
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T00:00:00Z",
    },
  ];
  const starterProviders = [
    {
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
    },
  ];
  const starterRooms = [
    {
      id: "room-hq",
      title: "Cloud HQ — Full Team",
      kind: "team",
      goal: "Build software together",
      agentIds: ["agent-nubi-lead"],
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T00:00:00Z",
    },
  ];

  return {
    isTauriDesktop: () => true,
    getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
    saveRemoteCredentials: vi.fn(),
    subscribeNubiEvents: () => () => {},
    dockNativeBrowser: vi.fn(async () => true),
    closeNativeBrowser: vi.fn(async () => {}),
    nubiRpc: vi.fn(async (command: string) => {
      switch (command) {
        case "list_agents":
          return starterAgents;
        case "list_providers":
          return starterProviders;
        case "list_rooms":
          return starterRooms;
        case "personal_room":
          return { ...starterRooms[0], id:"personal", title:"Nubi", kind:"direct", goal:"" };
        case "get_token_usage":
          return {
            totalPromptTokens: 120,
            totalCompletionTokens: 80,
            totalTokens: 200,
            estimatedCostUsd: 0.0005,
            byProvider: [],
            byAgent: [],
          };
        case "list_permission_requests":
          return [];
        case "list_notifications":
          return [];
        case "get_system_snapshot":
          return {
            cpuUsagePercent: 1.5,
            processMemoryMb: 38.4,
            totalSystemMemoryMb: 16384,
            osName: "Windows",
            arch: "x86_64",
          };
        default:
          return [];
      }
    }),
  };
});

describe("Nubi Visual Identity & Core UI", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the Nubi robotic cloud mascot with accessible label and SVG shapes", () => {
    render(<NubiMascot size={64} mood="happy" label="Nubi Mascot Test" />);
    const img = screen.getByRole("img", { name: "Nubi Mascot Test" });
    expect(img).toBeInTheDocument();
    expect(img.tagName.toLowerCase()).toBe("svg");
  });

  it("provides complete pt-BR and en translations including official slogan", () => {
    expect(t("en").slogan).toBe("Your little team of AI agents");
    expect(t("pt-BR").slogan).toBe("Sua pequena equipe de agentes de IA");
  });

  it("switches between Light/Dark themes and PT-BR/EN locales cleanly", async () => {
    localStorage.setItem("nubi_locale", "en");
    render(<App />);

    await waitFor(() => {
      expect(
        screen.getAllByText(/Your little team of AI agents/i).length
      ).toBeGreaterThan(0);
    });

    // Open StudioDrawer to access utility controls kept out of the clean main rail
    fireEvent.click(screen.getByTestId("btn-studio-menu"));

    // Toggle theme from Light -> Dark
    const themeBtn = screen.getByTestId("btn-toggle-theme");
    fireEvent.click(themeBtn);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    // Toggle locale from EN -> pt-BR
    const localeBtn = screen.getByTestId("btn-toggle-locale");
    fireEvent.click(localeBtn);
    await waitFor(() => {
      expect(
        screen.getAllByText(/Sua pequena equipe de agentes de IA/i).length
      ).toBeGreaterThan(0);
    });
  });
});
