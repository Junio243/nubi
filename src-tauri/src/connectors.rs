// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0
//! Read-only connectors. Credentials stay behind the gateway, even on HTTP failure.
use crate::{models::*, orchestrator::NubiCore};
use serde_json::{json, Value};
use std::time::Duration;

pub const SERVICES: &[&str] = &[
    "gmail_labels",
    "calendar_next",
    "drive",
    "telegram_identity",
    "discord_identity",
];

pub fn key(service: &str) -> NubiResult<String> {
    if !SERVICES.contains(&service) {
        return Err(NubiError::Validation("Unknown connector".into()));
    }
    Ok(format!("connector:{service}"))
}

pub async fn read(core: &NubiCore, service: &str) -> NubiResult<Value> {
    let secret = crate::google::access(core, service).await?;
    let fail = || NubiError::Provider(format!("{service} unavailable or invalid response"));
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| fail())?;
    let req = match service {
        "gmail_labels" => client
            .get("https://gmail.googleapis.com/gmail/v1/users/me/labels")
            .bearer_auth(&secret)
            .query(&[("fields", "labels(name)")]),
        "drive" => client
            .get("https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)")
            .bearer_auth(&secret),
        "calendar_next" => client
            .get("https://www.googleapis.com/calendar/v3/calendars/primary/events")
            .bearer_auth(&secret)
            .query(&[
                ("timeMin", chrono::Utc::now().to_rfc3339().as_str()),
                ("maxResults", "5"),
                ("singleEvents", "true"),
                ("orderBy", "startTime"),
                ("fields", "items(summary,start,end)"),
            ]),
        "telegram_identity"
            if secret
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b":_-".contains(&b)) =>
        {
            client.get(format!("https://api.telegram.org/bot{secret}/getMe"))
        }
        "discord_identity" => client
            .get("https://discord.com/api/v10/users/@me")
            .header("Authorization", format!("Bot {secret}")),
        _ => return Err(fail()),
    };
    // Never propagate reqwest errors with URL, headers or server body to chat or logs.
    let response = req.send().await.map_err(|_| fail())?;
    if !response.status().is_success() {
        return Err(NubiError::Provider(format!(
            "{service} HTTP {}",
            response.status().as_u16()
        )));
    }
    let v: Value = response.json().await.map_err(|_| fail())?;
    match service {
        "drive" if v["files"].is_array() => Ok(json!(v["files"])),
        "gmail_labels" if v["labels"].is_array() => Ok(json!(v["labels"])),
        "calendar_next" if v["items"].is_array() => Ok(json!(v["items"])),
        "telegram_identity" if v["ok"] == true && v["result"]["username"].is_string() => {
            Ok(json!(v["result"]["username"]))
        }
        "discord_identity" if v["username"].is_string() => Ok(json!(v["username"])),
        _ => Err(fail()),
    }
}
