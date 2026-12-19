// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{NubiError, NubiResult, WorkspaceFileEntry};
use chrono::{DateTime, Utc};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Manages isolated filesystem workspaces per agent and enforces path traversal confinement.
#[derive(Clone)]
pub struct WorkspaceManager {
    base_workspaces_dir: PathBuf,
}

impl WorkspaceManager {
    pub fn new(app_data_dir: &Path) -> NubiResult<Self> {
        let base_workspaces_dir = app_data_dir.join("workspaces");
        fs::create_dir_all(&base_workspaces_dir)?;
        Ok(Self {
            base_workspaces_dir,
        })
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_workspaces_dir
    }

    /// Provisions an isolated directory for an agent with a starter README and scratchpad.
    pub fn provision_agent_workspace(&self, agent_id: &str, agent_name: &str) -> NubiResult<PathBuf> {
        let safe_slug: String = agent_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if safe_slug.is_empty() {
            return Err(NubiError::Validation("Invalid agent identifier".into()));
        }
        let dir = self.base_workspaces_dir.join(&safe_slug);
        fs::create_dir_all(&dir)?;
        let readme = dir.join("WORKSPACE.md");
        if !readme.exists() {
            fs::write(
                &readme,
                format!(
                    "# {} — Isolated Nubi Workspace\n\nAgent ID: `{}`\nThis directory is isolated to protect host files outside authorized boundaries.\n",
                    agent_name, agent_id
                ),
            )?;
        }
        Ok(dir)
    }

    /// Resolves `relative_path` strictly inside `workspace_root`, rejecting `..` escapes or symlink escapes.
    pub fn resolve_confined_path(
        &self,
        workspace_root: &Path,
        relative_path: &str,
    ) -> NubiResult<PathBuf> {
        fs::create_dir_all(workspace_root)?;
        let canonical_root = workspace_root.canonicalize()?;

        let trimmed = relative_path.trim().trim_start_matches(['/', '\\']);
        if trimmed.is_empty() || trimmed == "." {
            return Ok(canonical_root);
        }

        let rel = Path::new(trimmed);
        for comp in rel.components() {
            match comp {
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(NubiError::Security(format!(
                        "Path traversal blocked outside isolated workspace: {relative_path}"
                    )));
                }
                _ => {}
            }
        }

        let candidate = canonical_root.join(rel);
        if candidate.exists() {
            let canonical_target = candidate.canonicalize()?;
            if !canonical_target.starts_with(&canonical_root) {
                return Err(NubiError::Security(
                    "Resolved symlink escapes isolated workspace".into(),
                ));
            }
            Ok(canonical_target)
        } else {
            // Check nearest existing ancestor to ensure no symlink escape
            let mut ancestor = candidate.as_path();
            while let Some(parent) = ancestor.parent() {
                if parent.exists() {
                    let canonical_parent = parent.canonicalize()?;
                    if !canonical_parent.starts_with(&canonical_root) {
                        return Err(NubiError::Security(
                            "Parent directory escapes isolated workspace".into(),
                        ));
                    }
                    break;
                }
                ancestor = parent;
            }
            Ok(candidate)
        }
    }

    pub fn list_files(
        &self,
        workspace_root: &Path,
        relative_dir: &str,
    ) -> NubiResult<Vec<WorkspaceFileEntry>> {
        let dir = self.resolve_confined_path(workspace_root, relative_dir)?;
        if !dir.is_dir() {
            return Err(NubiError::NotFound(format!(
                "Directory not found: {relative_dir}"
            )));
        }
        let canonical_root = workspace_root.canonicalize()?;
        let mut entries = Vec::new();
        for item in fs::read_dir(&dir)? {
            let item = item?;
            let meta = item.metadata()?;
            let full_path = item.path();
            let rel = full_path
                .strip_prefix(&canonical_root)
                .unwrap_or(&full_path)
                .to_string_lossy()
                .replace('\\', "/");
            let modified_at = meta
                .modified()
                .ok()
                .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
                .unwrap_or_default();

            entries.push(WorkspaceFileEntry {
                name: item.file_name().to_string_lossy().to_string(),
                relative_path: rel,
                is_dir: meta.is_dir(),
                size_bytes: meta.len(),
                modified_at,
            });
        }
        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
        Ok(entries)
    }

    pub fn read_text_file(&self, workspace_root: &Path, relative_path: &str) -> NubiResult<String> {
        let path = self.resolve_confined_path(workspace_root, relative_path)?;
        if !path.is_file() {
            return Err(NubiError::NotFound(format!(
                "File not found: {relative_path}"
            )));
        }
        let metadata = fs::metadata(&path)?;
        if metadata.len() > 2 * 1024 * 1024 {
            return Err(NubiError::Validation(
                "File exceeds 2 MB safe preview limit".into(),
            ));
        }
        Ok(fs::read_to_string(path)?)
    }

    pub fn write_text_file(
        &self,
        workspace_root: &Path,
        relative_path: &str,
        content: &str,
    ) -> NubiResult<String> {
        let path = self.resolve_confined_path(workspace_root, relative_path)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, content)?;
        Ok(path.to_string_lossy().to_string())
    }

    pub fn delete_entry(&self, workspace_root: &Path, relative_path: &str) -> NubiResult<()> {
        if relative_path.trim().is_empty() || relative_path.trim() == "." {
            return Err(NubiError::Security(
                "Cannot delete agent workspace root".into(),
            ));
        }
        let path = self.resolve_confined_path(workspace_root, relative_path)?;
        if path.is_dir() {
            fs::remove_dir_all(path)?;
        } else if path.exists() {
            fs::remove_file(path)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_workspace_isolation_blocks_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let mgr = WorkspaceManager::new(tmp.path()).unwrap();
        let ws = mgr
            .provision_agent_workspace("agent-aurora", "Aurora")
            .unwrap();

        mgr.write_text_file(&ws, "src/hello.ts", "export const ok = true;")
            .unwrap();
        let content = mgr.read_text_file(&ws, "src/hello.ts").unwrap();
        assert_eq!(content, "export const ok = true;");

        // Attempt path traversal escape
        let escape = mgr.read_text_file(&ws, "../../secret.txt");
        assert!(escape.is_err());
        let abs_escape = mgr.write_text_file(&ws, "../outside.txt", "bad");
        assert!(abs_escape.is_err());
    }
}
