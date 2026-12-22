// SPDX-License-Identifier: Apache-2.0
//! Narrow, fixed-host API operations. The model supplies data, never credentials or request URLs.
use crate::{models::*, orchestrator::NubiCore};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, RequestBuilder};
use serde_json::{json, Value};
use std::time::Duration;

pub const OPS:&[(&str,&str,&str)]=&[
 ("gmail","gmail_labels","op: search(query), read(id), label(id,label), draft/send(to,subject,text), reply(to,subject,text,thread,message_id)"),
 ("calendar","calendar_next","op: create/update(id if update,title,start,end RFC3339,minutes before reminder)"),
 ("drive","drive","op: search(query), read(id), create(title,text), move(id,folder,previous)"),
 ("github","github_action","repo=owner/name; op: repo, commits, actions, file(path), pull(id), issue(title,text), close(id), branch(branch,sha), pr(title,text,branch,base)"),
 ("telegram","telegram_identity","op: receive(offset decimal), send(chat,text)"),
 ("discord","discord_identity","op: read(channel), send(channel,text)")
];
fn invalid() -> NubiError {
    NubiError::Validation("Invalid connector operation or arguments".into())
}
fn field<'a>(v: &'a Value, k: &str) -> NubiResult<&'a str> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 12000)
        .ok_or_else(invalid)
}
fn segment(s: &str) -> NubiResult<&str> {
    if s.len() > 180
        || s.is_empty()
        || s.contains("..")
        || s == "."
        || !s
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    {
        return Err(invalid());
    }
    Ok(s)
}
fn build(client: &Client, service: &str, v: &Value, token: &str) -> NubiResult<RequestBuilder> {
    let op = field(v, "op")?;
    let get = |k| field(v, k);
    let id = |k| segment(get(k)?);
    let text = || get("text");
    let gmail = "https://gmail.googleapis.com/gmail/v1/users/me";
    let drive = "https://www.googleapis.com/drive/v3/files";
    let calendar = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
    let request = match (service, op) {
        ("gmail", "search") => client
            .get(format!("{gmail}/messages"))
            .query(&[("q", get("query")?), ("maxResults", "10")]),
        ("gmail", "read") => client
            .get(format!("{gmail}/messages/{}", id("id")?))
            .query(&[("format", "full")]),
        ("gmail", "label") => client
            .post(format!("{gmail}/messages/{}/modify", id("id")?))
            .json(&json!({"addLabelIds":[id("label")?]})),
        ("gmail", "draft" | "reply" | "send") => {
            let to = get("to")?;
            let subject = get("subject")?;
            if !to.contains('@')
                || to.contains([',', ';', '\r', '\n'])
                || subject.contains(['\r', '\n'])
            {
                return Err(invalid());
            }
            let mut headers=format!("To: {to}\r\nSubject: {subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n");
            if op == "reply" {
                let mid = get("message_id")?;
                if mid.contains(['\r', '\n']) {
                    return Err(invalid());
                }
                headers += &format!("In-Reply-To: {mid}\r\nReferences: {mid}\r\n");
            }
            let mut msg = json!({"raw":URL_SAFE_NO_PAD.encode(format!("{headers}\r\n{}",text()?))});
            if op == "reply" {
                msg["threadId"] = json!(id("thread")?)
            }
            if op == "draft" {
                client
                    .post(format!("{gmail}/drafts"))
                    .json(&json!({"message":msg}))
            } else {
                client.post(format!("{gmail}/messages/send")).json(&msg)
            }
        }
        ("calendar", "create" | "update") => {
            let start =
                chrono::DateTime::parse_from_rfc3339(get("start")?).map_err(|_| invalid())?;
            let end = chrono::DateTime::parse_from_rfc3339(get("end")?).map_err(|_| invalid())?;
            let minutes = v["minutes"]
                .as_u64()
                .filter(|m| *m <= 40320)
                .ok_or_else(invalid)?;
            if end <= start {
                return Err(invalid());
            }
            let r = if op == "create" {
                client.post(calendar)
            } else {
                client.patch(format!("{calendar}/{}", id("id")?))
            };
            r.json(&json!({"summary":get("title")?,"start":{"dateTime":start},"end":{"dateTime":end},"reminders":{"useDefault":false,"overrides":[{"method":"popup","minutes":minutes}]}}))
        }
        ("drive", "search") => client.get(drive).query(&[
            ("q", get("query")?),
            ("fields", "files(id,name,mimeType,parents)"),
        ]),
        ("drive", "read") => client
            .get(format!("{drive}/{}", id("id")?))
            .query(&[("alt", "media")]),
        ("drive", "create") => {
            let boundary = uuid::Uuid::new_v4().to_string();
            let meta = json!({"name":get("title")?,"mimeType":"text/plain"});
            client.post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
 .header("Content-Type",format!("multipart/related; boundary={boundary}"))
 .body(format!("--{boundary}\r\nContent-Type: application/json\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: text/plain\r\n\r\n{}\r\n--{boundary}--\r\n",text()?))
        }
        ("drive", "move") => client
            .patch(format!("{drive}/{}", id("id")?))
            .query(&[
                ("addParents", id("folder")?),
                ("removeParents", id("previous")?),
            ])
            .json(&json!({})),
        ("github", _) => {
            let (owner, repo) = get("repo")?.split_once('/').ok_or_else(invalid)?;
            let base = format!(
                "https://api.github.com/repos/{}/{}",
                segment(owner)?,
                segment(repo)?
            );
            match op{
 "repo"=>client.get(base),
 "commits"=>client.get(format!("{base}/commits?per_page=5")),
 "actions"=>client.get(format!("{base}/actions/runs?per_page=5")),
 "file"=>{let path=get("path")?; for s in path.split('/'){segment(s)?;}client.get(format!("{base}/contents/{path}")).header("Accept","application/vnd.github.raw+json")},
 "pull"=>client.get(format!("{base}/pulls/{}",id("id")?)),
 "issue"=>client.post(format!("{base}/issues")).json(&json!({"title":get("title")?,"body":text()?})),
 "close"=>client.patch(format!("{base}/issues/{}",id("id")?)).json(&json!({"state":"closed"})),
 "branch"=>client.post(format!("{base}/git/refs")).json(&json!({"ref":format!("refs/heads/{}",get("branch")?),"sha":id("sha")?})),
 "pr"=>client.post(format!("{base}/pulls")).json(&json!({"title":get("title")?,"head":get("branch")?,"base":get("base")?,"body":text()?,"draft":true})),
 _=>return Err(invalid())
 }
        }
        ("telegram", _)
            if !token.is_empty()
                && token
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b":_-".contains(&c)) =>
        {
            let base = format!("https://api.telegram.org/bot{token}");
            return Ok(match op{
 "receive"=>client.post(format!("{base}/getUpdates")).json(&json!({"offset":v["offset"].as_u64().ok_or_else(invalid)?,"limit":10,"allowed_updates":["message"]})),
 "send"=>client.post(format!("{base}/sendMessage")).json(&json!({"chat_id":get("chat")?,"text":text()?})),
 _=>return Err(invalid())
 });
        }
        ("discord", _) => {
            let url = format!(
                "https://discord.com/api/v10/channels/{}/messages",
                id("channel")?
            );
            let req = match op {
                "read" => client.get(url).query(&[("limit", 10)]),
                "send" => client
                    .post(url)
                    .json(&json!({"content":text()?,"allowed_mentions":{"parse":[]}})),
                _ => return Err(invalid()),
            };
            return Ok(req.header("Authorization", format!("Bot {token}")));
        }
        _ => return Err(invalid()),
    };
    Ok(if token.is_empty() {
        request
    } else {
        request.bearer_auth(token)
    })
}
pub async fn call(core: &NubiCore, name: &str, args: &Value) -> NubiResult<String> {
    let (_, key, _) = OPS
        .iter()
        .find(|(n, _, _)| *n == name)
        .ok_or_else(invalid)?;
    let token = if name == "github" {
        let tok = core.vault.get_secret("github:pat")?.unwrap_or_default();
        if tok.is_empty()
            && matches!(
                args["op"].as_str(),
                Some("issue" | "close" | "branch" | "pr")
            )
        {
            return Err(NubiError::Validation("Disconnected: GitHub".into()));
        }
        tok
    } else {
        crate::google::access(core, key).await?
    };
    let client = Client::builder()
        .user_agent("Nubi-Alxia")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()?;
    execute(
        build(&client, name, args, &token)?,
        name,
        field(args, "op")?,
    )
    .await
}
async fn execute(req: RequestBuilder, name: &str, op: &str) -> NubiResult<String> {
    let fail = || {
        NubiError::Provider(format!(
            "{name} unavailable. Check account and permissions before retrying."
        ))
    };
    let mut res = req.send().await.map_err(|_| fail())?;
    if !res.status().is_success() {
        return Err(NubiError::Provider(format!(
            "{name} HTTP {}",
            res.status().as_u16()
        )));
    }
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| fail())? {
        if data.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err(fail());
        }
        data.extend_from_slice(&chunk)
    }
    let raw = String::from_utf8(data).map_err(|_| fail())?;
    if (name == "github" && op == "file") || (name == "drive" && op == "read") {
        return Ok(raw);
    }
    let v: Value = serde_json::from_str(&raw).map_err(|_| fail())?;
    if v.is_null() || v.get("error").is_some() || (name == "telegram" && v["ok"] != true) {
        return Err(fail());
    }
    if name == "gmail" && op == "read" {
        let payload = &v["payload"];
        let encoded = payload["body"]["data"].as_str().or_else(|| {
            payload["parts"]
                .as_array()?
                .iter()
                .find(|p| p["mimeType"] == "text/plain")?["body"]["data"]
                .as_str()
        });
        let body = encoded
            .and_then(|s| URL_SAFE_NO_PAD.decode(s.trim_end_matches('=')).ok())
            .and_then(|b| String::from_utf8(b).ok());
        return Ok(json!({"thread":v["threadId"],"snippet":v["snippet"],"text":body}).to_string());
    }
    if name == "github" && op == "actions" {
        return Ok(json!(v["workflow_runs"]
            .as_array()
            .ok_or_else(fail)?
            .iter()
            .map(|r| json!([
                r["id"],
                r["name"],
                r["status"],
                r["conclusion"],
                r["html_url"]
            ]))
            .collect::<Vec<_>>())
        .to_string());
    }
    Ok(raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn connectors_against_loopback_only() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let router = axum::Router::new().fallback(|| async {
            axum::Json(json!({"ok":true,"id":"42","result":{"message_id":42}}))
        });
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = Client::new();
        for (service, args, host) in [
            (
                "gmail",
                json!({"op":"draft","to":"test@example.org","subject":"Draft","text":"abc"}),
                "gmail.googleapis.com",
            ),
            (
                "calendar",
                json!({"op":"create","title":"Test","start":"2026-12-23T13:00:00Z","end":"2026-12-23T14:00:00Z","minutes":30}),
                "www.googleapis.com",
            ),
            (
                "drive",
                json!({"op":"create","title":"note.txt","text":"abc"}),
                "www.googleapis.com",
            ),
            (
                "discord",
                json!({"op":"send","channel":"42","text":"abc"}),
                "discord.com",
            ),
            (
                "telegram",
                json!({"op":"send","chat":"42","text":"abc"}),
                "api.telegram.org",
            ),
        ] {
            let mut request = build(&client, service, &args, "fixture")
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(request.url().host_str(), Some(host));
            assert!(request.body().is_some());
            let path = request.url().path().to_string();
            *request.url_mut() = reqwest::Url::parse(&format!("{url}{path}")).unwrap();
            let result = execute(
                RequestBuilder::from_parts(client.clone(), request),
                service,
                "send",
            )
            .await
            .unwrap();
            assert!(result.contains("42"))
        }
        server.abort();
        assert!(build(
            &client,
            "github",
            &json!({"repo":"org/../x","op":"repo"}),
            ""
        )
        .is_err());
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().into()).unwrap();
        assert!(call(&core, "drive", &json!({"op":"search","query":"a"}))
            .await
            .unwrap_err()
            .to_string()
            .contains("Disconnected"));
    }
    #[tokio::test]
    #[ignore = "Real GitHub read, run explicitly on CI"]
    async fn public_github() {
        let client = Client::builder()
            .user_agent("Nubi-Alxia-acceptance")
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap();
        let token = std::env::var("NUBI_CI_PUBLIC_READ").unwrap_or_default();
        let request = build(
            &client,
            "github",
            &json!({"op":"repo","repo":"Junio243/nubi"}),
            &token,
        )
        .unwrap();
        let body = execute(request, "github", "repo").await.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap()["full_name"],
            "Junio243/nubi"
        );
    }
}
