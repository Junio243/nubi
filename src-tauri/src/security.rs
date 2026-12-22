// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{NubiError, NubiResult};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use subtle::ConstantTimeEq;

const SERVICE_NAME: &str = "app.nubi.desktop.vault";
/// OS-keychain account holding the random vault master key (never written to disk as plaintext).
const MASTER_KEY_ACCOUNT: &str = "vault-master-key-v1";
/// Domain-separation label for the PBKDF2 fallback derivation.
const KDF_LABEL: &[u8] = b"nubi-vault-v2-pbkdf2-sha256";
/// OWASP 2023 floor for PBKDF2-HMAC-SHA256. Test builds use a small count so suites stay fast;
/// every release build pays the real work factor once, when the vault is opened.
#[cfg(not(debug_assertions))]
const PBKDF2_ITERATIONS: u32 = 600_000;
#[cfg(debug_assertions)]
const PBKDF2_ITERATIONS: u32 = 10_000;

/// Constant-time string equality: no early exit on the first differing byte, so a remote
/// caller cannot learn the gateway token one character at a time from response timings.
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

/// Secure credential vault backed by the native OS Keychain (Windows Credential Manager,
/// macOS Keychain, Linux Secret Service) with an AES-256-GCM encrypted local vault fallback
/// for headless/CI environments where DBus/keychain is unavailable.
///
/// Key hierarchy:
/// 1. When the OS keychain is available, the AES master key is a random 32-byte value that
///    lives **only** in the keychain; the encrypted file is a backup sealed with it.
/// 2. Without a keychain (headless/CI), the master key is derived with PBKDF2-HMAC-SHA256
///    (600k iterations) from a per-install random salt and a host label.
/// 3. Vaults written by Nubi <= 0.1.0 used a single SHA-256 hash as the key. Those files are
///    still readable (legacy path) and are re-sealed with the new key on the next write.
pub struct CredentialVault {
    vault_file: PathBuf,
    master_key: [u8; 32],
    legacy_key: [u8; 32],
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
            write_private_file(&salt_path, &buf)?;
            buf
        };

        let host_identity = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "nubi-local-host".to_string());

        let mut legacy_key = [0u8; 32];
        let mut hasher = Sha256::new();
        hasher.update(b"nubi-aes256-gcm-v1:");
        hasher.update(host_identity.as_bytes());
        hasher.update(&salt);
        legacy_key.copy_from_slice(&hasher.finalize());

        let use_os_keychain = std::env::var("NUBI_DISABLE_OS_KEYCHAIN").is_err();

        // Preferred: a random master key that never exists on disk, sealed in the OS keychain.
        let mut master_key = if use_os_keychain {
            keychain_master_key()
        } else {
            None
        };

        // Fallback for headless systems: a slow, salted KDF instead of the old one-shot hash.
        if master_key.is_none() {
            let mut derived = [0u8; 32];
            let mut password = Vec::with_capacity(KDF_LABEL.len() + host_identity.len());
            password.extend_from_slice(KDF_LABEL);
            password.extend_from_slice(host_identity.as_bytes());
            pbkdf2_hmac::<Sha256>(&password, &salt, PBKDF2_ITERATIONS, &mut derived);
            master_key = Some(derived);
        }

        Ok(Self {
            vault_file: app_data_dir.join("credentials.enc"),
            master_key: master_key.expect("master key resolved above"),
            legacy_key,
            lock: Mutex::new(()),
            use_os_keychain,
        })
    }

    pub fn set_secret(&self, key_id: &str, secret: &str) -> NubiResult<()> {
        if self.use_os_keychain {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key_id) {
                if entry.set_password(secret).is_ok() {
                    // Mirror the secret into the encrypted fallback file so `has_secret` and
                    // reads keep working if the keychain ever becomes temporarily unavailable.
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
        let plaintext = match cipher.decrypt(Nonce::from_slice(nonce_bytes), ciphertext) {
            Ok(plain) => plain,
            Err(_) => {
                // A vault written before the hardened KDF was still sealed with the legacy
                // key. Read it once, then re-seal the same entries under the current key.
                let legacy_cipher = Aes256Gcm::new_from_slice(&self.legacy_key)
                    .map_err(|e| NubiError::Security(e.to_string()))?;
                let plain = legacy_cipher
                    .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
                    .map_err(|_| NubiError::Security("Vault decryption failed".into()))?;
                let map: HashMap<String, String> = serde_json::from_slice(&plain)?;
                self.write_encrypted_map_unlocked(&map)?;
                return Ok(map);
            }
        };
        let map: HashMap<String, String> = serde_json::from_slice(&plaintext)?;
        Ok(map)
    }

    fn write_encrypted_entry(&self, key_id: &str, value: Option<&str>) -> NubiResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NubiError::Security("Vault mutex poisoned".into()))?;
        let mut map = self.read_encrypted_map_unlocked()?;
        match value {
            Some(v) if !v.trim().is_empty() => {
                map.insert(key_id.to_string(), v.to_string());
            }
            _ => {
                map.remove(key_id);
            }
        }
        self.write_encrypted_map_unlocked(&map)
    }

    fn write_encrypted_map_unlocked(&self, map: &HashMap<String, String>) -> NubiResult<()> {
        let plaintext = serde_json::to_vec(map)?;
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
        write_private_file(&self.vault_file, encoded.as_bytes())
    }
}

/// Writes a vault-owned file with owner-only permissions on Unix. Windows enforces access via
/// the user profile directory's ACLs, which `%APPDATA%` already provides.
fn write_private_file(path: &Path, bytes: &[u8]) -> NubiResult<()> {
    fs::write(path, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Loads (or creates) the random 32-byte vault master key from the OS keychain.
/// Returns `None` when the keychain is unavailable so the caller falls back to PBKDF2.
fn keychain_master_key() -> Option<[u8; 32]> {
    let entry = keyring::Entry::new(SERVICE_NAME, MASTER_KEY_ACCOUNT).ok()?;
    match entry.get_password() {
        Ok(stored) => {
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(stored.trim())
                .ok()?;
            if decoded.len() == 32 {
                let mut key = [0u8; 32];
                key.copy_from_slice(&decoded);
                return Some(key);
            }
            return None;
        }
        Err(keyring::Error::NoEntry) => {}
        Err(_) => return None,
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    let encoded = base64::engine::general_purpose::STANDARD.encode(key);
    entry.set_password(&encoded).ok()?;
    Some(key)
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
    fn damaged_vault_is_not_overwritten() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(tmp.path()).unwrap();
        let file = tmp.path().join("credentials.enc");
        std::fs::write(&file, "invalid!").unwrap();
        assert!(vault.set_secret("example", "replacement").is_err());
        assert_eq!(std::fs::read_to_string(file).unwrap(), "invalid!");
    }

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

    #[test]
    fn test_legacy_vault_is_upgraded_in_place() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let dir = tempfile::tempdir().expect("tempdir");
        // A vault file sealed exactly the way Nubi 0.1.0 sealed it.
        let salt_path = dir.path().join(".vault.salt");
        fs::write(&salt_path, [7u8; 32]).unwrap();

        let mut hasher = Sha256::new();
        hasher.update(b"nubi-aes256-gcm-v1:");
        hasher.update(b"legacy-host");
        hasher.update([7u8; 32]);
        let legacy_key: [u8; 32] = hasher.finalize().into();

        let mut map = HashMap::new();
        map.insert("provider:legacy".to_string(), "sk-old-secret".to_string());
        let plaintext = serde_json::to_vec(&map).unwrap();
        let cipher = Aes256Gcm::new_from_slice(&legacy_key).unwrap();
        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
            .unwrap();
        let mut combined = Vec::new();
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        let encoded = base64::engine::general_purpose::STANDARD.encode(&combined);
        fs::write(dir.path().join("credentials.enc"), &encoded).unwrap();

        // The same host label makes the legacy key match what `new` derives.
        std::env::set_var("COMPUTERNAME", "legacy-host");
        let vault = CredentialVault::new(dir.path()).expect("init vault");
        let fetched = vault
            .get_secret("provider:legacy")
            .expect("legacy read")
            .expect("present");
        assert_eq!(fetched, "sk-old-secret");

        // The file was re-sealed under the new key: the legacy ciphertext is gone.
        let upgraded = fs::read_to_string(dir.path().join("credentials.enc")).unwrap();
        assert_ne!(upgraded, encoded);
        // ...and it still reads back through the current key only.
        let vault_again = CredentialVault::new(dir.path()).expect("reopen");
        assert_eq!(
            vault_again.get_secret("provider:legacy").unwrap().unwrap(),
            "sk-old-secret"
        );
    }

    #[test]
    fn test_pbkdf2_fallback_is_salted_per_install() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let vault_a = CredentialVault::new(a.path()).unwrap();
        let vault_b = CredentialVault::new(b.path()).unwrap();
        // Two installs never share a master key, even with the same host label.
        assert_ne!(vault_a.master_key, vault_b.master_key);
        vault_a
            .set_secret("provider:x", "sk-a")
            .expect("write in a");
        assert!(vault_b.get_secret("provider:x").unwrap().is_none());
    }

    #[test]
    fn test_constant_time_eq() {
        assert!(constant_time_eq("nubi_token", "nubi_token"));
        assert!(!constant_time_eq("nubi_token", "nubi_tokon"));
        assert!(!constant_time_eq("nubi", "nubi_token"));
        assert!(!constant_time_eq("", "x"));
        assert!(constant_time_eq("", ""));
    }
}
