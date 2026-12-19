import { test, expect } from "@playwright/test";

const GATEWAY_URL = process.env.NUBI_E2E_GATEWAY || "http://127.0.0.1:1429";
const GATEWAY_TOKEN = process.env.NUBI_E2E_TOKEN || "nubi_e2e_test_secret_token";

test.describe("Nubi Full-Stack End-to-End Verification (Real Rust Daemon + React UI)", () => {
  test("authenticates via remote gateway, creates custom agent, edits isolated workspace file, and runs workspace terminal", async ({
    page,
  }) => {
    await page.goto(
      `/?gateway=${encodeURIComponent(GATEWAY_URL)}&token=${encodeURIComponent(GATEWAY_TOKEN)}`
    );

    // 1. Verify brand slogan and seeded team load from real Rust SQLite database
    await expect(page.locator("h1.brand-title")).toHaveText("Nubi");
    await expect(page.locator("p.brand-slogan")).toBeVisible();

    // 2. Navigate to Agent Team and create a new custom agent
    await page.getByTestId("nav-agents").click();
    await expect(page.getByTestId("agent-card-Aurora")).toBeVisible();

    await page.getByTestId("btn-new-agent").click();
    await page.getByTestId("input-agent-name").fill("Zephyr");
    await page.getByTestId("input-agent-role").fill("DevOps Cloud Bot");
    await page.getByTestId("btn-save-agent").click();

    await expect(page.getByTestId("agent-card-Zephyr")).toBeVisible();

    // 3. Navigate to AI Providers and verify all 12 official adapters are listed
    await page.getByTestId("nav-integrations").click();
    for (const providerId of [
      "openai-codex",
      "claude-code",
      "gemini",
      "grok",
      "hermes-agent",
      "opencode",
      "zcode",
      "github-copilot",
      "cursor",
      "ollama",
      "lm-studio",
      "openai-compatible",
    ]) {
      await expect(page.getByTestId(`provider-card-${providerId}`)).toBeVisible();
    }

    // 4. Navigate to Isolated Workspace File Manager and create/save a real file on disk
    await page.getByTestId("nav-workspace").click();
    await page.getByTestId("input-new-file").fill("architecture-note.md");
    await page.getByTestId("btn-create-file").click();
    await page
      .getByTestId("workspace-file-editor")
      .fill("# Verified E2E File\nIsolated workspace write works.");
    await page.getByTestId("btn-save-file").click();

    // 5. Navigate to Integrated Terminal and execute a real shell command inside isolated workspace
    await page.getByTestId("nav-terminal").click();
    await page.getByTestId("terminal-command-input").fill("echo NUBI_E2E_TERMINAL_OK");
    await page.getByTestId("terminal-run-btn").click();
    await expect(page.getByTestId("terminal-output")).toContainText("NUBI_E2E_TERMINAL_OK");

    // 6. Verify persistent FTS5 memory creation in Chat Room
    await page.getByTestId("nav-rooms").click();
    await page.getByTestId("input-new-memory").fill("Release target is Apache-2.0 cross-platform");
    await page.getByTestId("btn-add-memory").click();
    await expect(page.getByText("Release target is Apache-2.0 cross-platform")).toBeVisible();
  });
});
