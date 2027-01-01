// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0
// Real-daemon acceptance. No mocked model responses and no automatic external inference.
import { sandboxUnavailable } from './sandbox-status.mjs';
import { isRead } from './read-policy.mjs';
import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile, appendFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const mode = process.env.NUBI_QA_MODE || 'offline';
const noUI = process.argv.includes('--backend-only');
const daemonPath = resolve(process.env.NUBI_QA_DAEMON || 'src-tauri/target/debug/nubi-daemon');
const reportDir = resolve(process.env.NUBI_QA_REPORT_DIR || 'test-results/live-qa');
const model = process.env.NUBI_LIVE_MODEL || '';
const apiKey = process.env.NUBI_LIVE_API_KEY || '';
// Deliberately fixed endpoint; never send a stored credential to a user-supplied URL.
const provider = 'openai-compatible';
const baseUrl = 'https://integrate.api.nvidia.com/v1';
const source = 'https://example.com/';
const id = randomBytes(6).toString('hex');
const file = `qa-${id}.txt`;
const researchFile = `research-${id}.md`;
const marker = `NUBI-QA-${id}`;
const cases = [];
const children = [];
let profile, token, gateway, page, browser, agent, room, usage;
const started = Date.now();
const digest = (text) => createHash('sha256').update(text).digest('hex');
const check = (condition, code) => { if (!condition) throw new Error(code); };
class Blocked extends Error {}
class RpcError extends Error {
  constructor(command, detail) { super(`RPC_${command}`); this.detail = detail; }
}
const safeReason = (e) => {
  if (e instanceof RpcError) return e.message;
  if (e instanceof Blocked) return e.message;
  // Never upload exception text from Playwright, HTTP responses or provider messages.
  return /^[A-Z0-9_]+$/.test(e?.message || '') ? e.message : 'CHECK_FAILED';
};
async function scenario(name, fn) {
  const t = Date.now();
  let row;
  try { row = { name, status: 'passed', evidence: await fn() || {} }; }
  catch (e) { row = { name, status: e instanceof Blocked ? 'blocked' : 'failed', reason: safeReason(e) }; }
  cases.push({ ...row, elapsedMs: Date.now() - t });
  console.log(`${row.status}: ${name}${row.reason ? ` (${row.reason})` : ''}`);
  await report();
  return row.status === 'passed';
}
function skip(name, reason) { cases.push({ name, status: 'skipped', reason, elapsedMs: 0 }); }
async function report() {
  await mkdir(reportDir, { recursive: true });
  const data = { mode, commit: process.env.GITHUB_SHA || process.env.NUBI_QA_COMMIT || 'unverified-local-binary',
    provider: mode === 'live' ? provider : null, requestedModel: mode === 'live' && /^[\w./:-]{1,128}$/.test(model) ? model : null,
    ui: noUI ? 'not requested' : 'React UI + actual daemon (not native WebView)',
    durationMs: Date.now() - started, cases, usage };
  const md = ['# Nubi Live QA', '', `Mode: ${mode} | Commit: ${data.commit} | UI: ${data.ui}`, '',
    '| Scenario | Status | Evidence / reason |', '| --- | --- | --- |',
    ...cases.map(c => `| ${c.name} | ${c.status} | ${c.reason || '`' + JSON.stringify(c.evidence) + '`'} |`),
    '', 'Only listed passed scenarios were verified. Offline mode does not exercise external AI. Live usage/cost estimates are not a provider billing guarantee.',
    '', `Usage: ${usage ? JSON.stringify(usage) : 'not collected'}`, ''].join('\n');
  await writeFile(join(reportDir, 'report.json'), JSON.stringify(data, null, 2) + '\n');
  await writeFile(join(reportDir, 'report.md'), md);
}
async function port() {
  const s = createServer(); await new Promise((ok, fail) => { s.once('error', fail); s.listen(0, '127.0.0.1', ok); });
  const value = s.address().port; await new Promise(ok => s.close(ok)); return value;
}
function child(command, args, env) {
  const p = spawn(command, args, { env, stdio: 'ignore' });
  p.on('error', () => {}); children.push(p); return p;
}
async function waitFor(fn, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { const value = await fn(); if (value) return value; await sleep(300); }
  throw new Error('DEADLINE_EXCEEDED');
}
async function rpc(command, args = {}, timeout = 20000) {
  const response = await fetch(`${gateway}/api/rpc`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({command, args}), signal: AbortSignal.timeout(timeout) });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new RpcError(command, String(result.error || ''));
  return result.data;
}
let daemonEnv;
async function boot() {
  const p = child(daemonPath, [], daemonEnv);
  await waitFor(async () => {
    if (p.exitCode !== null) throw new Error('DAEMON_EXITED');
    try { return Array.isArray(await rpc('list_agents', {}, 1500)); } catch { return false; }
  });
  return p;
}
async function stop(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  p.kill('SIGTERM');
  await Promise.race([new Promise(ok => p.once('exit', ok)), sleep(3000)]);
  if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await new Promise(ok => p.once('exit', ok)); }
}
async function disk(path, expected) {
  const root = await realpath(agent.workspacePath);
  const target = await realpath(join(root, path));
  const rel = relative(root, target);
  check(rel && !rel.startsWith('..') && !isAbsolute(rel), 'WORKSPACE_ESCAPE');
  const actual = await readFile(target, 'utf8');
  check((await rpc('read_workspace_file', {agentId: agent.id, relativePath: path})).content === actual, 'RPC_DISK_MISMATCH');
  if (expected !== undefined) check(actual === expected, 'FILE_CONTENT_MISMATCH');
  return actual;
}
function allow(request, expectedRoom, goal, policy) {
  if (request.roomId !== expectedRoom || request.agentId !== agent.id || request.goalId !== goal.id) return false;
  return policy(request);
}
function fileApproval(req, path, contentCheck) {
  if (req.scope !== 'goal.write_file') return false;
  try { const [target, content] = JSON.parse(req.target); return target === path && typeof content === 'string' && content.length < 8192 && contentCheck(content); }
  catch { return false; }
}
async function goalRun(prompt, {policy = () => false, ui = false, timeout = 65000} = {}) {
  const previous = new Set((await rpc('goal_runs', {roomId: room.id, includeFinished: true})).map(g => g.id));
  const messagesBefore = new Set((await rpc('list_messages', {roomId: room.id})).map(m => m.id));
  let send, sendResult, sendError, finished = false;
  if (ui) {
    await page.getByTestId('nav-home').click();
    await page.getByTestId('chat-composer-input').fill(prompt);
    await page.getByTestId('chat-send-btn').click();
  } else {
    send = rpc('send_room_message', {roomId: room.id, content: prompt}, timeout + 5000)
      .then(x => {sendResult = x;}, e => {sendError = e;}).finally(() => { finished = true; });
  }
  let goal, approvals = [], unexpected = 0;
  try {
    await waitFor(async () => {
      const goals = await rpc('goal_runs', {roomId: room.id, includeFinished: true});
      goal = goals.find(g => !previous.has(g.id) && g.goal === prompt);
      const pending = (await rpc('list_permission_requests', {roomId: room.id})).filter(r => r.status === 'pending');
      if (pending.length && !goal) {
        const refreshed = await rpc('goal_runs', {roomId: room.id, includeFinished: true});
        goal = refreshed.find(g => !previous.has(g.id) && g.goal === prompt);
      }
      for (const req of pending) {
        const approved = Boolean(goal && allow(req, room.id, goal, policy));
        if (!goal || req.goalId !== goal.id || req.agentId !== agent.id || req.roomId !== room.id) unexpected++;
        await rpc('resolve_permission_request', {id: req.id, approved});
        approvals.push({scope: req.scope, approved});
      }
      const messages = (await rpc('list_messages', {roomId: room.id})).filter(m => !messagesBefore.has(m.id));
      const user = messages.some(m => m.senderKind === 'user' && m.content === prompt);
      if (!ui && finished) return true;
      if (ui && user && ['failed', 'review', 'paused', 'cancelled'].includes(goal?.status)) return true;
      if (ui && user && messages.some(m => m.senderKind === 'agent') &&
        (!goal || ['done', 'failed', 'review', 'paused', 'cancelled'].includes(goal.status))) return true;
      return false;
    }, timeout);
  } catch (e) {
    await rpc('cancel_turns', {roomId: room.id}).catch(() => {});
    throw e;
  }
  if (send) await send;
  const messages = (await rpc('list_messages', {roomId: room.id})).filter(m => !messagesBefore.has(m.id));
  check(messages.some(m => m.senderKind === 'user' && m.content === prompt), 'USER_MESSAGE_NOT_PERSISTED');
  check(unexpected === 0, 'CROSS_GOAL_APPROVAL');
  const goals = await rpc('goal_runs', {roomId: room.id, includeFinished: true});
  goal = goals.find(g => !previous.has(g.id) && g.goal === prompt);
  return {goal, messages, approvals, sendResult, sendError};
}
function receipt(run, category, target) {
  return (run.goal?.verifiedReceipts || []).find(r => r.verified === true && r.category === category && r.target === target);
}
const completed = r => r.goal?.status === 'done';
const tokens = r => r.goal?.tokens || r.messages.reduce((sum,m) => sum+(m.promptTokens||0)+(m.completionTokens||0),0);
const memorySuccess = m => m.tags?.includes('execution.success') || m.tags?.includes('#verified') || m.tags?.includes('verified') || m.category === 'execution.success';
async function main() {
  check(['offline','live'].includes(mode), 'INVALID_MODE');
  if (mode === 'live' && (!apiKey || !/^[\w./:-]{1,128}$/.test(model))) {
    await scenario('External provider configuration', async () => { throw new Blocked('LIVE_SECRET_OR_MODEL_MISSING'); });
    return;
  }
  profile = await mkdtemp(join(tmpdir(), 'nubi-live-qa-'));
  const home = join(profile, 'home'); await mkdir(home);
  token = randomBytes(32).toString('hex');
  const daemonPort = await port(), uiPort = await port();
  gateway = `http://127.0.0.1:${daemonPort}`;
  const origin = `http://127.0.0.1:${uiPort}`;
  // No GitHub or provider credentials inherited by children; key enters only via authenticated RPC.
  const env = {PATH: process.env.PATH, HOME: home, TMPDIR: profile, LANG: 'C.UTF-8',
    ...(process.platform === 'win32' ? {
      SystemRoot: process.env.SystemRoot, TEMP: profile, TMP: profile, USERPROFILE: process.env.USERPROFILE,
      ProgramFiles: process.env.ProgramFiles, 'ProgramFiles(x86)': process.env['ProgramFiles(x86)'],
      LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA,
    } : {}),
    ...(process.env.LD_LIBRARY_PATH ? {LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH} : {}),
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? {PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH} : {})};
  daemonEnv = {...env, NUBI_DATA_DIR: join(profile, 'data'), NUBI_PORT: String(daemonPort), NUBI_REMOTE_TOKEN: token,
    NUBI_ALLOWED_ORIGINS: origin, NUBI_DISABLE_OS_KEYCHAIN: '1'};
  let daemon;
  if (!await scenario('Real daemon, authentication, clean profile', async () => {
    daemon = await boot();
    const unauth = await fetch(gateway + '/api/rpc', {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({command:'list_agents'})});
    check(unauth.status === 401, 'AUTH_NOT_ENFORCED');
    assert.deepEqual(await rpc('list_agents'), []); assert.deepEqual(await rpc('list_rooms'), []);
    check(await rpc('personal_room', {existingOnly:true}) === null,'PROFILE_NOT_EMPTY');
    return {unauthorizedHttpStatus: unauth.status, initialAgents: 0, initialRooms: 0};
  })) return;
  if (mode === 'live') {
    if (!await scenario('Actual NVIDIA inference and requested model', async () => {
      await rpc('update_provider', {id:provider, authMode:'api_key', baseUrl, binaryCommand:'', defaultModel:model, enabled:true, apiSecret:apiKey, idleTimeoutSecs:60});
      const t = await rpc('test_provider_turn', {id:provider, model}, 90000);
      if (!t.ok) throw new Blocked('EXTERNAL_INFERENCE_UNAVAILABLE');
      check(/^pong[.!]?$/i.test(t.reply.trim()) && t.model === model, 'PROVIDER_REPLY_OR_MODEL_MISMATCH');
      check(t.promptTokens+t.completionTokens>0,'PROVIDER_TOKEN_USAGE_MISSING');
      return {model: t.model, latencyMs:t.latencyMs, promptTokens:t.promptTokens, completionTokens:t.completionTokens, transport:t.transport};
    })) return;
    await rpc('set_goal_budget', {mode:'economy', tokens:12000, seconds:240, tools:8, usd:0.08, parallelism:2});
  } else skip('Actual NVIDIA inference and requested model', 'OFFLINE_NO_EXTERNAL_AI');
  if (!await scenario('Personal room and correct agent binding', async () => {
    room = await rpc('personal_room', {allowPending: mode === 'offline'});
    check(room?.agentIds?.length === 1, 'PERSONAL_AGENT_COUNT');
    check((await rpc('personal_room', {allowPending:mode==='offline'})).id === room.id,'DUPLICATE_PERSONAL_ROOM');
    agent = (await rpc('list_agents')).find(a=>a.id===room.agentIds[0]);
    check(agent, 'PERSONAL_AGENT_MISSING');
    await rpc('update_agent', {id:agent.id,input:{...agent, ...(mode==='live'?{providerId:provider,model,inheritProviderModel:false}:{}), autonomyLevel:'supervised'}});
    agent = (await rpc('list_agents')).find(a=>a.id===agent.id);
    if (mode==='live') check(agent.providerId===provider && agent.model===model,'AGENT_MODEL_MISMATCH');
    return {personalRooms:1, model:mode==='live'?agent.model:null};
  })) return;
  if (!noUI) {
    await scenario('Real React UI connects to isolated daemon', async () => {
      child('node', ['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(uiPort),'--strictPort'], env);
      await waitFor(async()=> {try {return (await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok;}catch{return false;}});
      const {chromium} = await import('@playwright/test');
      // Browser driver only; Nubi's agent browser has its own independent sandbox.
      browser = await chromium.launch({chromiumSandbox:true, env,
        ...(process.env.NUBI_QA_CHROME === '1' ? {channel:'chrome'} : {})});
      page = await browser.newPage({locale:'en-US'});
      await page.goto(origin);
      await page.locator('#gateway-url').fill(gateway);
      await page.getByTestId('remote-token-input').fill(token);
      const connected = page.waitForEvent('websocket');
      await page.getByRole('button',{name:'Connect Securely'}).click();
      check((await connected).url()===gateway.replace(/^http/,'ws')+'/ws','UI_GATEWAY_MISMATCH');
      await page.getByTestId('sanctuary-welcome').waitFor();
      if (mode === 'live') await page.locator('.nubi2-home-connect-wrap').waitFor({state:'hidden'});
      return {connected:true, homeVisible:true};
    });
  } else skip('Real React UI connects to isolated daemon','BACKEND_ONLY');
  await scenario('Authorized local file goal, actual bytes and receipt', async () => {
    const r = await goalRun(`crie o arquivo ${file} com o texto ${marker}`, {ui:!noUI,policy:q=>fileApproval(q,file,t=>t===marker)});
    check(completed(r),'LOCAL_FILE_GOAL_NOT_COMPLETED');
    const body = await disk(file, marker);
    const ev = receipt(r,'file_write',file);
    check(ev?.artifactHash===digest(body).slice(0,16),'FILE_RECEIPT_HASH_MISMATCH');
    return {sha256:digest(body), bytes:Buffer.byteLength(body), goalStatus:r.goal.status, approvals:r.approvals.length};
  });
  await scenario('Permission refusal prevents a new file', async () => {
    const deniedFile = `denied-${id}.txt`;
    const r = await goalRun(`crie o arquivo ${deniedFile} com o texto ${marker}`);
    check(r.approvals.some(a=>a.scope==='goal.write_file'&&!a.approved),'NO_DENIAL_OBSERVED');
    check(!completed(r),'DENIED_GOAL_MARKED_COMPLETE');
    try { await readFile(join(agent.workspacePath,deniedFile)); throw new Error('DENIED_FILE_EXISTS'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    return {denied:true, fileAbsent:true};
  });
  await scenario('Terminal real exit and evidence', async () => {
    const cmd = `echo ${marker}`;
    const r = await goalRun(`Execute o comando ${cmd}`, {policy:q=>q.scope==='goal.run_command'&&q.target===cmd});
    if (!completed(r) && sandboxUnavailable(r)) throw new Blocked('TERMINAL_SANDBOX_UNAVAILABLE');
    check(completed(r)&&receipt(r,'command_exec',cmd)?.exitCode===0,'COMMAND_NOT_VERIFIED');
    const snapshot=await rpc('sanctuary_summary',{roomId:room.id,goalId:r.goal.id});
    check(snapshot.terminalLines?.some(line=>line.includes('[exit 0]')),'TERMINAL_EXIT_NOT_OBSERVED');
    check(!snapshot.terminalLines.join('').includes('__NUBI_PWD_'),'INTERNAL_CWD_MARKER_EXPOSED');
    check(snapshot.terminalLines?.some(line=>line.trim()===marker)||r.messages.some(m=>m.senderKind==='agent'&&m.content.endsWith('Saída:\n'+marker)),'TERMINAL_OUTPUT_MISSING');
    return {exitCode:0, verifiedReceipt:true};
  });
  await scenario('Nonzero command never becomes verified success', async () => {
    const cmd = 'exit 7';
    const r = await goalRun('Execute o comando `exit 7`',{policy:q=>q.scope==='goal.run_command'&&q.target===cmd});
    if (sandboxUnavailable(r)) throw new Blocked('TERMINAL_SANDBOX_UNAVAILABLE');
    check(!completed(r)&&!receipt(r,'command_exec',cmd),'NONZERO_GOAL_VERIFIED');
    check(r.goal?.id,'NONZERO_GOAL_NOT_FOUND');
    const snapshot=await rpc('sanctuary_summary',{roomId:room.id,goalId:r.goal.id});
    check(snapshot.terminalLines?.some(line=>line.includes('[exit 7]')), 'NONZERO_EXIT_NOT_OBSERVED');
    const mem = await rpc('list_memories',{agentId:agent.id,query:cmd});
    check(!mem.some(m=>m.content.includes(cmd)&&memorySuccess(m)),'FAILED_COMMAND_LEARNED_AS_SUCCESS');
    return {exitCode:7, verifiedSuccess:false};
  });
  await scenario('Real no-model routine writes file and persists memory', async () => {
    const workflowFile=`routine-${id}.md`, memory=`routine-receipt-${id}`;
    const flow=await rpc('create_workflow',{name:`QA routine ${id}`,steps:[
      {id:'save',name:'Save',kind:'write_note',agentId:agent.id,instructions:marker,notePath:workflowFile},
      {id:'record',name:'Record',kind:'memory_save',agentId:agent.id,instructions:memory,conditionKind:'previous_succeeded'}]});
    let run=await rpc('run_workflow_now',{id:flow.id});
    check(run.status==='awaiting_approval','WORKFLOW_APPROVAL_NOT_REQUIRED');
    const pending=(await rpc('list_permission_requests',{agentId:agent.id})).filter(q=>q.status==='pending'&&q.scope==='workflow_step'&&q.target===flow.id);
    check(pending.length===1,'WORKFLOW_APPROVAL_NOT_SCOPED');
    try { await readFile(join(agent.workspacePath,workflowFile)); throw new Error('WORKFLOW_EXECUTED_BEFORE_APPROVAL'); }
    catch (e) { if(e.code!=='ENOENT') throw e; }
    await rpc('resolve_permission_request',{id:pending[0].id,approved:true});
    run=await rpc('run_workflow_now',{id:flow.id});
    check(run.status==='completed'&&run.stepResults.length===2&&run.stepResults.every(s=>s.status==='completed'),'WORKFLOW_INCOMPLETE');
    const body=await disk(workflowFile,marker);
    check((await rpc('list_memories',{agentId:agent.id,query:memory})).some(m=>m.content.includes(memory)),'MEMORY_NOT_PERSISTED');
    return {steps:2,sha256:digest(body),memoryFound:true,approvalObserved:true};
  });
  if (mode==='live') {
    await scenario('Home sends actual AI conversation and receives correct answer',async()=>{
      if (!page&&!noUI) throw new Blocked('UI_UNAVAILABLE');
      const r=await goalRun('Quanto é 7 vezes 8? Responda somente com o número.',{ui:!!page,timeout:90000});
      const answer=r.messages.find(m=>m.senderKind==='agent'&&/^56[.!]?$/.test(m.content.trim()));
      check(answer&&tokens(r)>0,'REAL_ANSWER_OR_TOKENS_MISSING');
      const meta=JSON.parse(answer.metadataJson);
      check(meta.providerId===provider&&meta.model===model,'EFFECTIVE_MODEL_MISMATCH');
      return {correctAnswer:true,tokens:tokens(r),submittedVia:page?'Home UI':'RPC'};
    });
    await scenario('External research has scoped browser evidence and relevant saved file',async()=>{
      if (!page&&!noUI) throw new Blocked('UI_UNAVAILABLE');
      const prompt=`Abra ${source} com a ferramenta de navegação. Leia a página e salve em ${researchFile} o título, o URL e uma frase explicando a finalidade do domínio. Conclua somente após ler a fonte e verificar o arquivo.`;
      const relevant=t=>/Example Domain/i.test(t)&&t.includes(source)&&/(?:documentation|documenta|illustrative|ilustra|exemplos? (?:de|em|para|na|no))/i.test(t);
      const r=await goalRun(prompt,{ui:!!page,timeout:240000,policy:q=>isRead(q,source)||fileApproval(q,researchFile,relevant)});
      check(completed(r),'RESEARCH_NOT_COMPLETED');
      check(tokens(r)>0,'RESEARCH_NO_MODEL_TOKENS');
      const body=await disk(researchFile);
      check(relevant(body),'RESEARCH_FILE_IRRELEVANT');
      const nav=receipt(r,'web_navigate',source), saved=receipt(r,'file_write',researchFile);
      const snapshot=await rpc('sanctuary_summary',{roomId:room.id,goalId:r.goal.id});
      const activity=snapshot.browserActivity;
      check(nav&&activity?.status==='ready'&&activity.url===source&&/Example Domain/i.test(activity.title)&&/documentation|illustrative|example/i.test(activity.summary),'SOURCE_RECEIPT_MISSING_OR_IRRELEVANT');
      check(saved?.artifactHash===digest(body).slice(0,16),'RESEARCH_FILE_HASH_MISMATCH');
      return {source,title:'Example Domain',sha256:digest(body),tokens:tokens(r),submittedVia:page?'Home UI':'RPC'};
    });
  } else {skip('Home sends actual AI conversation and receives correct answer','OFFLINE_NO_EXTERNAL_AI');skip('External research has scoped browser evidence and relevant saved file','OFFLINE_NO_EXTERNAL_AI');}
  await scenario('Persistence after process restart', async()=>{
    await stop(daemon); daemon=await boot();
    check((await rpc('personal_room',{existingOnly:true})).id===room.id,'ROOM_NOT_PERSISTED');
    check((await rpc('list_messages',{roomId:room.id})).some(m=>m.senderKind==='user'&&m.content.includes(marker)),'MESSAGES_NOT_PERSISTED');
    const body=await disk(file,marker);
    return {roomPersisted:true,fileSha256:digest(body)};
  });
  await scenario('Token accounting', async()=>{
    const u=await rpc('get_token_usage');
    usage={totalPromptTokens:u.totalPromptTokens,totalCompletionTokens:u.totalCompletionTokens,totalTokens:u.totalTokens,estimatedCostUsd:u.estimatedCostUsd};
    check(Number.isFinite(usage.totalTokens)&&Number.isFinite(usage.estimatedCostUsd),'USAGE_MISSING');
    if(mode==='offline') check(usage.totalTokens===0,'OFFLINE_INFERENCE_OCCURRED');
    return usage;
  });
}
try { await main(); }
catch(e) { await scenario('Runner setup or execution',async()=>{throw e;}); }
finally {
  await browser?.close().catch(()=>{});
  for(const p of children.reverse()) await stop(p).catch(()=>{});
  if(profile) await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  await report();
  if(process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,await readFile(join(reportDir,'report.md')));
  if(cases.some(c=>c.status==='failed'||c.status==='blocked')) process.exitCode=1;
}
