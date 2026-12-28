// SPDX-License-Identifier: Apache-2.0
const test=require("node:test"),assert=require("node:assert/strict");
const {run,pdf,runPersistent,closeSessions}=require("../src-tauri/browser/worker.cjs");
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawn}=require("node:child_process");

test("dynamic local page, form, two tabs, file picker, download and screenshot",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"nubi-browser-"));
 const result=await pdf({file:"report.pdf",text:"Relatório Nubi\nAções verificadas"},root);
 assert.ok(result.bytes>500);
 assert.ok(fs.readFileSync(path.join(root,"report.pdf")).includes("%PDF-"));
 const server=http.createServer((_,res)=>{
  res.setHeader("Content-Type","text/html");
  res.end(`<input type=password id=secret><input id=q><select id=kind><option>One</option><option>Two</option></select>
 <input type=file id=upload><button onclick="setTimeout(()=>document.querySelector('output').textContent=q.value+kind.value+upload.files[0].name,50)">Go</button>
 <output></output><a download="report.txt" href="data:text/plain,receipt">Download</a>`);
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 t.after(()=>server.close());
 t.after(()=>closeSessions());
 const url="http://127.0.0.1:"+server.address().port;
 fs.writeFileSync(path.join(root,"note.txt"),"data");
 await assert.rejects(run({url,steps:[{op:"verify",value:"Go"},{op:"click",selector:"button"},{op:"read"}]},root,true),/Explicit verification/);
 await assert.rejects(run({url,steps:[{op:"search",selector:"#secret",value:"x"},{op:"verify",selector:"body",value:"Go"}]},root,true),/Manual sign-in/);
 const resultPage=await run({url,steps:[
  {op:"fill",selector:"#q",value:"Nubi"},{op:"select",selector:"#kind",value:"Two"},
  {op:"upload",selector:"#upload",file:"note.txt"},{op:"click",selector:"button"},
  {op:"verify",selector:"output",value:"NubiTwonote.txt"},{op:"tab",url},{op:"switch",index:0},
  {op:"download",selector:"a",file:"report.txt"},{op:"screenshot",file:"screen.png"},{op:"read",selector:"output"}
 ]},root,true);
 assert.equal(resultPage.observations.at(-1),"NubiTwonote.txt");
 assert.equal(fs.readFileSync(path.join(root,"report.txt"),"utf8"),"receipt");
 assert.equal(fs.readFileSync(path.join(root,"screen.png")).subarray(1,4).toString(),"PNG");
 await runPersistent({op:"navigate",url},root,true);
 const extracted=await runPersistent({op:"extract",url},root,true);
 assert.ok(extracted.html.includes("NubiTwonote.txt")||extracted.html.includes("Go"));
 const scrolled=await runPersistent({op:"scroll",steps:1},root,true);
 assert.ok(scrolled.html.includes("<html")||scrolled.html.includes("Go"));
 await runPersistent({url,steps:[
  {op:"fill",selector:"#q",value:"Persistent"},
  {op:"select",selector:"#kind",value:"Two"},
  {op:"upload",selector:"#upload",file:"note.txt"},
  {op:"click",selector:"button"},
  {op:"verify",selector:"output",value:"PersistentTwonote.txt"},
  {op:"read",selector:"output"}
 ]},root,true);
 const live=await runPersistent({op:"snapshot"},root,true);
 assert.ok(live.observations[0].includes("PersistentTwonote.txt"));
 assert.ok(Buffer.from(live.screenshotBase64,"base64").subarray(0,2).equals(Buffer.from([0xff,0xd8])));
 assert.equal(live.screenshotMimeType,"image/jpeg");
 assert.equal(live.tabs.length,1);
 await runPersistent({url,steps:[{op:"tab",url},{op:"read"}]},root,true);
 const openedTabs=await runPersistent({op:"snapshot"},root,true);
 assert.equal(openedTabs.tabs.length,2);
 assert.equal(openedTabs.activeTab,1);
 const switched=await runPersistent({op:"switch_tab",index:0},root,true);
 assert.equal(switched.activeTab,0);
 const closed=await runPersistent({op:"close_tab",index:1},root,true);
 assert.equal(closed.tabs.length,1);
 await assert.rejects(runPersistent({op:"switch_tab",index:1},root,true),/Unknown tab/);
 const extraTabs=Array.from({length:8},()=>({op:"tab",url}));
 await assert.rejects(runPersistent({url,steps:[...extraTabs,{op:"read"}]},root,true),/tab limit/i);
});

test("persistent browser worker keeps one session over its JSON-lines process protocol",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"nubi-browser-worker-"));
 const server=http.createServer((_,res)=>{
  res.setHeader("Content-Type","text/html");
  res.end(`<input id=q><button onclick="document.querySelector('output').textContent=q.value">Go</button><output></output>`);
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 t.after(()=>server.close());
 const worker=path.resolve(__dirname,"../src-tauri/browser/worker.cjs");
 const child=spawn(process.execPath,[worker,root],{
  env:{...process.env,NUBI_BROWSER_FIXTURE:"1"},
  stdio:["pipe","pipe","ignore"]
 });
 t.after(()=>{if(!child.killed)child.kill();});
 const lines=require("node:readline").createInterface({input:child.stdout});
 const responses=[];
 const waiters=[];
 lines.on("line",line=>{
  const resolve=waiters.shift();
  if(resolve)resolve(JSON.parse(line));else responses.push(JSON.parse(line));
 });
 const request=payload=>new Promise((resolve,reject)=>{
  const immediate=responses.shift();
  if(immediate)return resolve(immediate);
  waiters.push(resolve);
  child.stdin.write(JSON.stringify(payload)+"\n",error=>{if(error)reject(error);});
 });
 const url="http://127.0.0.1:"+server.address().port;
 const opened=await request({op:"navigate",url});
 assert.equal(opened.source,url+"/");
 const interacted=await request({url,steps:[
  {op:"fill",selector:"#q",value:"Shared"},
  {op:"click",selector:"button"},
  {op:"verify",selector:"output",value:"Shared"},
  {op:"read",selector:"output"}
 ]});
 assert.ok(interacted.observations.includes("Shared"));
 const snapshot=await request({op:"snapshot"});
 assert.ok(snapshot.observations[0].includes("Shared"));
 const extracted=await request({op:"extract",url});
 assert.ok(extracted.html.includes("Shared")||extracted.html.includes("Go"));
 child.stdin.end();
 await new Promise(resolve=>child.once("close",resolve));
});

test("follow, paginate and scroll stay on authorized pages",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"nubi-browser-nav-"));
 const server=http.createServer((req,res)=>{
  res.setHeader("Content-Type","text/html");
  if(req.url.startsWith("/page2")) res.end(`<main>Second page receipt</main><a rel="next" href="/page3">Next</a>`);
  else if(req.url.startsWith("/page3")) res.end(`<main>Third page receipt</main>`);
  else if(req.url.startsWith("/guide")) res.end(`<main>Guide receipt</main>`);
  else res.end(`<main>First page</main><a href="/guide">Guide</a><a rel="next" href="/page2">Next</a><div style="height:2400px">scroll room</div>`);
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 t.after(()=>server.close());
 t.after(()=>closeSessions());
 const origin="http://127.0.0.1:"+server.address().port;
 await runPersistent({op:"extract",url:origin+"/"},root,true);
 const followed=await runPersistent({op:"follow",url:origin+"/guide"},root,true);
 assert.ok(followed.html.includes("Guide receipt"));
 await runPersistent({op:"extract",url:origin+"/"},root,true);
 const paged=await runPersistent({op:"paginate"},root,true);
 assert.ok(paged.html.includes("Second page receipt"));
 const scrolled=await runPersistent({op:"scroll",steps:2},root,true);
 assert.ok(scrolled.html.includes("Second page receipt")||scrolled.html.includes("scroll"));
 await assert.rejects(runPersistent({op:"paginate",selector:"a;alert(1)"},root,true),/Invalid selector/);
 await assert.rejects(runPersistent({op:"follow",url:"https://127.0.0.1/"},root,false),/Only HTTPS|private|HTTPS/);
});

test("each room sees its own live read, final screenshot and HTTP status", {timeout:60000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"nubi-live-read-"));
 const server=http.createServer((req,res)=>{
  res.setHeader("Content-Type","text/html");
  if(req.url.split("?")[0]==="/missing")res.statusCode=404;
  res.end("<main>This is page "+req.url.split("?")[0]+"</main>");
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 t.after(()=>server.close());
 const worker=path.resolve(__dirname,"../src-tauri/browser/worker.cjs");
 const child=spawn(process.execPath,[worker,root],{stdio:["pipe","pipe","inherit"]});
 t.after(()=>{if(!child.killed)child.stdin.end();});
 const lines=require("node:readline").createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const origin="http://127.0.0.1:"+server.address().port;
 for(const [name,code] of [["one",200],["two",200],["missing",404]]){
  const observer={agentId:"same-agent",roomId:name};
  const url=origin+"/"+name;
  const payload=name==="one"?{op:"extract"}:{steps:[{op:"read"}]};
  child.stdin.write(JSON.stringify({...payload,observer,url:url+"?key=private#section"})+"\n");
  let frames=0, final=false;
  for(;;){
   const line=await lines.next();
   assert.equal(line.done,false);
   const value=JSON.parse(line.value);
   assert.equal(value.error,undefined);
   if(value.event!=="screencast"){
    assert.equal(value.status,code);
    assert.equal(value.source,url);
    assert.equal(value.observations[0],"This is page /"+name);
    if(name!=="one")assert.equal(value.read,true);
    assert.equal(final,true);
    if(name==="one")assert.ok(frames>1,"live frame before final capture");
    break;
   }
   assert.equal(value.agentId,observer.agentId);
   assert.equal(value.roomId,observer.roomId);
   assert.equal(value.url,url);
   assert.deepEqual(value.tabs,[url]);
   assert.ok(value.data.startsWith("/9j/"));
   frames++;
   final=value.final;
  }
 }
});
