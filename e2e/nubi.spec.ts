import { test, expect, type APIRequestContext } from "@playwright/test";
import { createServer } from "node:http";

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

test("starts empty and retains a private unsent goal across provider setup", async ({page}) => {
  const rpc = client(page.request);
  expect(await rpc("list_agents")).toEqual([]);
  expect(await rpc("personal_room",{existingOnly:true})).toBeNull();
  expect(await rpc("list_rooms")).toEqual([]);
  await expect(page.getByTestId("first-run-answer")).toBeVisible();
  const greet = page.getByTestId("greet-nubi");
  await expect(greet.locator("canvas")).toHaveAttribute("data-ready","true",{timeout:15000});
  await page.screenshot({path:"test-results/welcome.png",animations:"disabled"});
  const language = page.getByTestId("btn-toggle-locale");
  await language.click();
  await expect(language).toContainText(/pt/i);
  await page.screenshot({path:"test-results/welcome-pt.png",animations:"disabled"});
  await language.click();
  await greet.press("Enter");
  await expect(greet).toHaveAttribute("data-greeting","true");
  await expect(greet.locator("canvas")).toHaveAttribute("data-ready","true");
  await expect(page.getByText("That tickles!")).toBeVisible();
  await page.screenshot({path:"test-results/greeting.png"});
  await expect(greet).toHaveAttribute("data-greeting","false");
  await page.getByTestId("btn-toggle-theme").click();
  await page.screenshot({path:"test-results/welcome-night.png",animations:"disabled"});
  await page.getByTestId("btn-toggle-theme").click();
  await page.getByTestId("first-run-nickname").fill("Sam");
  await page.getByRole("button", {name:"Plan my week"}).click();
  await page.getByRole("button", {name:"Continue",exact:true}).click();
  await page.getByRole("button", {name:"Open providers",exact:true}).click();
  // Real daemon, controlled loopback provider. Do not use an external account.
  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
      req.resume();
      res.writeHead(200, {"Content-Type":"application/json"});
      res.end(JSON.stringify({choices:[{message:{role:"assistant",content:"Which day should we start with?"},finish_reason:"stop"}]}));
      return;
    }
    res.writeHead(req.url === "/models" ? 200 : 404, {"Content-Type":"application/json"});
    res.end(JSON.stringify({data:[{id:"fixture"}]}));
  });
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local port");
    await rpc("update_provider",{id:"lm-studio",authMode:"local_no_auth",enabled:true,
      baseUrl:"http://127.0.0.1:"+address.port,binaryCommand:"",defaultModel:"fixture"});
    expect((await rpc("probe_provider",{id:"lm-studio"})).reachable).toBe(true);
    await page.getByTestId("nav-overview").click();
    await page.getByTestId("first-run-providers").getByText("fixture").click();
    await page.getByRole("button",{name:"Continue",exact:true}).click();
    await expect(page.getByTestId("first-run-draft")).toBeVisible();
    await expect(page.getByTestId("first-run-name")).toHaveValue("Orbit");
    await page.getByTestId("first-run-create").click();
    await expect(page.getByTestId("chat-composer-input")).toHaveValue("Plan my week");
    const room = await rpc("personal_room");
    expect(await rpc("list_agents")).toHaveLength(1);
    expect(await rpc("list_rooms")).toHaveLength(1);
    expect(await rpc("list_messages",{roomId:room.id})).toEqual([]);
    expect(JSON.stringify(await rpc("list_memories",{agentId:room.agentIds[0],query:"Sam"}))).toContain("Sam");
    await page.getByTestId("chat-send-btn").click();
    await expect(page.getByTestId("chat-message-agent").last()).toContainText("Which day should we start with?",{timeout:15000});
    await page.reload();
    await expect(page.getByTestId("nav-personal")).toHaveAttribute("aria-current","page");
    await expect(page.getByTestId("chat-message-user").locator(".msg-bubble")).toHaveText("Plan my week");
    await expect(page.getByTestId("chat-message-agent").last()).toContainText("Which day should we start with?");
    expect(await rpc("list_rooms")).toHaveLength(1);
  } finally {
    await rpc("update_provider",{id:"lm-studio",authMode:"local_no_auth",enabled:false,
      baseUrl:"http://127.0.0.1:1234/v1",binaryCommand:"",defaultModel:"local-model"}).catch(()=>{});
    server.close();
  }
});

test("reorders companions by pointer and keyboard and saves a new expression", async ({page}) => {
  test.slow();
  const rpc = client(page.request);
  const agentIds = (await rpc("personal_room")).agentIds;
  for (const [i,name] of ["Aurora","Nova","Lyra"].entries()) {
    const agent = await rpc("create_agent",{name, role:"Tester",personality:"Curious",
      avatarVariant:["bunny","fox","sprout"][i],accentColor:["#f6a3bd","#ffa269","#72cdaa"][i],
      providerId:"ollama",model:"test",autonomyLevel:"supervised",allowedTools:["write_file","remember_fact"]});
    agentIds.push(agent.id);
  }
  await rpc("create_room",{title:"Orbit",kind:"team",goal:"Test",agentIds});
  await page.reload();
  await page.getByTestId("nav-overview").click();
  const friends = page.locator(".room-friend");
  await expect(friends).toHaveCount(4, { timeout: 15000 });
  await friends.first().scrollIntoViewIfNeeded();
  const stage = page.locator(".room-scene canvas");
  await expect(stage).toHaveAttribute("data-living", /agent-/, {timeout:15000});
  await expect(friends.first().locator("canvas")).toHaveAttribute("data-ready","true",{timeout:15000});
  await page.screenshot({path:"test-results/room.png",animations:"disabled"});
  const name = await friends.first().locator(".agent-tile-name").innerText();
  const first = friends.first();
  await first.dragTo(friends.nth(1));
  await expect(friends.nth(1)).toContainText(name);
  await page.reload();
  await page.getByTestId("nav-overview").click();
  await expect(friends.nth(1)).toContainText(name, { timeout: 15000 });
  await friends.nth(1).focus();
  await friends.nth(1).press("Alt+ArrowLeft");
  await expect(first).toContainText(name);
  await page.getByTestId("btn-toggle-theme").click();
  await expect(stage).toHaveAttribute("data-living", /agent-/);
  await page.screenshot({path:"test-results/night.png",animations:"disabled"});
  await page.getByRole("button",{name:"Customize",exact:true}).click();
  await expect(page.getByTestId("input-agent-name")).toHaveValue(name);
  await page.getByRole("button",{name:"Joy",exact:true}).click();
  await page.getByTestId("btn-save-agent").click();
  await expect(page.getByTestId("btn-save-agent")).toBeHidden();
  await page.getByTestId("nav-overview").click();
  await page.reload();
  await page.getByTestId("nav-overview").click();
  await expect(first.locator("svg")).toHaveAttribute("data-expression","joy", { timeout: 15000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({width:960, height:640});
  await expect(first.locator(".nubi-breathe")).toHaveCSS("animation-name", "none");
  await page.screenshot({path:"test-results/compact.png",animations:"disabled"});
});

test.describe("Nubi Full-Stack End-to-End Verification (Real Rust Daemon + React UI)", () => {
  test("authenticates via remote gateway, creates custom agent, edits isolated workspace file, and runs workspace terminal", async ({
    page,
  }) => {
    // Includes the real PTY, file verification and denied overwrite across multiple WebGL panels.
    test.slow();

    await page.getByTestId("nav-overview").click();
    await page.getByTestId("advanced-toggle").click();
    // 1. Verify the sidebar identity and that the team loads from the real Rust
    // SQLite database. The brand block is the one in the design reference
    // ("Nubi / by Alxia"), so the second line checks that, not the slogan.
    await expect(page.locator("h1.brand-title")).toHaveText("Nubi");
    await expect(page.locator(".brand-by")).toHaveText(/Alxia/i);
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
    await expect(page.getByTestId("terminal-run-btn")).toHaveAttribute("data-pty", "ready", {timeout:15000});
    // The output must be computed by the process. Echoed input is not proof of execution.
    await page.getByTestId("terminal-command-input").fill('node -p "12345 * 6789"');
    await page.getByTestId("terminal-run-btn").click();
    await expect(page.getByTestId("terminal-output")).toContainText(String(12345 * 6789), {timeout:20000});

    // 6. Verify persistent FTS5 memory creation & autonomy policy in Chat Room
    await page.getByTestId("nav-rooms").click();
    await page.getByTestId("chat-composer-input").fill("Crie o arquivo delivery.md com o texto Verified on disk");
    await page.getByTestId("chat-send-btn").click();
    // Creating a new workspace file runs without approval in balanced mode (and asks in supervised mode).
    const firstApproval = page.getByRole("button",{name:"Approve",exact:true});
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

  test("reviews a local team plan via Agent Creator and activates its room, workspaces, and schedules", async ({
    page,
  }) => {


    await page.getByTestId("advanced-toggle").click();
    await page.getByTestId("nav-creator").click();
    await page
      .getByTestId("creator-goal-input")
      .fill("Quero uma equipe de IAs para administrar minha loja virtual");
    // Never use a developer's signed-in CLI or send this fixture to an external provider.
    await page.locator("#creator-provider-select").selectOption("local-template");
    await page.getByTestId("btn-generate-blueprint").click();

    await expect(page.getByTestId("blueprint-team-name")).toBeVisible({ timeout: 15000 });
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
    await expect(page.getByTestId("model-rec-daily_fast")).toBeVisible({timeout:20000});

    // 2. Ecosystem discovery
    await page.getByTestId("advanced-toggle").click();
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
 // Three chat turns, each with a separate approval and database check.
 test.slow();
 const rpc=client(page.request);
 await expect(page.getByTestId("nav-personal")).toHaveAttribute("aria-current", "page");
 await expect(page.getByTestId("nav-agents")).toBeHidden();
 await page.getByTestId("chat-composer-input").fill("Todos os dias às 8h, prepare meu relatório");
 await page.getByTestId("chat-send-btn").click();
 const approve=page.getByRole("button",{name:"Approve",exact:true});
 await expect(page.locator('.goal-step[data-phase="approval"]').last()).toContainText("08:00", { timeout: 15000 });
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

test("keeps chat and agent actions inside a short desktop window", async ({page})=>{
  test.slow();
  await page.setViewportSize({width:1024,height:574});
  const visible = async (selector:string) => {
    const el=page.locator(selector);
    await expect(el).toBeVisible();
    await expect(el).toBeInViewport({ratio:0.99});
  };
  const input=page.getByTestId("chat-composer-input");
  await input.fill("Private draft");
  await page.getByTestId("nav-rooms").click();
  await expect(input).toHaveValue("");
  await input.fill("first line\nsecond line\nthird line");
  await visible(".composer-row");
  await visible(".send-btn");
  await page.getByTestId("nav-personal").click();
  await expect(input).toHaveValue("Private draft");
  await page.getByTestId("advanced-toggle").click();
  await page.getByTestId("nav-agents").click();
  await page.getByTestId("btn-new-agent").click();
  await visible(".agent-dialog");
  await visible(".agent-dialog .modal-actions");
  await expect.poll(()=>page.locator(".agent-fields").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByTestId("input-agent-name").fill("Small screen");
  await visible(".agent-dialog h3");
  await visible(".agent-dialog .modal-actions");
});

test("keeps a pending team proposal across navigation and explains a local fallback", async ({page})=>{
  test.slow();
  const rpc=client(page.request);
  const agents=await rpc("list_agents");
  const provider=(await rpc("list_providers")).find((p:{id:string})=>p.id==="lm-studio");
  const server=createServer((req,res)=>{
    res.writeHead(200,{"Content-Type":"application/json"});
    if(req.url==="/models") return res.end(JSON.stringify({data:[{id:"fixture"}]}));
    setTimeout(()=>res.end(JSON.stringify({choices:[{message:{content:"No blueprint"}}]})),18500);
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const address=server.address();
    if(!address || typeof address==="string") throw Error("Missing port");
    await rpc("update_provider",{id:"lm-studio",authMode:"local_no_auth",enabled:true,
      baseUrl:"http://127.0.0.1:"+address.port,binaryCommand:"",defaultModel:"fixture"});
    // The fixture changes the connection out of band, bypassing ProvidersPanel's refresh.
    await page.reload();
    await page.getByTestId("advanced-toggle").click();
    await page.getByTestId("nav-creator").click();
    await page.getByTestId("creator-goal-input").fill("A support team for a stationery store");
    await expect(page.locator('#creator-provider-select option[value="lm-studio"]')).toHaveCount(1);
    await page.locator("#creator-provider-select").selectOption("lm-studio");
    await page.getByTestId("btn-generate-blueprint").click();
    await expect(page.getByRole("timer")).toBeVisible();
    await page.getByTestId("nav-personal").click();
    await expect(page.getByTestId("team-progress")).toHaveText("Preparing team…");
    await expect(page.getByTestId("team-progress")).toHaveText("Review team",{timeout:50000});
    await page.getByTestId("team-progress").click();
    await expect(page.getByTestId("blueprint-team-name")).toBeVisible();
    await expect(page.getByText(/prepared locally/)).toBeVisible();
    expect(await rpc("list_agents")).toHaveLength(agents.length);
  } finally {
    server.close();
    await rpc("update_provider",{id:provider.id,authMode:provider.authMode,enabled:provider.enabled,
      baseUrl:provider.baseUrl,binaryCommand:provider.binaryCommand,defaultModel:provider.defaultModel});
  }
});
