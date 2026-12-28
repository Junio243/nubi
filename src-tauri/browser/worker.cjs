// SPDX-License-Identifier: Apache-2.0
// Model input uses bounded declarative browser actions; arbitrary page scripts are not exposed.
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require(fs.existsSync(path.join(__dirname,"playwright-core/index.js"))
  ? "./playwright-core/index.js" : "playwright-core");
const MAX = 8 * 1024 * 1024;
const sessions = new Map();
function safeFile(root,name) {
  if (typeof name !== "string" || !/^[\w -]{1,80}\.(png|pdf|txt|csv|json|jpg|md)$/i.test(name)
    || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) throw Error("Invalid filename");
  return path.join(root,name);
}
function write(root,name,bytes) {
  if(!bytes.length || bytes.length>MAX) throw Error("File size");
  const file=safeFile(root,name);
  fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600});
  if(!fs.readFileSync(file).equals(bytes)) throw Error("Readback failed");
  return {name,bytes:bytes.length};
}
function bundledChromium() {
  try {
    const executable=chromium.executablePath();
    return executable && fs.existsSync(executable) ? executable : "";
  } catch {
    return "";
  }
}
async function launchBrowser() {
  const bundled=bundledChromium();
  const channels=bundled ? [undefined] : process.platform==="win32" ? ["chrome","msedge"] : ["chrome"];
  let lastError;
  for (const channel of channels) {
    try {
      return await chromium.launch({channel,headless:true,chromiumSandbox:true,timeout:20000});
    } catch (error) {
      lastError=error;
    }
  }
  throw lastError || Error("No Chromium, Chrome, or Edge browser is available");
}
async function createSession(root,fixture=false) {
  const browser=await launchBrowser();
  const ctx=await browser.newContext({serviceWorkers:"block",acceptDownloads:true});
  const session={browser,ctx,root,allowed:new Set(),page:null,status:new WeakMap()};
  ctx.on("response", response=>{
    const request=response.request();
    if(!request.isNavigationRequest())return;
    const frame=request.frame(), page=frame.page();
    if(frame===page.mainFrame())session.status.set(page,response.status());
  });
  ctx.setDefaultTimeout(12000);
  await ctx.route("**/*",route=>{
    const request=route.request();
    const u=new URL(request.url());
    return session.allowed.has(u.origin) && !u.username && !u.password ? route.continue():route.abort();
  });
  await ctx.routeWebSocket("**/*",ws=>ws.close());
  return session;
}
function isLoopback(hostname) {
  return hostname==="localhost" || hostname==="127.0.0.1" || hostname==="[::1]" || hostname==="::1";
}
function isPrivateHost(host) {
  const name=String(host||"").toLowerCase();
  if(name==="localhost"||name.endsWith(".localhost")||name==="::1"||name==="[::1]")return true;
  const m=/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(name);
  if(!m)return false;
  const a=+m[1],b=+m[2];
  return a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===192&&b===168)||(a===172&&b>=16&&b<=31);
}
function validateOrigin(value,fixture) {
  const u=new URL(value);
  if(u.username||u.password)throw Error("Use HTTPS, or HTTP only for localhost.");
  const localHttp=u.protocol==="http:" && isLoopback(u.hostname);
  if(localHttp || (fixture && u.hostname==="127.0.0.1" && u.protocol==="http:"))return u.origin;
  if(u.protocol!=="https:"||isPrivateHost(u.hostname))throw Error("Use HTTPS, or HTTP only for localhost.");
  return u.origin;
}
function safeSelector(value,fallback) {
  const selector=typeof value==="string"&&value.trim()?value.trim():fallback;
  if(!selector||selector.length>180||!/^[\w\s.#:[\]="'>\-(),+~*^$|]+$/.test(selector))throw Error("Invalid selector");
  return selector;
}
async function settle(page) {
  await page.waitForLoadState("domcontentloaded").catch(()=>{});
  await page.waitForLoadState("networkidle",{timeout:4000}).catch(()=>{});
}
async function snapshot(session) {
  const page=session.page;
  if(!page)throw Error("Browser session has not navigated");
  const image=await page.screenshot({type:"jpeg",quality:82});
  if(image.length>MAX)throw Error("Browser preview exceeds size limit");
  const result={
    source:page.url().split(/[?#]/)[0],status:session.status.get(page),title:"",screenshotMimeType:"image/jpeg",
    screenshotBase64:image.toString("base64"), live:true
  };
  result.title=await page.title();
  result.observations=[(await page.locator("body").innerText()).slice(0,3000)];
  result.tabs=session.ctx.pages().map(p=>p.url().split(/[?#]/)[0]);
  result.activeTab=session.ctx.pages().indexOf(page);
  return result;
}
async function stopLive(session) {
  const cdp=session.cdp;
  session.cdp=null;
  if(cdp)await cdp.detach().catch(()=>{});
}
function publish(session,page,data,metadata={},final=false){
  if(page!==session.page || page.isClosed() || page.url()==="about:blank")return;
  const {agentId,roomId}=session.observer||{};
  const tabs=session.ctx.pages();
  process.stdout.write(JSON.stringify({
    event:"screencast",mimeType:"image/jpeg",agentId,roomId,data,final,
    width:metadata.deviceWidth,height:metadata.deviceHeight,
    url:page.url().split(/[?#]/)[0],activeTab:tabs.indexOf(page),
    tabs:tabs.map(p=>p.url().split(/[?#]/)[0])
  })+"\n");
}
async function startLive(session) {
  const page=session.page;
  if(!page)return;
  await stopLive(session);
  const cdp=await session.ctx.newCDPSession(page);
  session.cdp=cdp;
  let last=0;
  cdp.on("Page.screencastFrame",({data,metadata,sessionId})=>{
    void cdp.send("Page.screencastFrameAck",{sessionId}).catch(()=>{});
    if(session.cdp!==cdp || Date.now()-last<150)return;
    last=Date.now();
    publish(session,page,data,metadata);
  });
  await cdp.send("Page.startScreencast",{format:"jpeg",quality:74,maxWidth:1440,maxHeight:900,everyNthFrame:1});
}
async function watchPage(session) {
  if(session.automatic)await startLive(session).catch(()=>stopLive(session));
}
async function extractCurrent(session) {
  if(!session.page)throw Error("Browser session has not navigated");
  const html=(await session.page.content()).slice(0,1500000);
  const shot=await snapshot(session);
  return {...shot,html,finalUrl:session.page.url().split(/[?#]/)[0]};
}
async function runInSession({url,steps},root,session,fixture=false) {
  if(!Array.isArray(steps)||!steps.length||steps.length>20)throw Error("Invalid steps");
  if(!["read","inspect","verify","download","screenshot"].includes(steps.at(-1).op))throw Error("Missing observation");
  if(steps.findLastIndex(s=>["click","search","upload","select","fill"].includes(s.op))>steps.findLastIndex(s=>s.op==="verify"))throw Error("Explicit verification required");
  session.allowed.add(validateOrigin(url,fixture));
  for (const s of steps) if(s.op==="tab")session.allowed.add(validateOrigin(s.url,fixture));
  let page=session.page;
  if(!page || page.isClosed())session.page=page=await session.ctx.newPage();
  // Preserve forms and clicks in an existing session, but a fresh read must use
  // the requested URL, even when a different page was open in the same tab.
  const freshRead=["read","inspect"].includes(steps[0].op);
  if(page.url()==="about:blank" || (freshRead && page.url()!==new URL(url).href)){
    await page.goto(url,{waitUntil:"domcontentloaded"});
  }
  await watchPage(session);
  const observations=[], files=[];
  for(const s of steps){
    const el=()=>page.locator(s.selector);
    switch(s.op){
      case "tab":
        if(session.ctx.pages().length>=8)throw Error("Browser tab limit reached");
        page=await session.ctx.newPage(); await page.goto(s.url,{waitUntil:"domcontentloaded"}); session.page=page; await watchPage(session);break;
      case "switch": page=session.ctx.pages()[s.index]; if(!page)throw Error("Unknown tab"); session.page=page; await page.bringToFront();await watchPage(session);break;
      case "read": observations.push((await page.locator(s.selector||"body").innerText()).slice(0,3000));break;
      case "inspect": observations.push((await page.locator("body").ariaSnapshot()).slice(0,3000));break;
      case "click": await el().click();break;
      case "search":
      case "fill":
        if (await el().evaluate(e=>e.type==="password"||e.autocomplete==="one-time-code"))throw Error("Manual sign-in required");
        await el().fill(s.value);
        if(s.op==="search")await el().press("Enter");
        break;
      case "select": await el().selectOption(s.value);break;
      case "verify": if(!s.value)throw Error("Expected text required");
        await el().filter({hasText:s.value}).first().waitFor({state:"visible"}); observations.push({verified:s.value});break;
      case "screenshot":
        if(!s.file.endsWith(".png"))throw Error("PNG required");
        files.push(write(root,s.file,await page.screenshot()));break;
      case "upload":{
        const file=safeFile(root,s.file);
        const info=fs.lstatSync(file);
        if(!info.isFile()||info.nlink!==1||info.size>MAX)throw Error("Unsafe upload");
        await el().setInputFiles({name:s.file,mimeType:"application/octet-stream",buffer:fs.readFileSync(file)});break;
      }
      case "download":{
        const [d]=await Promise.all([page.waitForEvent("download"),el().click()]);
        const file=await d.path();
        if(fs.statSync(file).size>MAX)throw Error("File too large");
        files.push(write(root,s.file,fs.readFileSync(file)));break;
      }
      case "manual":{
        const resume=await session.ctx.newPage();
        await resume.setContent("<title>Nubi · Continue</title><h1>Nubi</h1><p>Use the other tab to sign in. Close this tab when ready.</p><p>Entre na outra aba. Feche esta aba para continuar.</p>");
        const done=resume.waitForEvent("close",{timeout:120000});
        await page.bringToFront();await done;break;
      }
      default: throw Error("Unsupported operation");
    }
  }
  if(!["read","inspect","verify","download","screenshot"].includes(steps.at(-1).op))throw Error("Missing observation");
  return {source:page.url().split(/[?#]/)[0],status:session.status.get(page),
    read:steps.at(-1).op==="read" && !!observations.at(-1)?.trim(),
    title:await page.title(),observations,files};
}
async function run({url,steps},root,fixture=false) {
  const session=await createSession(root,fixture);
  try{return await runInSession({url,steps},root,session,fixture);}
  finally{await session.browser.close();}
}
async function runPersistent(input,root,fixture=false) {
  if(input.pdf)return pdf(input.pdf,root);
  let session=sessions.get("default");
  if(input.op==="close"){
    if(!session)return {closed:true};
    if(session.root!==root)throw Error("Browser session workspace mismatch");
    await session.browser.close();
    sessions.delete("default");
    return {closed:true};
  }
  if(["snapshot","manual"].includes(input.op)&&!session)throw Error("Browser session has not navigated");
  session=session||await createSession(root,fixture);
  sessions.set("default",session);
  if(session.root!==root)throw Error("Browser session workspace mismatch");
  // The host supplies the observer, never the model. Discard any old CDP
  // attachment before another room, tab, or background job touches the page.
  const auto=!!input.observer && (!input.op || ["extract","follow","paginate","scroll_more"].includes(input.op));
  const previous=session.observer;
  if(auto || previous?.agentId!==input.observer?.agentId || previous?.roomId!==input.observer?.roomId){
    await stopLive(session);
  }
  session.observer=input.observer;
  session.automatic=auto;
  try {
    const value=await perform(input,root,session,fixture);
    if(auto && session.page){
      const page=session.page;
      await stopLive(session);
      const data=value.screenshotBase64 || await page.screenshot({type:"jpeg",quality:78,timeout:2500})
        .then(bytes=>bytes.length<=MAX && bytes.toString("base64")).catch(()=>null);
      if(data)publish(session,page,data,{},true);
    }
    return value;
  } finally {
    if(auto)await stopLive(session);
  }
}
async function perform(input,root,session,fixture) {
  if(input.op==="snapshot")return snapshot(session);
  if(input.op==="manual"){
    if(!session.page)throw Error("Browser session has not navigated");
    if(session.ctx.pages().length>=8)throw Error("Browser tab limit reached");
    await runInSession(
      {url:session.page.url(),steps:[{op:"manual"},{op:"read"}]},
      root,
      session,
      fixture
    );
    return snapshot(session);
  }
  if(input.op==="switch_tab"||input.op==="close_tab"){
    const index=input.index;
    if(!Number.isInteger(index)||index<0||index>=session.ctx.pages().length)throw Error("Unknown tab");
    const page=session.ctx.pages()[index];
    if(input.op==="switch_tab"){
      session.page=page;
      await page.bringToFront();
      return snapshot(session);
    }
    const wasActive=session.page===page;
    await page.close();
    const pages=session.ctx.pages();
    if(wasActive)session.page=pages.at(-1)||null;
    return session.page?snapshot(session):{closed:true};
  }
  if(input.op==="navigate"){
    session.allowed.add(validateOrigin(input.url,fixture));
    if(!session.page)session.page=await session.ctx.newPage();
    await session.page.goto(input.url,{waitUntil:"domcontentloaded"});
    await settle(session.page);
    return snapshot(session);
  }
  if(input.op==="extract"||input.op==="follow"){
    session.allowed.add(validateOrigin(input.url,fixture));
    if(!session.page)session.page=await session.ctx.newPage();
    await session.page.goto(input.url,{waitUntil:"domcontentloaded",timeout:20000});
    await watchPage(session);
    await settle(session.page);
    return extractCurrent(session);
  }
  if(input.op==="live_start"){
    if(!session.page)throw Error("Browser session has not navigated");
    await startLive(session);
    return snapshot(session);
  }
  if(input.op==="pointer"){
    if(!session.page)throw Error("Browser session has not navigated");
    const page=session.page;
    const x=Number(input.x), y=Number(input.y);
    if(!Number.isFinite(x)||!Number.isFinite(y))throw Error("Invalid pointer");
    if(input.kind==="move") await page.mouse.move(x,y);
    else if(input.kind==="down") await page.mouse.down();
    else if(input.kind==="up") await page.mouse.up();
    else if(input.kind==="wheel") await page.mouse.wheel(Number(input.deltaX)||0, Number(input.deltaY)||0);
    else await page.mouse.click(x,y);
    return snapshot(session);
  }
  if(input.op==="keydown"){
    if(!session.page)throw Error("Browser session has not navigated");
    if(typeof input.key!=="string"||input.key.length>32)throw Error("Invalid key");
    if(input.key.length===1) await session.page.keyboard.type(input.key);
    else await session.page.keyboard.press(input.key);
    return snapshot(session);
  }
  if(["click","click_at","fill","type","press","back","reload"].includes(input.op)){
    if(!session.page)throw Error("Browser session has not navigated");
    const page=session.page;
    if(input.op==="click"){
      if(!input.selector)throw Error("A CSS selector is required to click");
      await page.locator(input.selector).click();
    } else if(input.op==="click_at"){
      const x=Number(input.x), y=Number(input.y);
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>4000||y>4000)throw Error("Invalid click coordinates");
      await page.mouse.click(x,y);
    } else if(input.op==="fill"||input.op==="type"){
      if(!input.selector)throw Error("A CSS selector is required to type");
      if(typeof input.value!=="string"||input.value.length>2000)throw Error("Invalid text");
      const field=page.locator(input.selector);
      if(await field.evaluate(e=>e.type==="password"||e.autocomplete==="one-time-code"))throw Error("Manual sign-in required");
      await field.fill(input.value);
    } else if(input.op==="press"){
      if(typeof input.key!=="string"||input.key.length>32)throw Error("Invalid key");
      await page.keyboard.press(input.key);
    } else if(input.op==="back"){
      await page.goBack({waitUntil:"domcontentloaded"}).catch(()=>{});
    } else if(input.op==="reload"){
      await page.reload({waitUntil:"domcontentloaded"});
    } else if(input.op==="scroll"){
      const dy=Number(input.deltaY);
      await page.mouse.wheel(0, Number.isFinite(dy)?Math.max(-2000,Math.min(2000,dy)):600);
    }
    return snapshot(session);
  }
  if(input.op==="paginate"){
    if(!session.page)throw Error("Browser session has not navigated");
    const selector=safeSelector(input.selector,"a[rel='next'], a.pagination-next, .pagination__next, a[aria-label='Next'], a[aria-label='Next page']");
    const next=session.page.locator(selector).first();
    if(await next.count()===0)throw Error("No next page");
    const href=await next.getAttribute("href");
    if(href){
      const absolute=new URL(href,session.page.url()).href;
      session.allowed.add(validateOrigin(absolute,fixture));
    }
    await next.click();
    await settle(session.page);
    session.allowed.add(validateOrigin(session.page.url(),fixture));
    return extractCurrent(session);
  }
  if(input.op==="scroll"){
    if(!session.page)throw Error("Browser session has not navigated");
    if(input.deltaY!==undefined && input.deltaY!==null && Number.isFinite(Number(input.deltaY))){
      // Driven by the live panel: a wheel tick in the direction the user moved.
      const dy=Math.max(-2000,Math.min(2000,Number(input.deltaY)));
      await session.page.mouse.wheel(0,dy);
    } else {
      // Driven by an agent: whole viewport steps that load more content.
      const steps=Math.min(Math.max(Number(input.steps)||3,1),8);
      for(let i=0;i<steps;i++){
        await session.page.evaluate(()=>window.scrollBy(0,window.innerHeight));
        await session.page.waitForTimeout(180);
      }
    }
    await settle(session.page);
    return extractCurrent(session);
  }
  return runInSession(input,root,session,fixture);
}
async function closeSessions() {
  await Promise.all([...sessions.values()].map(s=>s.browser.close().catch(()=>{})));
  sessions.clear();
}
async function pdf({file,text},root){
  if(!file.endsWith(".pdf") || !text.trim()) throw Error("Expected PDF and text");
  const browser=await launchBrowser();
  try{
    const page=await browser.newPage();
    await page.setContent('<style>body{font:12pt/1.55 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;color:#31294b}</style><body></body>');
    await page.locator("body").evaluate((body,t)=>{body.textContent=t},text);
    const bytes=await page.pdf({format:"A4",margin:{top:"20mm",bottom:"20mm",left:"20mm",right:"20mm"}});
    if(!bytes.toString("ascii",0,5).startsWith("%PDF-") || !bytes.subarray(-32).includes("%%EOF"))throw Error("Invalid PDF");
    return write(root,file,bytes);
  }finally{await browser.close()}
}
module.exports={run,pdf,runPersistent,closeSessions};
if(require.main===module){
  const root=process.argv[2];
  const fixture=process.env.NUBI_BROWSER_FIXTURE==="1";
  let pending=Promise.resolve();
  const readline=require("node:readline").createInterface({input:process.stdin,crlfDelay:Infinity});
  readline.on("line",line=>{
    pending=pending.then(async()=>{
      try{
        const value=await runPersistent(JSON.parse(line),root,fixture);
        process.stdout.write(JSON.stringify(value)+"\n");
      }catch(error){
        process.stdout.write(JSON.stringify({error:String(error&&error.message||error).slice(0,400)})+"\n");
      }
    });
  });
  readline.on("close",()=>{pending.finally(closeSessions);});
}
