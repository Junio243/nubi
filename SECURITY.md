# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Security Architecture

Nubi runs AI agents on the user's own machine and talks to AI providers with the user's own keys, so the important boundaries are enforced in the Rust core (`src-tauri/src`).

1. **Encrypted credential storage (`security.rs`)**
   - Provider keys, the GitHub token and the remote gateway token are stored in the operating system's credential manager through `keyring` (Windows Credential Manager, macOS Keychain, Linux Secret Service).
   - When the OS keychain is unavailable, the vault falls back to a file encrypted with **AES-256-GCM** and a per-installation random salt. Headless CI selects this mode with `NUBI_DISABLE_OS_KEYCHAIN=1`.
   - Plaintext secrets are never written to `nubi.sqlite` or to `localStorage`. Provider error messages are stripped of the key before they are shown.

2. **Agent workspace confinement (`workspace.rs`)**
   - Each agent has its own folder under `<app_data>/workspaces/<agent-id>/`.
   - `resolve_confined_path` canonicalizes every path and rejects `..` traversal, absolute paths and symlink escapes outside the agent's workspace.

3. **Scoped autonomy (`supervised` / `balanced` / `autonomous`)**
   - Agents act through `nubi-action` directives in their answers: `remember_fact`, `write_file`, `run_command` and `delegate_task`.
   - A `write_file` from a `supervised` agent queues a `PermissionRequest` unless that path was approved before; a `run_command` queues one unless the agent is `autonomous`.
   - Terminal and file actions started by the user from the UI run directly.

4. **Authorized computer control (`system_tools.rs`)**
   - Screen capture, clipboard read and write, opening a URL or application, and system snapshots.
   - The `computer_control_policy` setting is `authorized` (default) or `disabled`; `disabled` blocks every action.

5. **Authenticated remote gateway (`gateway.rs`)**
   - Enabled by default on `127.0.0.1:1425`; the bind address, port and on/off state are changed from the **Remote Access** screen.
   - `/api/rpc` and `/ws` require the gateway token: 192 random bits formatted as `nubi_…`, generated on first start and kept in the vault. It can be rotated from the same screen.
   - Rejected attempts are answered with HTTP `401` and written to `audit_logs`.

6. **Audit log (`audit_logs`)**
   - The log is append-only: the code only inserts and reads rows.
   - Recorded actions: agent create and delete, provider update and key removal, GitHub token and issue creation, remote access (rejected authentication, connected WebSocket, token reveal and rotation), terminal execution, workspace write and delete, agent file writes, memory storage, plugin installation, and computer control with its policy changes.
   - Not recorded today: permission decisions, file reads, MCP tool calls.

7. **Provider calls (`providers/`)**
   - Pages inspected for agents must use `http` or `https`, and provider requests go through `reqwest`, which refuses any other scheme.
   - Every turn is bounded: a connect timeout, a wait limit per provider and a total limit, and it can be stopped at any time.
   - `NUBI_DEBUG_STREAM=1` traces provider attempts and frames to stderr; it never prints the request or the key.

## Known Gaps

These are known and not yet fixed. Reports about them are welcome, and they are already on the roadmap:

- The Tauri Content Security Policy is disabled (`"csp": null` in `src-tauri/tauri.conf.json`).
- Gateway tokens are compared with a plain equality check, not a constant-time one, and the gateway's CORS policy is permissive.
- The ACP client does not surface `session/request_permission` requests from agents.

## Reporting a Vulnerability

Please **do not** open a public issue for a security problem. Use GitHub's private vulnerability reporting instead: open the repository, go to **Security → Report a vulnerability**, and include the steps to reproduce and the impact. Reports reach the maintainers directly and are not visible to anyone else. We aim to acknowledge reports within 48 hours.
