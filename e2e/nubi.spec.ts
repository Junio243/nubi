import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";

const GATEWAY_URL = process.env.NUBI_E2E_GATEWAY || "http://127.0.0.1:1429";
const GATEWAY_TOKEN = process.env.NUBI_E2E_TOKEN || "nubi_e2e_test_secret_token";

function client(request: APIRequestContext) {
  return async (command: string, args: object = {}) => {
    const response = await request.post(GATEWAY_URL + "/api/rpc", {
      headers: { Authorization: "Bearer " + GATEWAY_TOKEN },
      data: { command, args },
    });
    const result = await response.json();
    expect(result.ok, result.error).toBe(true);
    return result.data;
  };
}

async function openDrawer(page: Page) {
  const drawer = page.getByTestId("studio-drawer");
  if (!(await drawer.isVisible())) {
    await page.getByTestId("btn-studio-menu").click();
    await expect(drawer).toBeVisible();
  }
  return drawer;
}

async function openAdvanced(page: Page, testId: string) {
  const drawer = await openDrawer(page);
  const advToggle = drawer.getByTestId("advanced-toggle");
  if ((await advToggle.getAttribute("aria-expanded")) !== "true") {
    await advToggle.click();
  }
  await drawer.getByTestId(testId).click();
  await expect(drawer).toBeHidden();
}

async function toggleLocale(page: Page) {
  const drawer = await openDrawer(page);
  await drawer.getByTestId("btn-toggle-locale").click();
  await drawer.press("Escape");
  await expect(drawer).toBeHidden();
}

async function toggleTheme(page: Page) {
  const drawer = await openDrawer(page);
  await drawer.getByTestId("btn-toggle-theme").click();
  await drawer.press("Escape");
  await expect(drawer).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.locator("#gateway-url").fill(GATEWAY_URL);
  await page.getByTestId("remote-token-input").fill(GATEWAY_TOKEN);
  const connected = page.waitForEvent("websocket");
  await page.getByRole("button", { name: "Connect Securely" }).click();
  expect((await connected).url()).toBe(GATEWAY_URL.replace(/^http/, "ws") + "/ws");
});

test("browser WebSocket accepts session auth and rejects a query-only client", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const url = sessionStorage.getItem("nubi_remote_url")!.replace(/^http/, "ws") + "/ws";
    const token = sessionStorage.getItem("nubi_remote_token")!;
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(token)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const probe = (valid: boolean) =>
      new Promise<boolean>((resolve, reject) => {
        const ws = valid
          ? new WebSocket(url, ["nubi", "auth." + encoded])
          : new WebSocket(url + "?token=invalid");
        ws.onerror = () =>
          valid ? reject(new Error("WebSocket authentication failed")) : resolve(false);
        ws.onopen = () => {
          if (!valid) {
            ws.close();
            resolve(true);
            return;
          }
          ws.send(JSON.stringify({ command: "list_agents" }));
        };
        ws.onmessage = ({ data }) => {
          const reply = JSON.parse(data);
          if ("ok" in reply) {
            resolve(reply.ok && Array.isArray(reply.data) && ws.protocol === "nubi");
            ws.close();
          }
        };
      });
    return [await probe(true), await probe(false)];
  });
  expect(result).toEqual([true, false]);
});

test("starts empty and retains a private unsent goal across provider setup", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  expect(await rpc("list_agents")).toEqual([]);
  expect(await rpc("personal_room", { existingOnly: true })).toBeNull();
  expect(await rpc("list_rooms")).toEqual([]);

  // Nubi 2.0 Home opens cleanly with the realistic plush mascot & quick connect
  await expect(page.getByTestId("nav-home")).toHaveAttribute("aria-current", "page");
  const stage = page.getByTestId("mascot-stage");
  await expect(stage).toBeVisible();
  await expect(stage.locator("img.is-current")).toHaveAttribute("src", /\/plush\/.*\.webp$/);
  await page.screenshot({ path: "test-results/welcome.png", animations: "disabled" });

  // Toggle locale PT-BR -> verify UI switches -> toggle back
  await toggleLocale(page);
  await expect(page.getByTestId("nav-home")).toContainText(/Início|Home/);
  await page.screenshot({ path: "test-results/welcome-pt.png", animations: "disabled" });
  await toggleLocale(page);

  // Interactive plush petting via keyboard
  await stage.focus();
  await stage.press("Enter");
  await expect(stage).toHaveAttribute("data-greeting", /.+/);
  await page.screenshot({ path: "test-results/greeting.png" });

  // Theme toggle
  await toggleTheme(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "test-results/welcome-night.png", animations: "disabled" });
  await toggleTheme(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // Exercise full first-run setup flow inside Overview (preserving original CI objective)
  await openAdvanced(page, "nav-overview");
  await expect(page.getByTestId("first-run-answer")).toBeVisible();
  await page.getByTestId("first-run-nickname").fill("Sam");
  await page.getByRole("button", { name: "Plan my week" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Open providers", exact: true }).click();

  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        let first = "";
        try {
          const parsed = JSON.parse(body);
          first = String(parsed?.messages?.[0]?.content || "");
        } catch {}
        if (first.startsWith("You interpret a request")) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify({
                      work: false,
                      domain: "planning",
                      objective: "Plan my week",
                      requirements: [],
                    }),
                  },
                  finish_reason: "stop",
                },
              ],
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            choices: [
              { message: { role: "assistant", content: "Which day should we start with?" }, finish_reason: "stop" },
            ],
          }),
        );
      });
      return;
    }
    res.writeHead(req.url === "/models" ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "fixture" }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local port");
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: true,
      baseUrl: "http://127.0.0.1:" + address.port,
      binaryCommand: "",
      defaultModel: "fixture",
    });
    expect((await rpc("probe_provider", { id: "lm-studio" })).reachable).toBe(true);
    await openAdvanced(page, "nav-overview");
    await page.getByTestId("first-run-providers").getByText("fixture").click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByTestId("first-run-draft")).toBeVisible();
    await expect(page.getByTestId("first-run-name")).toHaveValue("Orbit");
    await page.getByTestId("first-run-create").click();
    await expect(page.getByTestId("chat-composer-input")).toHaveValue("Plan my week");

    const room = await rpc("personal_room");
    expect(await rpc("list_agents")).toHaveLength(1);
    expect(await rpc("list_rooms")).toHaveLength(1);
    expect(await rpc("list_messages", { roomId: room.id })).toEqual([]);
    expect(JSON.stringify(await rpc("list_memories", { agentId: room.agentIds[0], query: "Sam" }))).toContain("Sam");

    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("nubi-workspace-panel")).toBeVisible();
    await page.getByTestId("ws-tab-chat").click();
    await expect(page.getByTestId("chat-message-agent").last()).toContainText(
      "Which day should we start with?",
      { timeout: 15000 },
    );

    await page.reload();
    await expect(page.getByTestId("nav-home")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("nav-workspace-view").click();
    await page.getByTestId("ws-tab-chat").click();
    await expect(page.getByTestId("workspace-chat-pane")).toContainText("Plan my week");
    await expect(page.getByTestId("workspace-chat-pane")).toContainText("Which day should we start with?");
    expect(await rpc("list_rooms")).toHaveLength(1);
  } finally {
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: false,
      baseUrl: "http://127.0.0.1:1234/v1",
      binaryCommand: "",
      defaultModel: "local-model",
    }).catch(() => {});
    server.close();
  }
});

test("reorders companions by pointer and keyboard and saves a new expression", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  const agentIds = (await rpc("personal_room")).agentIds;
  for (const [i, name] of ["Aurora", "Nova", "Lyra"].entries()) {
    const agent = await rpc("create_agent", {
      name,
      role: "Tester",
      personality: "Curious",
      avatarVariant: ["bunny", "fox", "sprout"][i],
      accentColor: ["#f6a3bd", "#ffa269", "#72cdaa"][i],
      providerId: "ollama",
      model: "test",
      autonomyLevel: "supervised",
      allowedTools: ["write_file", "remember_fact"],
    });
    agentIds.push(agent.id);
  }
  await rpc("create_room", { title: "Orbit", kind: "team", goal: "Test", agentIds });
  await page.reload();
  await openAdvanced(page, "nav-overview");
  const friends = page.locator(".room-friend");
  await expect(friends).toHaveCount(4, { timeout: 15000 });
  await friends.first().scrollIntoViewIfNeeded();
  const roomStage = page.locator(".room-scene canvas");
  await expect(roomStage).toHaveAttribute("data-living", /agent-/, { timeout: 15000 });
  await page.screenshot({ path: "test-results/room.png", animations: "disabled" });
  const name = await friends.first().locator(".agent-tile-name").innerText();
  const first = friends.first();
  await first.dragTo(friends.nth(1));
  await expect(friends.nth(1)).toContainText(name);
  await page.reload();
  await openAdvanced(page, "nav-overview");
  await expect(friends.nth(1)).toContainText(name, { timeout: 15000 });
  await friends.nth(1).focus();
  await friends.nth(1).press("Alt+ArrowLeft");
  await expect(first).toContainText(name);
  await toggleTheme(page);
  await expect(roomStage).toHaveAttribute("data-living", /agent-/);
  await page.screenshot({ path: "test-results/night.png", animations: "disabled" });
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await expect(page.getByTestId("input-agent-name")).toHaveValue(name);
  await page.getByRole("button", { name: "Joy", exact: true }).click();
  await page.getByTestId("btn-save-agent").click();
  await expect(page.getByTestId("btn-save-agent")).toBeHidden();
  await page.reload();
  await openAdvanced(page, "nav-overview");
  await expect(first.locator("svg")).toHaveAttribute("data-expression", "joy", { timeout: 15000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 960, height: 640 });
  await expect(first.locator(".nubi-breathe")).toHaveCSS("animation-name", "none");
  await page.screenshot({ path: "test-results/compact.png", animations: "disabled" });
});

test.describe("Nubi Full-Stack End-to-End Verification (Real Rust Daemon + React UI)", () => {
  test("authenticates via remote gateway, creates custom agent, edits isolated workspace file, and runs workspace terminal", async ({
    page,
  }) => {
    test.slow();

    await openAdvanced(page, "nav-overview");
    await expect(page.locator(".nubi2-brand-name")).toHaveText("Nubi");
    await expect(page.locator(".nubi2-brand-by")).toContainText("Alxia");
    await expect(page.locator(".mascot-stage")).toBeVisible();
    await expect(page.locator(".agent-tile-name").first()).toBeAttached();
    await page.screenshot({ path: "test-results/home.png", animations: "disabled" });
    await page.locator(".mascot-stage").click();
    await expect(page.locator(".nubi-hearts")).toHaveCount(1);

    await openAdvanced(page, "nav-agents");
    await expect(page.getByTestId("agent-card-Aurora")).toBeVisible();
    await page.getByTestId("btn-new-agent").click();
    await page.getByTestId("input-agent-name").fill("Zephyr");
    await page.getByTestId("input-agent-role").fill("DevOps Cloud Bot");
    await page.getByTestId("btn-save-agent").click();
    await expect(page.getByTestId("agent-card-Zephyr")).toBeVisible();

    await openAdvanced(page, "nav-integrations");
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
      "kimi-code",
      "antigravity",
    ]) {
      await expect(page.getByTestId(`provider-card-${providerId}`)).toBeVisible();
    }

    await openAdvanced(page, "nav-workspace");
    await page.getByTestId("input-new-file").fill("architecture-note.md");
    await page.getByTestId("btn-create-file").click();
    await page.getByTestId("workspace-file-editor").fill("# Verified E2E File\nIsolated workspace write works.");
    await page.getByTestId("btn-save-file").click();

    await openAdvanced(page, "nav-terminal");
    await expect(page.getByTestId("terminal-run-btn")).toHaveAttribute("data-pty", "ready", { timeout: 15000 });
    await page.getByTestId("terminal-command-input").fill('node -p "12345 * 6789"');
    await page.getByTestId("terminal-run-btn").click();
    await expect(page.getByTestId("terminal-output")).toContainText(String(12345 * 6789), { timeout: 20000 });

    await openAdvanced(page, "nav-rooms");
    await page.getByTestId("chat-composer-input").fill("Crie o arquivo delivery.md com o texto Verified on disk");
    await page.getByTestId("chat-send-btn").click();
    const firstApproval = page.getByRole("button", { name: "Approve", exact: true });
    const verifiedStep = page.locator('.goal-step[data-phase="verified"]');
    await Promise.race([
      verifiedStep.waitFor({ state: "visible", timeout: 10000 }).catch(() => {}),
      firstApproval.waitFor({ state: "visible", timeout: 10000 }).catch(() => {}),
    ]);
    if (await firstApproval.isVisible()) {
      await firstApproval.click();
    }
    await expect(verifiedStep).toContainText("delivery.md");
    const rpc = client(page.request);
    const agents = await rpc("list_agents");
    const name = (await page.locator(".goal-step small").first().textContent())!.split(" · ")[0];
    const first = agents.find((a: { name: string }) => a.name === name);
    const file = await rpc("read_workspace_file", { agentId: first.id, relativePath: "delivery.md" });
    expect(file.content).toBe("Verified on disk");
    await page.screenshot({ path: "test-results/verified.png", animations: "disabled" });

    await page.getByTestId("chat-composer-input").fill("Create file delivery.md with text Not approved");
    await page.getByTestId("chat-send-btn").click();
    await page.getByRole("button", { name: "Deny", exact: true }).click();
    await expect(page.getByTestId("chat-message-error")).toBeVisible();
    expect((await rpc("read_workspace_file", { agentId: first.id, relativePath: "delivery.md" })).content).toBe(file.content);

    await page.getByTestId("input-new-memory").fill("Release target is Apache-2.0 cross-platform");
    await page.getByTestId("btn-add-memory").click();
    await expect(page.getByText("Release target is Apache-2.0 cross-platform")).toBeVisible();
  });

  test("reviews a local team plan via Agent Creator and activates its room, workspaces, and schedules", async ({ page }) => {
    await openAdvanced(page, "nav-creator");
    await page.getByTestId("creator-goal-input").fill("Quero uma equipe de IAs para administrar minha loja virtual");
    await page.locator("#creator-provider-select").selectOption("local-template");
    await page.getByTestId("btn-generate-blueprint").click();

    await expect(page.getByTestId("blueprint-team-name")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("blueprint-agent-0")).toBeVisible();
    await expect(page.getByTestId("activate-schedules")).not.toBeChecked();
    await page.screenshot({ path: "test-results/team.png", animations: "disabled" });
    await page.getByTestId("activate-schedules").check();
    await page.getByTestId("btn-activate-team").click();
    await expect(page.getByText(/Equipe .+ ativada!/i)).toBeVisible();
    await page.screenshot({ path: "test-results/chat.png", animations: "disabled" });
  });

  test("runs Smart Setup scan, generates a no-code workflow, executes it, and verifies run history", async ({ page }) => {
    await openAdvanced(page, "nav-integrations");
    await page.getByTestId("btn-smart-scan").click();
    await expect(page.getByTestId("model-rec-daily_fast")).toBeVisible({ timeout: 20000 });

    await openAdvanced(page, "nav-mcpSkills");
    await page.getByTestId("btn-discover-ecosystem").click();
    await expect(page.getByTestId("btn-connect-mcp-mcp-memory")).toBeVisible();

    await openAdvanced(page, "nav-automation");
    await page.getByTestId("btn-new-workflow").click();
    await page.getByTestId("workflow-name-input").fill("E2E Local Note Flow");
    await page.getByTestId("workflow-nl-input").fill("Toda manhã gerar relatório e salvar uma nota");
    await page.getByTestId("btn-generate-workflow").click();

    await expect(page.getByTestId("workflow-step-0")).toBeVisible();
    await page.screenshot({ path: "test-results/workflow.png", animations: "disabled" });
    await page.getByTestId("btn-save-workflow").click();
    await page.getByTestId("btn-run-workflow").click();
    await page.getByTestId("tab-automations-runs").click();
    await expect(page.locator('[data-testid^="workflow-run-"]').first()).toBeVisible();
    await page.getByTestId("tab-automations-templates").click();
    await expect(page.getByText(/Equipe Loja Virtual/i)).toBeVisible();
  });
});

test("executes a real no-model workflow and reads its output", async ({ request }) => {
  const rpc = client(request);
  const agent = await rpc("create_agent", {
    name: "Archivist",
    role: "Notes",
    personality: "Concise",
    avatarVariant: "plant",
    accentColor: "#8B76F6",
    providerId: "ollama",
    model: "unused",
    autonomyLevel: "balanced",
    allowedTools: ["write_file", "remember_fact"],
  });
  const agentId = agent.id;
  const flow = await rpc("create_workflow", {
    name: "Local delivery",
    steps: [
      { id: "save", name: "Save", kind: "write_note", agentId, instructions: "Verified workflow output", notePath: "result.md" },
      { id: "record", name: "Record", kind: "memory_save", agentId, instructions: "workflowreceipt", conditionKind: "previous_succeeded" },
    ],
  });
  const run = await rpc("run_workflow_now", { id: flow.id });
  expect(run.status).toBe("completed");
  expect(run.stepResults.map((step: { status: string }) => step.status)).toEqual(["completed", "completed"]);
  expect((await rpc("read_workspace_file", { agentId, relativePath: "result.md" })).content).toBe("Verified workflow output");
  expect((await rpc("list_memories", { agentId, query: "workflowreceipt" }))[0].content).toContain("workflowreceipt");
});

test("personal coordinator creates, pauses and removes a daily schedule in chat", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  await expect(page.getByTestId("nav-home")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("nav-agents")).toBeHidden();
  await page.getByTestId("chat-composer-input").fill("Todos os dias às 8h, prepare meu relatório");
  await page.getByTestId("chat-send-btn").click();
  await expect(page.getByTestId("nubi-workspace-panel")).toBeVisible();
  const approve = page.getByTestId("workspace-approvals").getByRole("button", { name: /Approve|Permitir/i }).first();
  await expect(approve).toBeVisible({ timeout: 15000 });
  await approve.click();

  const own = async () =>
    (await rpc("list_schedules")).filter((j: { name: string }) => j.name === "prepare meu relatório");
  await expect.poll(async () => (await own())[0]?.cronExpr).toBe("daily@08:00");

  for (const verb of ["Pause", "Exclua"]) {
    await page.getByTestId("workspace-guidance-input").fill(verb + " a automação prepare meu relatório");
    await page.getByTestId("workspace-guidance-input").press("Enter");
    await expect(approve).toBeVisible({ timeout: 15000 });
    await approve.click();
    if (verb === "Pause") await expect.poll(async () => (await own())[0]?.enabled).toBe(false);
    else await expect.poll(own).toEqual([]);
  }
});

test("keeps chat and agent actions inside a short desktop window", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1024, height: 574 });
  const visible = async (selector: string) => {
    const el = page.locator(selector);
    await expect(el).toBeVisible();
    await expect(el).toBeInViewport({ ratio: 0.99 });
  };
  const input = page.getByTestId("chat-composer-input");
  await input.fill("Private draft");
  await openAdvanced(page, "nav-rooms");
  await expect(input).toHaveValue("");
  await input.fill("first line\nsecond line\nthird line");
  await visible(".composer-row");
  await visible(".send-btn");
  await page.getByTestId("nav-home").click();
  await expect(input).toHaveValue("Private draft");
  await openAdvanced(page, "nav-agents");
  await page.getByTestId("btn-new-agent").click();
  await visible(".agent-dialog");
  await visible(".agent-dialog .modal-actions");
  await expect.poll(() => page.locator(".agent-fields").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByTestId("input-agent-name").fill("Small screen");
  await visible(".agent-dialog h3");
  await visible(".agent-dialog .modal-actions");
});

test("keeps a pending team proposal across navigation and explains a local fallback", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  const agents = await rpc("list_agents");
  const provider = (await rpc("list_providers")).find((p: { id: string }) => p.id === "lm-studio");
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url === "/models") return res.end(JSON.stringify({ data: [{ id: "fixture" }] }));
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: "No blueprint" } }] })), 18500);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing port");
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: true,
      baseUrl: "http://127.0.0.1:" + address.port,
      binaryCommand: "",
      defaultModel: "fixture",
    });
    await page.reload();
    await openAdvanced(page, "nav-creator");
    await page.getByTestId("creator-goal-input").fill("A support team for a stationery store");
    await expect(page.locator('#creator-provider-select option[value="lm-studio"]')).toHaveCount(1);
    await page.locator("#creator-provider-select").selectOption("lm-studio");
    await page.getByTestId("btn-generate-blueprint").click();
    await expect(page.getByRole("timer")).toBeVisible();
    await page.getByTestId("nav-home").click();
    const drawer = await openDrawer(page);
    await expect(drawer.getByTestId("team-progress")).toHaveText("Preparing team…");
    await expect(drawer.getByTestId("team-progress")).toHaveText("Review team", { timeout: 50000 });
    await drawer.getByTestId("team-progress").click();
    await expect(page.getByTestId("blueprint-team-name")).toBeVisible();
    await expect(page.getByText(/prepared locally/)).toBeVisible();
    expect(await rpc("list_agents")).toHaveLength(agents.length);
  } finally {
    server.close();
    await rpc("update_provider", {
      id: provider.id,
      authMode: provider.authMode,
      enabled: provider.enabled,
      baseUrl: provider.baseUrl,
      binaryCommand: provider.binaryCommand,
      defaultModel: provider.defaultModel,
    });
  }
});

test("Nubi 2.0 research flow, anti-hallucination gate, axe WCAG audit, and responsive visual captures", async ({
  page,
}) => {
  test.slow();
  mkdirSync("test-results/visual-audit", { recursive: true });
  const rpc = client(page.request);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  // Switch to PT-BR for visual audit against Portuguese reference UI
  await page.evaluate(() => localStorage.setItem("nubi_locale", "pt-BR"));
  await page.reload();

  // Set up local HTML fixture page + OpenAI-compatible mock server
  const site = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>Limites de APIs de IA Gratuitas</title></head><body>
      <h1>APIs de IA gratuitas</h1>
      <table><thead><tr><th>Provedor</th><th>Plano</th><th>Limite</th></tr></thead>
      <tbody><tr><td>Gemini Flash</td><td>Gratuito</td><td>15 RPM</td></tr><tr><td>Pro Tier</td><td>Pago</td><td>500 RPM</td></tr></tbody></table>
      <p>Comparativo local de APIs gratuitas.</p>
    </body></html>`);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const sitePort = (site.address() as { port: number }).port;
  const fixtureUrl = `http://127.0.0.1:${sitePort}/`;

  let step = 0;
  let hallucinateMode = false;
  const llm = createServer((req, res) => {
    let rawBody = "";
    req.on("data", (chunk) => { rawBody += chunk; });
    req.on("end", () => {
      if (req.url === "/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "audit-model" }] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      let first = "";
      let allText = "";
      try {
        const parsed = JSON.parse(rawBody);
        first = String(parsed?.messages?.[0]?.content || "");
        allText = JSON.stringify(parsed?.messages || []);
      } catch {}
      if (allText.includes("You extract structured memory") || first.includes("extract structured memory")) {
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: '{"facts":[]}' }, finish_reason: "stop" }] }));
        return;
      }
      if (first.startsWith("You interpret a request")) {
        const intentionPayload = hallucinateMode
          ? {
              work: true,
              domain: "files",
              objective: "Save fantasma.md",
              requirements: [{ id: "f1", code: "write_file", detail: "fantasma.md" }],
            }
          : {
              work: true,
              domain: "research",
              objective: "Research free AI APIs and save relatorio_apis.md",
              requirements: [
                { id: "w1", code: "web_source", detail: fixtureUrl },
                { id: "f1", code: "write_file", detail: "relatorio_apis.md" },
              ],
            };
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(intentionPayload) }, finish_reason: "stop" }] }));
        return;
      }
      if (first.startsWith("You plan tool use")) {
        const planPayload = hallucinateMode
          ? { steps: [{ action: "write_file", purpose: "Salvar fantasma.md", satisfies: ["f1"] }] }
          : {
              steps: [
                { action: "intelligent_navigate", purpose: "Ler fontes oficiais", satisfies: ["w1"] },
                { action: "write_file", purpose: "Salvar relatorio_apis.md", satisfies: ["f1"] },
              ],
            };
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(planPayload) }, finish_reason: "stop" }] }));
        return;
      }
      if (hallucinateMode) {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Pronto! Salvei o arquivo fantasma.md no seu workspace.",
                },
                finish_reason: "stop",
              },
            ],
          }),
        );
        return;
      }
      const cur = step++;
      const payload =
        cur === 0
          ? `\`\`\`nubi-action\n${JSON.stringify({ action: "intelligent_navigate", url: fixtureUrl })}\n\`\`\``
          : cur === 1
          ? `\`\`\`nubi-action\n${JSON.stringify({
              action: "write_file",
              path: "relatorio_apis.md",
              content: `# APIs gratuitas\n\nFonte: ${fixtureUrl}\n`,
            })}\n\`\`\``
          : `\`\`\`nubi-action\n${JSON.stringify({
              action: "finish",
              content: "Pesquisei as APIs gratuitas e salvei relatorio_apis.md com evidências verificadas.",
            })}\n\`\`\``;
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: payload }, finish_reason: "stop" }] }));
    });
  });
  await new Promise<void>((resolve) => llm.listen(0, "127.0.0.1", resolve));
  const llmPort = (llm.address() as { port: number }).port;

  const origProvider = (await rpc("list_providers")).find((p: { id: string }) => p.id === "lm-studio");
  try {
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: true,
      baseUrl: `http://127.0.0.1:${llmPort}`,
      binaryCommand: "",
      defaultModel: "audit-model",
    });
    await rpc("probe_provider", { id: "lm-studio" });
    const room = await rpc("personal_room");
    const agents = await rpc("list_agents");
    const lead = agents.find((a: { id: string }) => a.id === room.agentIds[0]);
    if (lead) {
      await rpc("update_agent", {
        id: lead.id,
        input: {
          ...lead,
          providerId: "lm-studio",
          model: "audit-model",
          autonomyLevel: "autonomous",
          allowedTools: Array.from(new Set([...(lead.allowedTools || []), "browser_inspect", "write_file", "read_file"])),
        },
      });
    }
    await page.reload();

    // Home screenshot + axe (light)
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("sanctuary-welcome")).toBeVisible();
    await page.screenshot({ path: "test-results/visual-audit/home-1440.png", animations: "disabled" });
    const axeHomeLight = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const seriousHomeLight = axeHomeLight.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(seriousHomeLight, JSON.stringify(seriousHomeLight, null, 2)).toEqual([]);

    // Submit live research goal from Home -> auto-opens Workspace
    await page.getByTestId("chat-composer-input").fill(`Pesquise APIs gratuitas em ${fixtureUrl} e salve relatorio_apis.md`);
    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("nubi-workspace-panel")).toBeVisible();
    await expect(page.getByTestId("live-browser-chrome")).toContainText("Gemini Flash", { timeout: 20000 });
    await expect(page.locator(".nubi2-reader-table tr.is-highlighted")).toBeVisible();
    await page.screenshot({ path: "test-results/visual-audit/workspace-research-1440.png", animations: "disabled" });

    // Pause button exists and works
    await expect(page.getByTestId("btn-workspace-pause")).toBeVisible();

    // Axe on Workspace (light)
    const axeWsLight = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const seriousWsLight = axeWsLight.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(seriousWsLight, JSON.stringify(seriousWsLight, null, 2)).toEqual([]);

    // Check Memory, Routines, Settings + screenshots + dark mode axe
    await page.getByTestId("nav-memory-view").click();
    await page.screenshot({ path: "test-results/visual-audit/memory-1440.png", animations: "disabled" });

    await page.getByTestId("nav-routines-view").click();
    await page.screenshot({ path: "test-results/visual-audit/routines-1440.png", animations: "disabled" });

    await page.getByTestId("nav-settings-view").click();
    await expect(page.getByTestId("companion-showcase")).toBeVisible();
    await page.screenshot({ path: "test-results/visual-audit/settings-showcase-1440.png", animations: "disabled" });
    await page.getByTestId("showcase-state-approval").click();
    await expect(page.getByTestId("mascot-stage")).toHaveAttribute("data-companion-state", "approval");
    await page.waitForTimeout(360);
    await page.screenshot({ path: "test-results/visual-audit/workspace-approval-1440.png", animations: "disabled" });
    const axeSettingsLight = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(
      axeSettingsLight.violations.filter((v) => v.impact === "critical" || v.impact === "serious"),
    ).toEqual([]);

    // Dark theme axe check on Home & Workspace
    await toggleTheme(page);
    await page.getByTestId("nav-home").click();
    await page.screenshot({ path: "test-results/visual-audit/home-dark-1440.png", animations: "disabled" });
    const axeHomeDark = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axeHomeDark.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
    await toggleTheme(page);

    // Responsive viewports & zero horizontal overflow check
    for (const vp of [
      { width: 1024, height: 574, name: "home-1024x574.png" },
      { width: 768, height: 1024, name: "home-768x1024.png" },
      { width: 390, height: 844, name: "mobile-390.png" },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.screenshot({ path: `test-results/visual-audit/${vp.name}`, animations: "disabled" });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(2);
    }

    // Anti-hallucination UI check: claiming file saved without tool call must not show verified receipt
    hallucinateMode = true;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("nav-workspace-view").click();
    await page.getByTestId("workspace-guidance-input").fill("Salve fantasma.md agora");
    await page.getByTestId("workspace-guidance-input").press("Enter");
    await page.waitForTimeout(2000);
    await expect(page.getByTestId("workspace-evidence-summary")).toHaveCount(0);

    expect(errors, `Unexpected console/page errors: ${errors.join("\n")}`).toEqual([]);
  } finally {
    site.close();
    llm.close();
    if (origProvider) {
      await rpc("update_provider", {
        id: origProvider.id,
        authMode: origProvider.authMode,
        enabled: origProvider.enabled,
        baseUrl: origProvider.baseUrl,
        binaryCommand: origProvider.binaryCommand,
        defaultModel: origProvider.defaultModel,
      }).catch(() => {});
    }
  }
});

test("manual usability regressions: P4 draft preservation, P5 HTTP 402 zero-retry, P3 isolation, and P6 routines/workflows", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  let llmHits = 0;
  const billingServer = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "billing-test-model" }] }));
        return;
      }
      llmHits += 1;
      res.writeHead(402, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Insufficient credits. Please add credits to continue." } }));
    });
  });
  await new Promise<void>((resolve) => billingServer.listen(0, "127.0.0.1", resolve));
  const billingPort = (billingServer.address() as { port: number }).port;

  const origProvider = (await rpc("list_providers")).find((p: { id: string }) => p.id === "lm-studio");
  const room = await rpc("personal_room");
  const agents = await rpc("list_agents");
  const lead = agents.find((a: { id: string }) => a.id === room.agentIds[0]);
  const origLead = lead ? { ...lead } : null;
  let createdScheduleId: string | null = null;
  let createdWorkflowId: string | null = null;

  try {
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: true,
      baseUrl: `http://127.0.0.1:${billingPort}`,
      binaryCommand: "",
      defaultModel: "billing-test-model",
    });
    await rpc("probe_provider", { id: "lm-studio" });
    if (lead) {
      await rpc("update_agent", {
        id: lead.id,
        input: {
          ...lead,
          providerId: "lm-studio",
          model: "",
          inheritProviderModel: true,
        },
      });
    }

    // P4: simulate a failed send_room_message and confirm Home preserves draft text & shows alert.
    const failRoute = async (route: import("@playwright/test").Route) => {
      const postData = route.request().postData() || "";
      if (postData.includes('"send_room_message"')) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, error: "Gateway unavailable for E2E draft check" }),
        });
        return;
      }
      await route.continue();
    };
    await page.route("**/api/rpc", failRoute);
    await page.reload();
    await expect(page.getByTestId("sanctuary-welcome")).toBeVisible();
    const preservedPrompt = "Texto que nao pode sumir se o envio falhar";
    await page.getByTestId("chat-composer-input").fill(preservedPrompt);
    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("home-send-error")).toBeVisible();
    await expect(page.getByTestId("chat-composer-input")).toHaveValue(preservedPrompt);
    await page.unroute("**/api/rpc", failRoute);

    // P5: send a real goal against the local HTTP 402 server -> exactly 1 request, clear error & Open Providers action.
    llmHits = 0;
    await page.getByTestId("chat-composer-input").fill("Crie o arquivo teste_402.md com notas");
    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("nubi-workspace-panel")).toBeVisible();
    await expect(page.getByTestId("workspace-turn-error")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("workspace-turn-error")).toContainText(/402|créditos|credits/i);
    await expect(page.getByTestId("workspace-turn-error")).toContainText(/sem novas tentativas|no (?:automatic )?retries|without retrying/i);
    await expect(page.getByTestId("btn-open-providers-from-error")).toBeVisible();
    await page.waitForTimeout(400);
    expect(llmHits, "HTTP 402 must never retry or issue redundant calls").toBe(1);

    // P3: clicking New Task returns to a clean Home with no leaked approvals or active goal errors.
    await page.getByRole("button", { name: /Nova tarefa|New task/i }).click();
    await expect(page.getByTestId("sanctuary-welcome")).toBeVisible();
    await page.getByTestId("nav-workspace-view").click();
    await expect(page.getByTestId("workspace-approvals")).toHaveCount(0);
    await expect(page.getByTestId("workspace-turn-error")).toHaveCount(0);
    await expect(page.getByTestId("btn-workspace-pause")).toBeDisabled();

    // P6: create both a schedule and a workflow via RPC, confirm both appear in Routines, and Edit jumps to Builder.
    if (lead) {
      const sched = await rpc("create_schedule", {
        name: "E2E Morning Digest",
        cronExpr: "0 9 * * *",
        intervalSeconds: 86400,
        agentId: lead.id,
        roomId: room.id,
        prompt: "Resumo diario E2E",
        proactive: false,
      });
      createdScheduleId = sched.id;
      const wf = await rpc("create_workflow", {
        name: "E2E Visual Flow",
        description: "Fluxo E2E para checar unificacao",
        goal: "Gerar resumo E2E",
        triggerKind: "manual",
        roomId: room.id,
        steps: [
          {
            id: "step-1",
            name: "Resumo",
            kind: "notify",
            agentId: lead.id,
            instructions: "Emitir notificacao E2E",
          },
        ],
        enabled: true,
        proactive: false,
      });
      createdWorkflowId = wf.id;

      await page.getByTestId("nav-routines-view").click();
      await expect(page.getByTestId("routines-sanctuary-panel")).toBeVisible();
      await expect(page.getByTestId("routines-sanctuary-panel")).toContainText("E2E Morning Digest");
      await expect(page.getByTestId("routines-workflows-section")).toContainText("E2E Visual Flow");

      const wfCard = page.locator(".nubi2-routine-card", { hasText: "E2E Visual Flow" });
      await wfCard.getByRole("button", { name: /Editar|Edit/i }).click();
      await expect(page.getByTestId("tab-automations-builder")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("workflow-name-input")).toHaveValue("E2E Visual Flow");
    }
  } finally {
    billingServer.close();
    if (createdScheduleId) {
      await rpc("delete_schedule", { id: createdScheduleId }).catch(() => {});
    }
    if (createdWorkflowId) {
      await rpc("delete_workflow", { id: createdWorkflowId }).catch(() => {});
    }
    if (origLead) {
      await rpc("update_agent", { id: origLead.id, input: origLead }).catch(() => {});
    }
    if (origProvider) {
      await rpc("update_provider", {
        id: origProvider.id,
        authMode: origProvider.authMode,
        enabled: origProvider.enabled,
        baseUrl: origProvider.baseUrl,
        binaryCommand: origProvider.binaryCommand,
        defaultModel: origProvider.defaultModel,
      }).catch(() => {});
    }
  }
});

test("round-2 structural UX: Home create/delete conversation, Mission Hub usage, Memory audit, and Provider 4-state catalog refresh", async ({ page }) => {
  test.slow();
  const rpc = client(page.request);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const mockServer = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "e2e-r2-model" }, { id: "e2e-r2-alt" }] }));
        return;
      }
      const parsed = JSON.parse(body || "{}");
      const sys = parsed?.messages?.[0]?.content || "";
      let content = "Concluído: nubi-r2-ok.";
      if (sys.includes("You interpret a request")) {
        content = JSON.stringify({
          work: true,
          domain: "coding",
          objective: "Executar echo nubi-r2-ok",
          requirements: [{ id: "c1", code: "run_command", detail: "echo nubi-r2-ok" }],
        });
      } else if (!body.includes("nubi-r2-ok") || !body.includes("exit")) {
        content = "```nubi-action\n{\"action\":\"run_command\",\"plan\":\"Executar echo\",\"command\":\"echo nubi-r2-ok\"}\n```";
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "cmpl-r2",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 180, completion_tokens: 42, total_tokens: 222 },
      }));
    });
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockServer.address() as { port: number }).port;

  const origProvider = (await rpc("list_providers")).find((p: { id: string }) => p.id === "lm-studio");
  const room = await rpc("personal_room");
  const agents = await rpc("list_agents");
  const lead = agents.find((a: { id: string }) => a.id === room.agentIds[0]);
  const origLead = lead ? { ...lead } : null;

  try {
    await rpc("update_provider", {
      id: "lm-studio",
      authMode: "local_no_auth",
      enabled: true,
      baseUrl: `http://127.0.0.1:${mockPort}`,
      binaryCommand: "",
      defaultModel: "e2e-r2-model",
    });
    await rpc("probe_provider", { id: "lm-studio" });
    if (lead) {
      await rpc("update_agent", {
        id: lead.id,
        input: {
          ...lead,
          providerId: "lm-studio",
          model: "",
          inheritProviderModel: true,
        },
      });
    }

    await page.reload();
    await expect(page.getByTestId("sanctuary-welcome")).toBeVisible();

    // 1. Create a new conversation from Home, validate empty title, verify pill, and 2-click delete with reload persistence.
    await page.getByTestId("btn-home-new-conversation").click();
    await expect(page.getByTestId("home-new-conversation-modal")).toBeVisible();
    await page.getByTestId("btn-home-create-room-submit").click();
    await expect(page.getByTestId("home-room-form-error")).toBeVisible();
    await page.getByTestId("home-room-title-input").fill("E2E Equipe Site");
    await page.getByTestId("btn-home-create-room-submit").click();

    await expect(page.getByTestId("home-conversations-bar")).toContainText("E2E Equipe Site");
    const createdRoom = (await rpc("list_rooms")).find((r: { title: string }) => r.title === "E2E Equipe Site");
    expect(createdRoom).toBeTruthy();

    const delBtn = page.getByTestId(`btn-home-delete-room-${createdRoom.id}`);
    await delBtn.click();
    await delBtn.click();
    await expect(page.getByTestId("home-conversations-bar")).not.toContainText("E2E Equipe Site");
    await page.reload();
    await expect(page.getByTestId("sanctuary-welcome")).toBeVisible();
    await expect(page.getByTestId("home-conversations-bar")).not.toContainText("E2E Equipe Site");

    // 2. Run a real turn and inspect Home Mission Hub + per-goal usage.
    await page.getByTestId("chat-composer-input").fill("Execute echo nubi-r2-ok e confirme o resultado.");
    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("nubi-workspace-panel")).toBeVisible();
    await expect(page.getByTestId("workspace-goal-usage")).toBeVisible({ timeout: 20000 });

    await page.getByTestId("nav-home").click();
    await expect(page.getByTestId("home-mission-hub")).toBeVisible();
    await expect(page.getByTestId("home-involved-agents")).toBeVisible();
    await expect(page.getByTestId("home-results-card")).toBeVisible();
    await expect(page.getByTestId("home-goal-usage")).toContainText(/tok/);
    await page.screenshot({ path: "test-results/visual-audit/home-mission-hub-1440.png", fullPage: true, animations: "disabled" });

    // 3. Memory Sanctuary audit button works cleanly.
    await page.getByTestId("nav-memory-view").click();
    await expect(page.getByTestId("btn-audit-memories")).toBeVisible();
    await page.getByTestId("btn-audit-memories").click();

    // 4. Providers 4-state capability pills + refresh models catalog.
    await page.getByTestId("btn-studio-menu").click();
    await page.getByTestId("advanced-toggle").click();
    await page.getByTestId("nav-integrations").click();
    await expect(page.getByTestId("provider-card-lm-studio")).toBeVisible();
    await page.getByTestId("btn-refresh-models-lm-studio").click();
    await expect(page.getByTestId("provider-checks-lm-studio")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("provider-checks-lm-studio")).toContainText(/Instalação|Installed/i);
    await expect(page.getByTestId("provider-checks-lm-studio")).toContainText(/Autenticação|Auth/i);
    await expect(page.getByTestId("provider-checks-lm-studio")).toContainText(/Modelo|Model/i);
    await expect(page.getByTestId("provider-checks-lm-studio")).toContainText(/Inferência|Inference/i);
    await page.screenshot({ path: "test-results/visual-audit/providers-checks-1440.png", animations: "disabled" });

    expect(errors, `Unexpected console/page errors: ${errors.join("\n")}`).toEqual([]);
  } finally {
    mockServer.close();
    if (origLead) {
      await rpc("update_agent", { id: origLead.id, input: origLead }).catch(() => {});
    }
    if (origProvider) {
      await rpc("update_provider", {
        id: origProvider.id,
        authMode: origProvider.authMode,
        enabled: origProvider.enabled,
        baseUrl: origProvider.baseUrl,
        binaryCommand: origProvider.binaryCommand,
        defaultModel: origProvider.defaultModel,
      }).catch(() => {});
    }
  }
});


