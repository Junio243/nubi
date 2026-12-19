# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | ✅ Yes    |

## Security Architecture Overview

Nubi executes local and cloud AI coding agents on user machines, so security boundaries are enforced in Rust at the system boundary:

1. **Encrypted Credential Storage (`src-tauri/src/security.rs`):**
   - API keys, GitHub Personal Access Tokens, and remote gateway tokens are stored in the operating system's native credential manager (`keyring`: Windows Credential Manager, macOS Keychain, Linux Secret Service) with an **AES-256-GCM** encrypted vault fallback using installation-unique 256-bit random salt.
   - Plaintext secrets are never written to `nubi.sqlite` or browser `localStorage`.

2. **Agent Workspace Confinement (`src-tauri/src/workspace.rs`):**
   - Each agent is provisioned an isolated directory under `<app_data>/workspaces/<agent-id>/`.
   - Every file read, write, list, and delete operation canonicalizes paths and rejects `..` parent traversal, root prefix injection, and symlink escapes outside the agent's workspace root.

3. **Scoped Autonomy & Permission Gate (`supervised` / `balanced` / `autonomous`):**
   - Sensitive operations (file writes in supervised mode, shell execution, host computer control) require explicit user authorization or queue a `PermissionRequest`.
   - Host computer control (`capture_screen`, `clipboard_read`, `clipboard_write`) can be globally disabled at any time (`computer_control_policy = disabled`).

4. **Authenticated Remote Gateway (`src-tauri/src/gateway.rs`):**
   - Defaults to loopback-only (`127.0.0.1`).
   - Requires a cryptographically random 192-bit `Bearer` token (`nubi_...`) for both HTTP `/api/rpc` and WebSocket `/ws` upgrades; unauthorized attempts are rejected with HTTP `401` and logged in `audit_logs`.

5. **Immutable Security Audit Trail:**
   - Every credential update, token rotation, permission decision, terminal command, workspace modification, and computer control invocation is recorded in `audit_logs`.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for sensitive security vulnerabilities. Report security findings privately via GitHub Security Advisories on the repository or email `security@nubi.app` with reproduction steps and impact analysis. We aim to acknowledge reports within 48 hours.
