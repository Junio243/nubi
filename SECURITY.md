# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 1.0.x | Yes (stable release) |
| 0.1.0-beta.x | Security fixes via upgrade to 1.0.x |

## Security Architecture

Nubi runs AI agents on the user's own machine and talks to AI providers with the user's own keys, so the important boundaries are enforced in the Rust core (`src-tauri/src`).

1. **Encrypted credential storage (`security.rs`)**
   - Provider keys, the GitHub token and the remote gateway token are stored in the operating system's credential manager through `keyring` (Windows Credential Manager, macOS Keychain, Linux Secret Service).
   - The AES-256-GCM master key is a random 32-byte value that lives **only inside the OS keychain**; the encrypted file is a backup sealed with it.
   - When the OS keychain is unavailable, the vault derives the master key with **PBKDF2-HMAC-SHA256 (600,000 iterations)** from a per-installation random salt and a host label. Headless CI selects this mode with `NUBI_DISABLE_OS_KEYCHAIN=1`.
   - Vaults written by Nubi 0.1.0 (a single SHA-256 hash as key) are still readable and are automatically re-sealed under the new key on the next write.
   - Plaintext secrets are never written to `nubi.sqlite` or to `localStorage`. Provider error messages are stripped of the key before they are shown.

2. **Agent workspace confinement (`workspace.rs`)**
   - Each agent has its own folder under `<app_data>/workspaces/<agent-id>/`.
   - `resolve_confined_path` canonicalizes every path and rejects `..` traversal, absolute paths and symlink escapes outside the agent's workspace.

3. **OS-level command sandbox (`sandbox.rs`)**
   - A working directory is not a sandbox, so every agent-run terminal command gets a real confinement layer before the shell starts:
     - **Linux:** Landlock (unprivileged, kernel 5.13+). File writes are refused everywhere except the agent workspace and a private temp directory; on kernels 6.7+ all TCP connect/bind is refused as well. The ruleset is applied inside the forked child, so Nubi itself stays unrestricted.
     - **macOS:** Seatbelt (`sandbox-exec`) with a deny-by-default profile that allows reads, allows writes only inside the workspace and private temp dir, and denies networking.
     - **Windows** uses a kill-on-close Job Object with limits of 32 processes and 1 GiB per terminal job. Nubi kills the child if assignment fails. Assignment follows spawn, leaving a window for descendants to escape. Filesystem and network access retain the Windows account's permissions.
   - On every platform the child receives a **sanitized environment** (no ambient tokens or proxy secrets), output is capped at 1 MiB per stream, and the whole process tree is killed on timeout.
   - Kernels without the required facility refuse to run the command (fail closed). `NUBI_TERMINAL_NO_SANDBOX=1` is the documented opt-out; the audit trail records which layer ran each command.

4. **Scoped autonomy (`supervised` / `balanced` / `autonomous`)**
   - Agents act through `nubi-action` directives in their answers: `remember_fact`, `write_file`, `run_command` and `delegate_task`.
   - Agent directives require their corresponding tool grant. Shell commands require `terminal_exec` and prior approval for the command at every autonomy level. Supervised file writes also require approval for the path. Treat memory, model output, skills and external tools as potentially hostile. Review commands and files before approving them.
   - Terminal and file actions started by the user from the UI run directly, inside the same OS sandbox.

5. **Authorized computer control (`system_tools.rs`)**
   - Screen capture, clipboard read and write, opening a URL or application, and system snapshots.
   - The `computer_control_policy` setting is `authorized` (default) or `disabled`; `disabled` blocks every action.

6. **Authenticated remote gateway (`gateway.rs`)**
   - Enabled by default on `127.0.0.1:1425`; the bind address, port and on/off state are changed from the **Remote Access** screen.
   - `/api/rpc` and `/ws` require the gateway token: 192 random bits formatted as `nubi_…`, generated on first start and kept in the vault. It can be rotated from the same screen.
   - Tokens are compared in **constant time**; rejected attempts are answered with HTTP `401`, written to `audit_logs`, and after 8 failures per minute the client address is rate-limited with `429`.
   - CORS and browser WebSocket upgrades require an explicit origin in `remote_allowed_origins`. HTTP uses a bearer header. Browser WebSockets offer `nubi` and `auth.<base64url-token>` subprotocols. Redact Authorization and Sec-WebSocket-Protocol headers from logs. Use TLS outside loopback. Existing sockets recheck authorization on events and incoming RPCs. The token grants broad control of the host.

7. **Content Security Policy (`tauri.conf.json`)**
   - The webview runs with a restrictive CSP: `default-src 'self'`, no inline scripts, no remote code, `object-src 'none'`, `form-action 'none'`. Model output is rendered as plain React nodes (`MessageContent`), never as HTML.

8. **Audit log (`audit_logs`)**
   - The log is append-only: the code only inserts and reads rows.
   - Recorded actions: agent create and delete, provider update and key removal, GitHub token and issue creation, remote access (rejected authentication, connected WebSocket, token reveal and rotation), terminal execution (including the sandbox layer used), workspace write and delete, agent file writes, memory storage, plugin installation, and computer control with its policy changes.
   - Not recorded today: permission decisions, file reads, MCP tool calls.

9. **Provider calls (`providers/`)**
   - Pages inspected for agents must use `http` or `https`, and provider requests go through `reqwest`, which refuses any other scheme.
   - Every turn is bounded: a connect timeout, a wait limit per provider and a total limit, and it can be stopped at any time.
   - `NUBI_DEBUG_STREAM=1` traces provider attempts and frames to stderr; it never prints the request or the key.

## Known Gaps

These are known and not yet fixed. Reports about them are welcome, and they are already on the roadmap:

- The ACP client does not surface `session/request_permission` requests from agents.
- Trusted Types are not enabled in the CSP yet (the markdown renderer is already injection-safe).
- On Windows use a dedicated standard account or a disposable VM for untrusted commands.

- **GitHub repository & advisories:** https://github.com/Junio243/nubi/security/advisories/new
- **Organization:** Alxia — https://alxia.me

## Unsigned Installers & Checksum Verification

Desktop installers produced during the `0.1.0-beta.x` experimental beta are **not yet digitally signed** (Windows SmartScreen and macOS Gatekeeper may display warnings, and macOS builds are not notarized). Before installing, download `SHA256SUMS.txt` from the GitHub release page and verify the installer hash:

- **Windows (PowerShell):** `Get-FileHash -Algorithm SHA256 .\Nubi_*.msi`
- **macOS / Linux:** `shasum -a 256 -c SHA256SUMS.txt` (or `sha256sum -c SHA256SUMS.txt`)

## Test profiles

Keep gateway tokens and provider credentials out of screenshots, traces, issue reports and test fixtures. A local test profile may still detect a signed-in CLI. Select the local template when a team preview must stay on the device.

## Reporting a Vulnerability

Please **do not** open a public issue for a security problem. Use GitHub's private vulnerability reporting instead: open the repository, go to **Security → Report a vulnerability** (or https://github.com/Junio243/nubi/security/advisories/new), and include steps to reproduce and impact. As a secondary private channel, you can email **[contato@alxia.me](mailto:contato@alxia.me)**. Reports reach the maintainers directly and are not visible to anyone else. We aim to acknowledge reports within 48 hours.
