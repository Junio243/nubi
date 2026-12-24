import { test, expect, type APIRequestContext } from "@playwright/test";

const GATEWAY_URL = process.env.NUBI_E2E_GATEWAY || "http://127.0.0.1:1429";
const GATEWAY_TOKEN = process.env.NUBI_E2E_TOKEN || "nubi_e2e_test_secret_token";

function client(request: APIRequestContext) {
  return async (command: string, args: object = {}) => {
    const response = await request.post(GATEWAY_URL + "/api/rpc", {
      headers: {Authorization: "Bearer " + GATEWAY_TOKEN}, data: {command,args}
    });
    const result = await response.json();
    expect(result.ok, result.error).toBe(true);
    return result.data;
  };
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
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const probe = (valid: boolean) => new Promise<boolean>((resolve, reject) => {
      const ws = valid ? new WebSocket(url, ["nubi", "auth." + encoded])
        : new WebSocket(url + "?token=invalid");
      ws.onerror = () => valid ? reject(new Error("WebSocket authentication failed")) : resolve(false);
      ws.onopen = () => {
        if (!valid) { ws.close(); resolve(true); return; }
        ws.send(JSON.stringify({command: "list_agents"}));
      };
      ws.onmessage = ({data}) => {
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

test("starts empty and accepts a goal before any team is activated", async ({page}) => {
  await expect(page.getByTestId("first-goal")).toBeVisible();
  await page.getByRole("button", {name:"Plan my week"}).click();
  await page.getByTestId("btn-launcher-create").click();
  await expect(page.getByTestId("creator-goal-input")).toHaveValue("Plan my week");
});

test("reorders companions by pointer and keyboard and saves a new expression", async ({page}) => {
  const rpc = client(page.request);
  const agentIds = [];
  for (const [i,name] of ["Aurora","Nova","Lyra","Orbit"].entries()) {
    const agent = await rpc("create_agent",{name, role:"Tester",personality:"Curious",
      avatarVariant:["cloud","fox","plant","star"][i],accentColor:"#8B76F6",
      providerId:"ollama",model:"test",autonomyLevel:"supervised",allowedTools:["write_file","remember_fact"]});
    agentIds.push(agent.id);
  }
  await rpc("create_room",{title:"Orbit",kind:"team",goal:"Test",agentIds});
  await page.reload();
  const friends = page.locator(".room-friend");
  await expect(friends).toHaveCount(4);
  await expect(friends.locator('canvas[data-ready="true"]')).toHaveCount(4, {timeout:15000});
  await page.evaluate(async () => {
    const room = new Image();
    room.src = "/cloud-room.jpg";
    await room.decode();
  });
  await page.screenshot({path:"test-results/room.png",animations:"disabled"});
  const name = await friends.first().locator(".agent-tile-name").innerText();
  const first = friends.first();
  await first.dragTo(friends.nth(1));
  await expect(friends.nth(1)).toContainText(name);
  await page.reload();
  await expect(friends.nth(1)).toContainText(name);
  await friends.nth(1).press("Alt+ArrowLeft");
  await expect(first).toContainText(name);
  await page.getByTestId("btn-toggle-theme").click();
  await expect(friends.locator('canvas[data-ready="true"]')).toHaveCount(4);
  await page.evaluate(async () => {
    const room = new Image();
    room.src = "/cloud-room.jpg";
    await room.decode();
  });
  await page.screenshot({path:"test-results/night.png",animations:"disabled"});
  await page.getByRole("button",{name:"Customize",exact:true}).click();
  await expect(page.getByTestId("input-agent-name")).toHaveValue(name);
  await page.getByRole("button",{name:"Joy",exact:true}).click();
  await page.getByTestId("btn-save-agent").click();
  await expect(page.getByTestId("btn-save-agent")).toBeHidden();
  await page.getByTestId("nav-overview").click();
  await page.reload();
  await expect(first.locator("svg")).toHaveAttribute("data-expression","joy");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({width:960, height:640});
  await expect(first.locator(".nubi-breathe")).toHaveCSS("animation-name", "none");
  await page.screenshot({path:"test-results/compact.png",animations:"disabled"});
});

test.describe("Nubi Full-Stack End-to-End Verification (Real Rust Daemon + React UI)", () => {
  test("authenticates via remote gateway, creates custom agent, edits isolated workspace file, and runs workspace terminal", async ({
    page,
  }) => {


    // 1. Verify brand slogan and test team load from real Rust SQLite database
    await expect(page.locator("h1.brand-title")).toHaveText("Nubi");
    await expect(page.locator("p.brand-slogan")).toBeVisible();
    await expect(page.locator(".mascot-stage")).toBeVisible();
    await expect(page.locator(".agent-tile-name").first()).toBeAttached();
    await page.screenshot({ path: "test-results/home.png", animations: "disabled" });
    await page.locator(".mascot-stage").click();
    await expect(page.locator(".nubi-hearts")).toHaveCount(1);

    // 2. Navigate to Agent Team and create a new custom agent
    await page.getByTestId("nav-agents").click();
    await expect(page.getByTestId("agent-card-Aurora")).toBeVisible();

    await page.getByTestId("btn-new-agent").click();
    await page.getByTestId("input-agent-name").fill("Zephyr");
    await page.getByTestId("input-agent-role").fill("DevOps Cloud Bot");
    await page.getByTestId("btn-save-agent").click();

    await expect(page.getByTestId("agent-card-Zephyr")).toBeVisible();

    // 3. Navigate to AI Providers and verify official adapters are listed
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
      "kimi-code",
      "antigravity",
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
    await page.getByTestId("chat-composer-input").fill("Crie o arquivo delivery.md com o texto Verified on disk");
    await page.getByTestId("chat-send-btn").click();
    await page.getByRole("button",{name:"Approve",exact:true}).click();
    await expect(page.locator('.goal-step[data-phase="verified"]')).toContainText("delivery.md");
    const rpc = client(page.request);
    const agents = await rpc("list_agents");
    const name = (await page.locator(".goal-step small").first().textContent())!.split(" · ")[0];
    const first = agents.find((a:{name:string})=>a.name===name);
    const file = await rpc("read_workspace_file",{agentId:first.id,relativePath:"delivery.md"});
    expect(file.content).toBe("Verified on disk");
    await page.screenshot({path:"test-results/verified.png",animations:"disabled"});
    await page.getByTestId("chat-composer-input").fill("Create file delivery.md with text Not approved");
    await page.getByTestId("chat-send-btn").click();
    await page.getByRole("button",{name:"Deny",exact:true}).click();
    await expect(page.getByTestId("chat-message-error")).toBeVisible();
    expect((await rpc("read_workspace_file",{agentId:first.id,relativePath:"delivery.md"})).content).toBe(file.content);
    await page.getByTestId("input-new-memory").fill("Release target is Apache-2.0 cross-platform");
    await page.getByTestId("btn-add-memory").click();
    await expect(page.getByText("Release target is Apache-2.0 cross-platform")).toBeVisible();
  });

  test("creates an AI team via Agent Creator and activates its room, workspaces, and schedules", async ({
    page,
  }) => {


    await page.getByTestId("nav-creator").click();
    await page
      .getByTestId("creator-goal-input")
      .fill("Quero uma equipe de IAs para administrar minha loja virtual");
    await page.getByTestId("btn-generate-blueprint").click();

    await expect(page.getByTestId("blueprint-team-name")).toBeVisible();
    await expect(page.getByTestId("blueprint-agent-0")).toBeVisible();
    await expect(page.getByTestId("activate-schedules")).not.toBeChecked();
    await page.screenshot({ path: "test-results/team.png", animations: "disabled" });
    await page.getByTestId("activate-schedules").check();
    await page.getByTestId("btn-activate-team").click();

    // Activation opens the newly created team room with its welcome message
    await expect(page.getByText(/Equipe .+ ativada!/i)).toBeVisible();
    await page.screenshot({ path: "test-results/chat.png", animations: "disabled" });
  });

  test("runs Smart Setup scan, generates a no-code workflow, executes it, and verifies run history", async ({
    page,
  }) => {


    // 1. Smart Setup scan & diagnostics
    await page.getByTestId("nav-integrations").click();
    await page.getByTestId("btn-smart-scan").click();
    await expect(page.getByTestId("model-rec-daily_fast")).toBeVisible();

    // 2. Ecosystem discovery
    await page.getByTestId("nav-mcpSkills").click();
    await page.getByTestId("btn-discover-ecosystem").click();
    await expect(page.getByTestId("btn-connect-mcp-mcp-memory")).toBeVisible();

    // 3. No-code visual workflow builder & real local execution
    await page.getByTestId("nav-automation").click();
    await page.getByTestId("btn-new-workflow").click();
    await page.getByTestId("workflow-name-input").fill("E2E Local Note Flow");
    await page
      .getByTestId("workflow-nl-input")
      .fill("Toda manhã gerar relatório e salvar uma nota");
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

test("executes a real no-model workflow and reads its output",async ({request})=>{
  const rpc=client(request);
  const agent=await rpc("create_agent",{name:"Archivist",role:"Notes",personality:"Concise",
    avatarVariant:"plant",accentColor:"#8B76F6",providerId:"ollama",model:"unused",
    autonomyLevel:"balanced",allowedTools:["write_file","remember_fact"]});
  const agentId=agent.id;
  const flow=await rpc("create_workflow",{name:"Local delivery",steps:[
    {id:"save",name:"Save",kind:"write_note",agentId,instructions:"Verified workflow output",notePath:"result.md"},
    {id:"record",name:"Record",kind:"memory_save",agentId,instructions:"workflowreceipt",conditionKind:"previous_succeeded"}
  ]});
  const run=await rpc("run_workflow_now",{id:flow.id});
  expect(run.status).toBe("completed");
  expect(run.stepResults.map((step:{status:string})=>step.status)).toEqual(["completed","completed"]);
  expect((await rpc("read_workspace_file",{agentId,relativePath:"result.md"})).content).toBe("Verified workflow output");
  expect((await rpc("list_memories",{agentId,query:"workflowreceipt"}))[0].content).toContain("workflowreceipt");
});

test("personal coordinator creates, pauses and removes a daily schedule in chat",async ({page})=>{
 const rpc=client(page.request);
 await page.getByTestId("launcher-quick-input").fill("Todos os dias às 8h, prepare meu relatório");
 await page.getByTestId("ask-nubi").click();
 const approve=page.getByRole("button",{name:"Approve",exact:true});
 await expect(page.locator('.goal-step[data-phase="approval"]').last()).toContainText("08:00");
 await approve.click();
 const own=async()=> (await rpc("list_schedules")).filter((j:{name:string})=>j.name==="prepare meu relatório");
 await expect.poll(async()=> (await own())[0]?.cronExpr).toBe("daily@08:00");
 for(const verb of ["Pause","Exclua"]){
   await page.getByTestId("chat-composer-input").fill(verb+" a automação prepare meu relatório");
   await page.getByTestId("chat-send-btn").click();
   await approve.click();
   if(verb==="Pause")await expect.poll(async()=> (await own())[0]?.enabled).toBe(false);
   else await expect.poll(own).toEqual([]);
 }
});
