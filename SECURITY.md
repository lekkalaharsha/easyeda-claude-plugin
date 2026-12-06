# Security

## What this software can do

The Claude Bridge extension lets a Claude Code session read and change the EasyEDA Pro project you have open: place and delete parts, edit the PCB, change design rules, and export manufacturing files. Treat access to the bridge like access to your design.

## Protections in place

- **Pairing (0.21+):** the server and the extension share a pairing code (stored in `~/.easyeda-bridge-pairing`, shown by `easyeda_bridge_status`, typed into EasyEDA once). On every connection both sides prove they know it with HMAC-SHA256 over a fresh random challenge; the code itself never crosses the socket. The server admits no extension that fails, and the extension serves a request only if it carries the session id (the challenge) of the connection whose server proof it checked, so a fake server squatting on the port, or a later connection that skips the handshake, gets nothing. Five wrong codes within a minute lock pairing for a minute. Delete the pairing file and restart Claude Code to get a new code.
- The MCP server listens on `127.0.0.1` only (default port 52741).
- Connections from ordinary websites are rejected by Origin; the EasyEDA desktop client and its own https origins are accepted (a script on one of those origins could still send wrong codes, see Limits).
- **Command-line route:** off by default (`EASYEDA_TRANSPORT=bridge`). With `auto` or `cli` the server may drive the open editor through `easyeda-pro invoke`, which needs no pairing code and keeps working after **Claude > Disconnect**. Enable it only on a machine you trust; the fixed handler list and the server's checkpoint and DRC gates still apply.
- Replies are accepted only from the admitted extension connection; a busy extension is never replaced by a new connection; a stale one is replaced only after it fails a ping.
- The extension answers a fixed allowlist of methods. It never evaluates code sent over the socket.
- Auto-connect on EasyEDA start only happens after you clicked **Connect** once (stored consent), and **Disconnect** clears it.
- Claude Code hooks ask before any tool whose name contains delete, modify, export or restore, and before bulk PCB edits (easyeda_pcb_place, move_component, auto_layout, auto_route, route_checked); fab export is denied unless the last DRC was clean; schematic delete/modify is denied without a schematic checkpoint from the last 15 minutes, and PCB delete/modify and bulk PCB edits without a PCB checkpoint from the last 30 minutes. Any design edit clears the recorded DRC, so export needs a fresh clean DRC. Restores refuse a checkpoint taken from a different page or PCB. The server additionally refuses edits when the last checkpoint is of another page or PCB, and export when the last clean DRC was of another PCB (the state file is shared by all projects).
- The log (`~/.easyeda-bridge.log`) is sanitised; backups are written to `~/easyeda-backups` with validated file names, and on Linux and macOS the state, log, backup and report files are created readable by you only.
- `easyeda_review_file` reads only `.enet` files up to 30 MB and refuses network paths.

See `docs/threat-model.md` for the full list of threats, what answers each, and what is not covered (including design text as an attack surface).

## Limits

- Pairing protects against other local processes and web pages, **not** against malware running as your own user account: such a program can read `~/.easyeda-bridge-pairing` (and could drive EasyEDA directly anyway).
- A local process can deliberately send wrong codes to trigger the one-minute lockout (denial of service, no data exposure).
- Pairing and status work live on EasyEDA Pro 4.1.126; the five-wrong-codes lockout and reconnect after a restart are covered by tests with a fake extension only.

Do **not** enable EasyEDA's "Run API Gateway" extension alongside this plugin: it exposes an endpoint that runs arbitrary code in the editor.

## Reporting a vulnerability

Please report privately to the maintainers (open a private security advisory on the GitHub repository (Security tab > Report a vulnerability)) and do not file a public issue with exploit details. We aim to respond within 7 days.
