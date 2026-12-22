// SPDX-License-Identifier: Apache-2.0
// No shell, user profile, script evaluation by the model, or persistent browser.
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require(fs.existsSync(path.join(__dirname,"playwright-core/index.js"))
  ? "./playwright-core/index.js" : "playwright-core");
const MAX = 8 * 1024 * 1024;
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
async function run({url,steps},root,fixture=false) {
  if(!Array.isArray(steps)||!steps.length||steps.length>20)throw Error("Invalid steps");
  function origin(value) {
    const u=new URL(value);
    if(u.username||u.password||!(u.protocol==="https:" || (fixture && u.hostname==="127.0.0.1" && u.protocol==="http:")))throw Error("Only HTTPS");
    return u.origin;
  }
  if(!["read","inspect","verify","download","screenshot"].includes(steps.at(-1).op))throw Error("Missing observation");
  if(steps.findLastIndex(s=>["click","search","upload","select","fill"].includes(s.op))>steps.findLastIndex(s=>s.op==="verify"))throw Error("Explicit verification required");
  const allowed=new Set([origin(url)]);
  for (const s of steps) if(s.op==="tab")allowed.add(origin(s.url));
  const browser=await chromium.launch({channel:fs.existsSync(chromium.executablePath())?undefined:"chrome",headless:fixture,chromiumSandbox:true});
  try {
    const ctx=await browser.newContext({serviceWorkers:"block",acceptDownloads:true});
    ctx.setDefaultTimeout(12000);
    await ctx.route("**/*",route=>{
      const request=route.request();
      const u=new URL(request.url());
      return allowed.has(u.origin) && !u.username && !u.password ? route.continue():route.abort();
    });
    await ctx.routeWebSocket("**/*",ws=>ws.close());
    let page=await ctx.newPage();
    await page.goto(url,{waitUntil:"domcontentloaded"});
    const observations=[], files=[];
    for(const s of steps){
      const el=()=>page.locator(s.selector);
      switch(s.op){
        case "tab": page=await ctx.newPage(); await page.goto(s.url,{waitUntil:"domcontentloaded"}); break;
        case "switch": page=ctx.pages()[s.index]; await page.bringToFront();break;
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
          // The user closes this separate, local tab to hand control back.
          const resume=await ctx.newPage();
          await resume.setContent("<title>Nubi · Continue</title><h1>Nubi</h1><p>Use the other tab to sign in. Close this tab when ready.</p><p>Entre na outra aba. Feche esta aba para continuar.</p>");
          const done=resume.waitForEvent("close",{timeout:120000});
          await page.bringToFront();await done;break;
        }
        default: throw Error("Unsupported operation");
      }
    }
    if(!["read","inspect","verify","download","screenshot"].includes(steps.at(-1).op))throw Error("Missing observation");
    return {source:page.url().split(/[?#]/)[0],title:await page.title(),observations,files};
  }finally{await browser.close()}
}
async function pdf({file,text},root){
  if(!file.endsWith(".pdf") || !text.trim()) throw Error("Expected PDF and text");
  const browser=await chromium.launch({channel:fs.existsSync(chromium.executablePath())?undefined:"chrome",headless:true,chromiumSandbox:true});
  try{
    const page=await browser.newPage();
    await page.setContent('<style>body{font:12pt/1.55 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;color:#31294b}</style><body></body>');
    await page.locator("body").evaluate((body,t)=>{body.textContent=t},text);
    const bytes=await page.pdf({format:"A4",margin:{top:"20mm",bottom:"20mm",left:"20mm",right:"20mm"}});
    if(!bytes.toString("ascii",0,5).startsWith("%PDF-") || !bytes.subarray(-32).includes("%%EOF"))throw Error("Invalid PDF");
    return write(root,file,bytes);
  }finally{await browser.close()}
}
module.exports={run,pdf};
if(require.main===module){
  const input=fs.readFileSync(0,"utf8");
  const args=JSON.parse(input);
  (args.pdf ? pdf(args.pdf,process.argv[2]) : run(args,process.argv[2])).then(value=>process.stdout.write(JSON.stringify(value))).catch(()=>{process.exitCode=1;});
}
