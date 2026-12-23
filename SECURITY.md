# Security policy

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** (Security → “Report a vulnerability”) on this repository. Do not open a public issue for a security problem.
You will get an acknowledgement as soon as a maintainer can, and credit in the fix unless you prefer otherwise.

## Threat model

ECLUSE-USB runs **as your user**: no root, no `sudo`, no setuid helper, no listening network socket. It talks to the system through `udisksctl` (UDisks2, authorised by polkit),
`lsblk`, `findmnt` and `lsof`. What it is designed to prevent is *data loss by mistake* — ejecting the wrong disk or a busy disk — not a hostile local user.

* **Wrong disk.** Only USB-bus disks are eligible; any disk carrying `/`, `/home`, `/boot`, `/var`, `/usr`, `/opt`, `/etc`, `/tmp` or swap is refused (including inside encrypted volumes).
  The disk's identity is re-checked immediately before power-off. Device names are validated against a strict pattern before they reach a command line, and commands are argument arrays (no shell).
* **Busy disk.** Processes using a disk are *named*, never signalled. An unmount is never forced.
* **AI agents (MCP).** Read-only by default. The eject tool is absent unless the server's environment sets `ECLUSE_USB_MCP_ALLOW_EJECT=1`, then still requires a fresh fingerprint and `confirm: true`, and rehearses unless `dry_run: false`.
* **Permissions.** From source, Deno permissions are granted by name (read/write paths, the exact programs it may run); `--allow-all` is never used (a test fails if it appears). The compiled binary has a fixed list — see the README.
* **Supply chain.** No runtime dependency. Tests use `@std/assert` from JSR. Release binaries come with SHA-256 checksums built by the CI workflow in this repository.
* **Privacy.** The journal records disk names (`sdb`), sizes and partition filesystems — **not** volume labels, mount points or serial numbers.

## Known limits

* A local user able to run commands as you can of course eject your disks; ECLUSE-USB is not a sandbox.
* The guard trusts the system D-Bus for UDisks2 events.
* Only one machine has been exercised on real hardware so far; see the README before relying on it for irreplaceable data. Keep backups.
