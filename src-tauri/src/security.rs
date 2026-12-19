// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{NubiError, NubiResult};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SERVICE_NAME: &str = "app.nubi.desktop.vault";

/// Secure credential vault backed by the native OS Keychain (Windows Credential Manager,
/// macOS Keychain, Linux Secret Service) with an AES-256-GCM encrypted local vault fallback
/// for headless/CI environments where DBus/keychain is unavailable.
pub struct CredentialVault {
    vault_file: PathBuf,
    master_key: [u8; 32],
    lock: Mutex<()>,
    use_os_keychain: bool,
}

impl CredentialVault {
    pub fn new(app_data_dir: &Path) -> NubiResult<Self> {
        fs::create_dir_all(app_data_dir)?;
        let salt_path = app_data_dir.join(".vault.salt");
        let salt = if salt_path.exists() {
            fs::read(&salt_path)?
        } else {
            let mut buf = vec![0u8; 32];
            rand::thread_rng().fill_bytes(&mut buf);
            fs::write(&salt_path, &buf)?;
            buf
        };

        let host_identity = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "nubi-local-host".to_string());

        let mut hasher = Sha256::new();
        hasher.update(b"nubi-aes256-gcm-v1:");
        hasher.update(host_identity.as_bytes());
        hasher.update(&salt);
        let digest = hasher.finalize();
        let mut master_key = [0u8; 32];
        master_key.copy_from_slice(&digest);

        let use_os_keychain = std::env::var("NUBI_DISABLE_OS_KEYCHAIN").is_err();

        Ok(Self {
            vault_file: app_data_dir.join("credentials.enc"),
            master_key,
            lock: Mutex::new(()),
            use_os_keychain,
        })
    }

    pub fn set_secret(&self, key_id: &str, secret: &str) -> NubiResult<()> {
        if self.use_os_keychain {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key_id) {
                if entry.set_password(secret).is_ok() {
                    // Also mirror encrypted fallback index so has_secret works reliably across processes
                    let _ = self.write_encrypted_entry(key_id, Some(secret));
                    return Ok(());
                }
            }
        }
        self.write_encrypted_entry(key_id, Some(secret))
    }

    pub fn get_secret(&self, key_id: &str) -> NubiResult<Option<String>> {
        if self.use_os_keychain {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key_id) {
                if let Ok(secret) = entry.get_password() {
                    if !secret.is_empty() {
                        return Ok(Some(secret));
                    }
                }
            }
        }
        let map = self.read_encrypted_map()?;
        Ok(map.get(key_id).cloned())
    }

    pub fn delete_secret(&self, key_id: &str) -> NubiResult<()> {
        if self.use_os_keychain {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key_id) {
                let _ = entry.delete_credential();
            }
        }
        self.write_encrypted_entry(key_id, None)
    }

    pub fn has_secret(&self, key_id: &str) -> bool {
        self.get_secret(key_id)
            .ok()
            .flatten()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    }

    fn read_encrypted_map(&self) -> NubiResult<HashMap<String, String>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NubiError::Security("Vault mutex poisoned".into()))?;
        self.read_encrypted_map_unlocked()
    }

    fn read_encrypted_map_unlocked(&self) -> NubiResult<HashMap<String, String>> {
        if !self.vault_file.exists() {
            return Ok(HashMap::new());
        }
        let raw = fs::read_to_string(&self.vault_file)?;
        if raw.trim().is_empty() {
            return Ok(HashMap::new());
        }
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(raw.trim())
            .map_err(|e| NubiError::Security(format!("Invalid vault encoding: {e}")))?;
        if decoded.len() < 13 {
            return Err(NubiError::Security("Corrupted vault payload".into()));
        }
        let (nonce_bytes, ciphertext) = decoded.split_at(12);
        let cipher = Aes256Gcm::new_from_slice(&self.master_key)
            .map_err(|e| NubiError::Security(e.to_string()))?;
        let plaintext = cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|_| NubiError::Security("Vault decryption failed".into()))?;
        let map: HashMap<String, String> = serde_json::from_slice(&plaintext)?;
        Ok(map)
    }

    fn write_encrypted_entry(&self, key_id: &str, value: Option<&str>) -> NubiResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NubiError::Security("Vault mutex poisoned".into()))?;
        let mut map = self.read_encrypted_map_unlocked().unwrap_or_default();
        match value {
            Some(v) if !v.trim().is_empty() => {
                map.insert(key_id.to_string(), v.to_string());
            }
            _ => {
                map.remove(key_id);
            }
        }

        let plaintext = serde_json::to_vec(&map)?;
        let cipher = Aes256Gcm::new_from_slice(&self.master_key)
            .map_err(|e| NubiError::Security(e.to_string()))?;
        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
            .map_err(|_| NubiError::Security("Vault encryption failed".into()))?;

        let mut combined = Vec::with_capacity(12 + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        let encoded = base64::engine::general_purpose::STANDARD.encode(&combined);
        fs::write(&self.vault_file, encoded)?;
        Ok(())
    }
}

/// Generates a random 32-byte URL-safe token for authenticated remote WebSocket/HTTP access.
pub fn generate_remote_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!(
        "nubi_{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypted_vault_roundtrip() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = CredentialVault::new(dir.path()).expect("init vault");

        assert!(!vault.has_secret("provider:openai"));
        vault
            .set_secret("provider:openai", "sk-test-123456")
            .expect("set secret");
        assert!(vault.has_secret("provider:openai"));

        let fetched = vault
            .get_secret("provider:openai")
            .expect("get secret")
            .expect("present");
        assert_eq!(fetched, "sk-test-123456");

        // Verify raw file on disk does NOT contain plaintext secret
        let raw_disk = fs::read_to_string(dir.path().join("credentials.enc")).unwrap();
        assert!(!raw_disk.contains("sk-test-123456"));

        vault.delete_secret("provider:openai").expect("delete");
        assert!(!vault.has_secret("provider:openai"));
    }
}
