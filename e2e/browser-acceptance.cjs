// SPDX-License-Identifier: Apache-2.0
const test=require("node:test"),assert=require("node:assert/strict");
const {run,pdf}=require("../src-tauri/browser/worker.cjs");
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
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
 const url="http://127.0.0.1:"+server.address().port;
 fs.writeFileSync(path.join(root,"note.txt"),"data");
 await assert.rejects(run({url,steps:[{op:"verify",value:"Go"},{op:"click",selector:"button"},{op:"read"}]},root,true),/Explicit verification/);
 await assert.rejects(run({url,steps:[{op:"search",selector:"#secret",value:"x"},{op:"verify",selector:"body",value:"Go"}]},root,true),/Manual sign-in/);
 const r=await run({url,steps:[
  {op:"fill",selector:"#q",value:"Nubi"},{op:"select",selector:"#kind",value:"Two"},
  {op:"upload",selector:"#upload",file:"note.txt"},{op:"click",selector:"button"},
  {op:"verify",selector:"output",value:"NubiTwonote.txt"},{op:"tab",url},{op:"switch",index:0},
  {op:"download",selector:"a",file:"report.txt"},{op:"screenshot",file:"screen.png"},{op:"read",selector:"output"}
 ]},root,true);
 assert.equal(r.observations.at(-1),"NubiTwonote.txt");
 assert.equal(fs.readFileSync(path.join(root,"report.txt"),"utf8"),"receipt");
 assert.equal(fs.readFileSync(path.join(root,"screen.png")).subarray(1,4).toString(),"PNG");
});
