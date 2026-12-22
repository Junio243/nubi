// SPDX-License-Identifier: Apache-2.0
//! Installed app PKCE. Only a transient loopback listener receives the code.
use crate::{models::*, orchestrator::NubiCore, security::constant_time_eq};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn invalid() -> NubiError {
    NubiError::Provider("Google OAuth unavailable. Reconnect the account in Workspace.".into())
}
fn nonce() -> String {
    let mut b = [0; 32];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
fn scope(name: &str) -> NubiResult<&'static str> {
    match name {
        "gmail_labels" => Ok("https://www.googleapis.com/auth/gmail.modify"),
        "calendar_next" => Ok("https://www.googleapis.com/auth/calendar.events"),
        "drive" => Ok("https://www.googleapis.com/auth/drive.file"),
        _ => Err(invalid()),
    }
}
async fn exchange(fields: &[(&str, &str)]) -> NubiResult<Value> {
    let c = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| invalid())?;
    let data: Value = c
        .post("https://oauth2.googleapis.com/token")
        .form(fields)
        .send()
        .await
        .map_err(|_| invalid())?
        .error_for_status()
        .map_err(|_| invalid())?
        .json()
        .await
        .map_err(|_| invalid())?;
    if !data["access_token"].is_string() {
        return Err(invalid());
    }
    Ok(data)
}

pub async fn begin(core: NubiCore, name: String, id: String, secret: String) -> NubiResult<String> {
    if !id.ends_with(".apps.googleusercontent.com") || id.len() > 300 || secret.len() > 300 {
        return Err(invalid());
    }
    let grant = scope(&name)?;
    let socket = TcpListener::bind("127.0.0.1:0").await?;
    let redirect = format!("http://{}/callback", socket.local_addr()?);
    let verifier = nonce();
    let state = nonce();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut uri = reqwest::Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|_| invalid())?;
    uri.query_pairs_mut().extend_pairs([
        ("client_id", id.as_str()),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("scope", grant),
        ("access_type", "offline"),
        ("prompt", "consent"),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("state", &state),
    ]);
    tokio::spawn(async move {
        let authorize = async {
            let (mut stream, _) = socket.accept().await?;
            let mut bytes = [0; 8192];
            let mut len = 0;
            while len < bytes.len() {
                let n = stream.read(&mut bytes[len..]).await?;
                if n == 0 {
                    break;
                }
                len += n;
                if bytes[..len].windows(4).any(|v| v == b"\r\n\r\n") {
                    break;
                }
            }
            let raw = std::str::from_utf8(&bytes[..len]).map_err(|_| invalid())?;
            let target = raw
                .strip_prefix("GET /callback?")
                .and_then(|v| v.split_once(' '))
                .ok_or_else(invalid)?
                .0;
            let params: reqwest::Url =
                reqwest::Url::parse(&format!("{redirect}?{target}")).map_err(|_| invalid())?;
            let query = |k: &str| {
                params
                    .query_pairs()
                    .find(|(key, _)| key == k)
                    .map(|(_, v)| v.into_owned())
                    .ok_or_else(invalid)
            };
            if !constant_time_eq(&state, &query("state")?) {
                return Err(invalid());
            }
            let code = query("code")?;
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Nubi to check the result.").await?;
            drop(stream);
            let data = exchange(&[
                ("client_id", &id),
                ("client_secret", &secret),
                ("code", &code),
                ("redirect_uri", &redirect),
                ("code_verifier", &verifier),
                ("grant_type", "authorization_code"),
            ])
            .await?;
            let refresh = data["refresh_token"].as_str().ok_or_else(invalid)?;
            core.vault.set_secret(
                &format!("oauth:{name}"),
                &json!([id, secret, refresh]).to_string(),
            )?;
            save(&core, &name, &data)
        };
        let ok = matches!(
            tokio::time::timeout(Duration::from_secs(180), authorize).await,
            Ok(Ok(_))
        );
        core.emit_event("connector.oauth", json!({"name":name,"ok":ok}));
    });
    Ok(uri.to_string())
}
fn save(core: &NubiCore, name: &str, v: &Value) -> NubiResult<String> {
    let access = v["access_token"].as_str().ok_or_else(invalid)?;
    core.vault
        .set_secret(&crate::connectors::key(name)?, access)?;
    let expires = chrono::Utc::now().timestamp() + v["expires_in"].as_i64().unwrap_or(3600) - 90;
    core.db
        .set_setting(&format!("expires:{name}"), &expires.to_string())?;
    Ok(access.into())
}
pub async fn access(core: &NubiCore, name: &str) -> NubiResult<String> {
    let key = crate::connectors::key(name)?;
    let expiry = core
        .db
        .get_setting(&format!("expires:{name}"))?
        .and_then(|s| s.parse::<i64>().ok());
    if expiry.is_some_and(|e| e <= chrono::Utc::now().timestamp()) {
        if let Some(bundle) = core.vault.get_secret(&format!("oauth:{name}"))? {
            let [id, secret, refresh]: [String; 3] =
                serde_json::from_str(&bundle).map_err(|_| invalid())?;
            let v = exchange(&[
                ("client_id", &id),
                ("client_secret", &secret),
                ("refresh_token", &refresh),
                ("grant_type", "refresh_token"),
            ])
            .await?;
            return save(core, name, &v);
        }
    }
    core.vault
        .get_secret(&key)?
        .ok_or_else(|| NubiError::Validation(format!("Disconnected: {name}")))
}
