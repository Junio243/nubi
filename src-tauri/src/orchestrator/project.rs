// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0
//! Real collaboration between agents.
//!
//! Every agent works inside its own confined workspace, so teammates cannot see each
//! other's files. Nothing is shared implicitly: the coordinator that delegated a task is
//! the only party that may move artifacts, it does so through confined reads/writes,
//! each transfer is audited, and the result is a single project folder in the
//! coordinator's workspace that is verified as a whole before the goal can finish.

use super::NubiCore;
use crate::models::{AgentProfile, NubiError, NubiResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

/// Largest text artifact moved between workspaces.
const MAX_ARTIFACT_BYTES: usize = 512 * 1024;
const MAX_ARTIFACTS_PER_GOAL: usize = 64;
const EXCERPT_CHARS: usize = 1_500;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Artifact {
    /// Path relative to the project folder.
    pub path: String,
    pub producer: String,
    pub task: String,
    pub bytes: usize,
    pub sha256: String,
}

/// Result of verifying a project folder as one integrated deliverable.
#[derive(Debug, PartialEq)]
pub(crate) struct ProjectReport {
    pub files: usize,
    pub references: usize,
    pub problems: Vec<String>,
}

impl ProjectReport {
    pub(crate) fn is_ok(&self) -> bool {
        self.problems.is_empty()
    }
}

/// Where the coordinator assembles the deliverable for a goal.
pub(crate) fn project_dir(goal_id: &str) -> String {
    let short: String = goal_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    format!("projects/{}", if short.is_empty() { "main" } else { &short })
}

/// Rejects anything that is not a plain relative path inside the project.
pub(crate) fn safe_relative(path: &str) -> NubiResult<String> {
    let normalized = path.trim().replace('\\', "/");
    let normalized = normalized.trim_start_matches("./");
    if normalized.is_empty()
        || normalized.starts_with('/')
        || normalized.contains(':')
        || normalized.split('/').any(|part| part.is_empty() || part == "..")
    {
        return Err(NubiError::Validation(format!(
            "Artifact path must be a plain relative path: {path}"
        )));
    }
    Ok(normalized.to_string())
}

fn is_local_reference(reference: &str) -> bool {
    let r = reference.trim();
    !(r.is_empty()
        || r.starts_with('#')
        || r.starts_with("//")
        || r.starts_with("http:")
        || r.starts_with("https:")
        || r.starts_with("mailto:")
        || r.starts_with("tel:")
        || r.starts_with("data:")
        || r.starts_with("javascript:"))
}

/// Extracts `href`/`src` attribute values from markup without a full HTML parser.
pub(crate) fn html_references(html: &str) -> Vec<String> {
    let lower = html.to_lowercase();
    let mut out = Vec::new();
    for attr in ["href=", "src="] {
        let mut from = 0;
        while let Some(pos) = lower[from..].find(attr) {
            let start = from + pos + attr.len();
            from = start;
            let rest = &html[start..];
            let Some(quote) = rest.chars().next().filter(|c| *c == '"' || *c == '\'') else {
                continue;
            };
            if let Some(end) = rest[1..].find(quote) {
                out.push(rest[1..1 + end].to_string());
            }
        }
    }
    out
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<std::path::PathBuf>, depth: usize) {
    if depth > 6 || out.len() > 400 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            collect_files(root, &path, out, depth + 1);
        } else if meta.is_file() {
            out.push(path);
        }
    }
}

/// Verifies that `root` is one coherent project: it has an entry point, no empty files,
/// and every local reference of every HTML page resolves to a file that exists.
pub(crate) fn verify_project(root: &Path) -> ProjectReport {
    let mut files = Vec::new();
    collect_files(root, root, &mut files, 0);
    let mut problems = Vec::new();
    let mut references = 0usize;
    if files.is_empty() {
        problems.push("the project folder has no files".to_string());
        return ProjectReport { files: 0, references, problems };
    }
    let has_entry = files
        .iter()
        .any(|f| f.strip_prefix(root).is_ok_and(|p| p == Path::new("index.html")));
    let any_html = files
        .iter()
        .any(|f| f.extension().is_some_and(|e| e == "html" || e == "htm"));
    if any_html && !has_entry {
        problems.push("index.html (the entry point) is missing".to_string());
    }
    for file in &files {
        let rel = file.strip_prefix(root).unwrap_or(file).to_string_lossy().to_string();
        match std::fs::metadata(file) {
            Ok(meta) if meta.len() == 0 => problems.push(format!("{rel} is empty")),
            Err(error) => problems.push(format!("{rel} is unreadable: {error}")),
            _ => {}
        }
        let is_html = file.extension().is_some_and(|e| e == "html" || e == "htm");
        if !is_html {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(file) else {
            problems.push(format!("{rel} is not valid text"));
            continue;
        };
        let base = file.parent().unwrap_or(root);
        for reference in html_references(&text) {
            if !is_local_reference(&reference) {
                continue;
            }
            references += 1;
            let clean = reference
                .split(['#', '?'])
                .next()
                .unwrap_or("")
                .trim_start_matches("./");
            if clean.is_empty() {
                continue;
            }
            let target = if let Some(stripped) = clean.strip_prefix('/') {
                root.join(stripped)
            } else {
                base.join(clean)
            };
            let inside = target
                .canonicalize()
                .ok()
                .zip(root.canonicalize().ok())
                .is_some_and(|(t, r)| t.starts_with(r));
            if !inside || !target.is_file() {
                problems.push(format!("{rel} references {reference}, which is not in the project"));
            }
        }
    }
    ProjectReport { files: files.len(), references, problems }
}

impl NubiCore {
    fn artifact_key(goal_id: &str) -> String {
        format!("artifacts:{goal_id}")
    }

    pub(crate) fn list_artifacts(&self, goal_id: &str) -> Vec<Artifact> {
        self.db
            .get_setting(&Self::artifact_key(goal_id))
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn register_artifact(&self, goal_id: &str, artifact: Artifact) -> NubiResult<()> {
        let mut all = self.list_artifacts(goal_id);
        all.retain(|a| a.path != artifact.path);
        if all.len() >= MAX_ARTIFACTS_PER_GOAL {
            return Err(NubiError::Validation("Too many shared artifacts for one goal".into()));
        }
        all.push(artifact);
        self.db
            .set_setting(&Self::artifact_key(goal_id), &serde_json::to_string(&all)?)
    }

    /// The delegate ran and claims to have delivered `deliver`. The coordinator verifies
    /// each file independently in the delegate's workspace, then copies it into the
    /// goal's project folder and registers it. A missing or empty file fails the task.
    pub(crate) fn collect_deliverables(
        &self,
        coordinator: &AgentProfile,
        delegate: &AgentProfile,
        goal_id: &str,
        task_title: &str,
        deliver: &[String],
    ) -> NubiResult<Vec<Artifact>> {
        let project = project_dir(goal_id);
        let same_workspace = delegate.workspace_path == coordinator.workspace_path;
        let mut collected = Vec::new();
        for raw in deliver {
            let rel = safe_relative(raw)?;
            let target = format!("{project}/{rel}");
            let content = self
                .workspaces
                .read_text_file(Path::new(&delegate.workspace_path), &rel)
                .or_else(|e| {
                    if same_workspace {
                        self.workspaces
                            .read_text_file(Path::new(&coordinator.workspace_path), &target)
                    } else {
                        Err(e)
                    }
                })
                .map_err(|_| {
                    NubiError::Validation(format!(
                        "{} did not deliver {rel}: the file does not exist in their workspace",
                        delegate.name
                    ))
                })?;
            if content.trim().is_empty() {
                return Err(NubiError::Validation(format!(
                    "{} delivered an empty {rel}",
                    delegate.name
                )));
            }
            if content.len() > MAX_ARTIFACT_BYTES {
                return Err(NubiError::Validation(format!("{rel} is too large to share")));
            }
            let src_path = self
                .workspaces
                .resolve_confined_path(Path::new(&delegate.workspace_path), &rel)
                .ok()
                .and_then(|p| p.canonicalize().ok());
            let dst_path = self
                .workspaces
                .resolve_confined_path(Path::new(&coordinator.workspace_path), &target)
                .ok()
                .and_then(|p| p.canonicalize().ok());
            if src_path.is_none() || src_path != dst_path {
                self.workspaces
                    .write_text_file(Path::new(&coordinator.workspace_path), &target, &content)?;
            }
            let artifact = Artifact {
                path: rel.clone(),
                producer: delegate.name.clone(),
                task: task_title.to_string(),
                bytes: content.len(),
                sha256: format!("{:x}", Sha256::digest(content.as_bytes()))[..16].to_string(),
            };
            let _ = self.db.record_audit(
                &coordinator.name,
                "artifact.collect",
                &format!("{} -> {target}", delegate.name),
                &format!("{} bytes sha256:{}", artifact.bytes, artifact.sha256),
                "info",
            );
            self.register_artifact(goal_id, artifact.clone())?;
            collected.push(artifact);
        }
        Ok(collected)
    }

    #[allow(dead_code)]
    pub(crate) fn verify_project_dir(
        &self,
        coordinator: &AgentProfile,
        rel: &str,
    ) -> NubiResult<ProjectReport> {
        let safe = safe_relative(rel)?;
        let root = self
            .workspaces
            .resolve_confined_path(Path::new(&coordinator.workspace_path), &safe)?;
        Ok(verify_project(&root))
    }

    /// Gives a delegate read-only copies of artifacts already delivered by teammates.
    /// Only artifacts registered for this goal can be shared, so a dependency that was
    /// never produced is an error instead of a silent gap.
    pub(crate) fn share_dependencies(
        &self,
        coordinator: &AgentProfile,
        delegate: &AgentProfile,
        goal_id: &str,
        depends_on: &[String],
    ) -> NubiResult<String> {
        if depends_on.is_empty() {
            return Ok(String::new());
        }
        let registered = self.list_artifacts(goal_id);
        let project = project_dir(goal_id);
        let mut notes = Vec::new();
        for dep in depends_on {
            let wanted = dep.trim().trim_start_matches("./");
            let hits: Vec<&Artifact> = registered
                .iter()
                .filter(|a| {
                    a.path == wanted
                        || a.task.eq_ignore_ascii_case(wanted)
                        || a.producer.eq_ignore_ascii_case(wanted)
                })
                .collect();
            if hits.is_empty() {
                return Err(NubiError::Validation(format!(
                    "Dependency not satisfied: nothing named '{dep}' has been delivered yet. Delegate that part first, then retry."
                )));
            }
            for artifact in hits {
                let content = self.workspaces.read_text_file(
                    Path::new(&coordinator.workspace_path),
                    &format!("{project}/{}", artifact.path),
                )?;
                let shared = format!("shared/{}", artifact.path);
                self.workspaces.write_text_file(
                    Path::new(&delegate.workspace_path),
                    &shared,
                    &content,
                )?;
                let _ = self.db.record_audit(
                    &coordinator.name,
                    "artifact.share",
                    &format!("{} -> {}", artifact.path, delegate.name),
                    &format!("authorized dependency for goal {goal_id}"),
                    "info",
                );
                let excerpt: String = content.chars().take(EXCERPT_CHARS).collect();
                notes.push(format!(
                    "- {shared} (from {}, {} bytes)\n```\n{excerpt}\n```",
                    artifact.producer, artifact.bytes
                ));
            }
        }
        Ok(format!(
            "\n\nArtifacts shared with you by the coordinator (read-only copies; reference them exactly, do not redo them):\n{}",
            notes.join("\n")
        ))
    }

    /// Deterministic consolidation step: verifies the assembled project as a whole.
    pub(crate) fn integrate_project(
        &self,
        coordinator: &AgentProfile,
        goal_id: &str,
        requested: Option<&str>,
    ) -> NubiResult<String> {
        let rel = match requested.map(str::trim).filter(|s| !s.is_empty()) {
            Some(path) => safe_relative(path)?,
            None => project_dir(goal_id),
        };
        let root = self
            .workspaces
            .resolve_confined_path(Path::new(&coordinator.workspace_path), &rel)?;
        let report = verify_project(&root);
        let registered = self.list_artifacts(goal_id);
        let producers: std::collections::BTreeSet<&str> =
            registered.iter().map(|a| a.producer.as_str()).collect();
        let _ = self.db.record_audit(
            &coordinator.name,
            "project.integrate",
            &rel,
            &format!(
                "files={} refs={} problems={}",
                report.files,
                report.references,
                report.problems.len()
            ),
            if report.is_ok() { "info" } else { "warning" },
        );
        if !report.is_ok() {
            return Err(NubiError::Validation(format!(
                "The project in {rel} is not integrated yet: {}. Fix these with the responsible teammate (delegate_task with deliver) or yourself, then run integrate_project again.",
                report.problems.join("; ")
            )));
        }
        Ok(json!({
            "project": rel,
            "files": report.files,
            "references_verified": report.references,
            "contributors": producers,
        })
        .to_string())
    }
}

pub(crate) fn string_list(args: Option<&Value>, key: &str) -> Vec<String> {
    args.and_then(|a| a.get(key))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .filter(|s| !s.trim().is_empty())
                .take(16)
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, body: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, body).unwrap();
    }

    #[test]
    fn independent_files_are_not_a_project() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), "page.html", "<html></html>");
        let report = verify_project(tmp.path());
        assert!(!report.is_ok());
        assert!(report.problems.iter().any(|p| p.contains("index.html")));
    }

    #[test]
    fn broken_reference_is_reported() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            tmp.path(),
            "index.html",
            r#"<link rel="stylesheet" href="style.css"><script src="app.js"></script>"#,
        );
        write(tmp.path(), "style.css", "body{}");
        let report = verify_project(tmp.path());
        assert!(!report.is_ok());
        assert_eq!(report.references, 2);
        assert!(report.problems.iter().any(|p| p.contains("app.js")));
    }

    #[test]
    fn linked_project_with_external_links_passes() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            tmp.path(),
            "index.html",
            r##"<link href="css/style.css" rel="stylesheet"><a href="https://example.com">x</a><script src='./js/app.js'></script><a href="#top">t</a>"##,
        );
        write(tmp.path(), "css/style.css", "body{}");
        write(tmp.path(), "js/app.js", "console.log(1)");
        let report = verify_project(tmp.path());
        assert!(report.is_ok(), "{:?}", report.problems);
        assert_eq!(report.files, 3);
        assert_eq!(report.references, 2);
    }

    #[test]
    fn empty_file_and_escape_attempts_fail() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), "index.html", r#"<img src="../secret.png">"#);
        write(tmp.path(), "empty.css", "");
        let report = verify_project(tmp.path());
        assert!(report.problems.iter().any(|p| p.contains("empty.css")));
        assert!(report.problems.iter().any(|p| p.contains("secret.png")));
        assert!(safe_relative("../x").is_err());
        assert!(safe_relative("/etc/passwd").is_err());
        assert!(safe_relative("a/../b").is_err());
        assert_eq!(safe_relative("./css/a.css").unwrap(), "css/a.css");
    }
}
