# ECLUSE-USB

**Eject USB disks the safe way — one keystroke, a proof on screen, and an alarm when a disk disappears while mounted.**

ECLUSE-USB is a small Linux tool (terminal UI + scriptable CLI + optional background guard + optional MCP server) for people who have lost data or been stuck with a
read-only “dirty” NTFS stick after pulling a drive too early. It does what a careful person does by hand — check who uses the disk, flush, unmount each partition, power the
whole disk off — **in the right order, refusing at the first sign of trouble, and telling you plainly when it is safe to unplug.**

> **Status: 0.1.0 (beta).** It has been run on **one** machine so far (see [What is proven](#what-is-proven-and-what-is-not)). Testers on other desktops and distributions are very welcome.

```
╭─ ▶ sdb ───────────────────────────────────────────────────────── 114.6 GB · USB ─╮
│ sdb1     NTFS      114.0 GB  ● mounted  MY STICK                                  │
│                                                                                    │
│     Users    ─     Flush     ─    Unmount    ─    Power off                        │
│       ✔               ⠹               ·                ·                          │
│ Eject ██████████──────────────────────────  1/4                                    │
│ ◼  DO NOT UNPLUG — eject in progress                                               │
╰────────────────────────────────────────────────────────────────────────────────────╯
```
*(abridged excerpt of the interface while ejecting a USB stick.)*

## What it does

* **Safe sequence, all or nothing.** (1) Who is using the disk? (named, **never killed**) → (2) `sync` → (3) unmount each partition (**never forced**: no `-f`, no `-l`) →
  (4) lock encrypted volumes → (5) re-check the disk is still the same one → (6) `udisksctl power-off` on the *whole* disk → (7) confirm it disappeared. The first failure stops everything.
* **Never touches the system disk.** Only USB-bus disks are eligible, and any disk carrying `/`, `/home`, `/boot`, `/var`, `/usr`, `/opt`, `/etc`, `/tmp` or swap is refused, even over USB.
* **Alarms.** *Abrupt removal* (a disk vanished while mounted), *likely dirty flag* (an NTFS volume mounted read-only), arrivals — with in-terminal bell, desktop notification and a journal.
* **Opens by itself.** An optional user service (“guard”) opens the interface when a USB disk is plugged in. It stays quiet for disks that were already plugged in when it started.
* **Rehearsal mode.** `--dry-run` reads the real system but only *plays* the writes on a copy.
* **Scriptable.** Every command has `--json` (stable, versioned, English identifiers) and documented exit codes.
* **Agent-ready.** `ecluse-usb mcp` is an [MCP](https://modelcontextprotocol.io) server over stdio: read-only tools by default; the eject tool is absent unless you enable it.
* **English and French** (`--lang fr|en`, or follows your locale).

## Install

**From a [release](https://github.com/subilmondesir/ecluse-usb/releases) (single binary, Linux x86_64 / aarch64, ~110 MB, SHA-256 checksums provided):**

```bash
sha256sum -c ecluse-usb-x86_64-unknown-linux-gnu.sha256
install -m 0755 ecluse-usb-x86_64-unknown-linux-gnu ~/.local/bin/ecluse-usb
ecluse-usb doctor        # is everything it needs present?
```

**From source (needs [Deno](https://deno.com) 2.x, no other dependency):** `deno task run`. All permissions are listed by name in `deno.json` — never `--allow-all`.

**Requirements:** `udisks2`, `util-linux` (`lsblk`, `findmnt`), `lsof`, polkit. Optional: `libnotify-bin` (notifications), a terminal among `gnome-terminal` / `konsole` / `xterm` (guard window), systemd user session.

## Use

```bash
ecluse-usb                      # the real-time interface (↑↓ choose · ⏎ eject · p skin · x dismiss alert · q quit)
ecluse-usb list                 # USB disks, partitions, eligibility
ecluse-usb plan sdb             # the exact commands that WOULD run — nothing is executed
ecluse-usb why sdb              # who is using it (never kills anything)
ecluse-usb eject sdb --dry-run  # rehearse
ecluse-usb eject sdb --yes      # do it
ecluse-usb watch --json         # event stream: arrival, removal, abrupt removal
ecluse-usb journal 20           # what happened, and when
ecluse-usb doctor               # environment check (exit 5 if something essential is missing)
ecluse-usb install --yes        # install the guard as a systemd *user* service (without --yes: shows the unit, writes nothing)
ecluse-usb uninstall --yes
ecluse-usb completions bash     # also zsh, fish
```

**Exit codes:** `0` ok · `1` usage · `2` refused (not eligible, busy, not confirmed) · `3` failed · `4` unmounted but not powered off · `5` environment problem.

### MCP (AI assistants)

```bash
claude mcp add ecluse-usb -- ecluse-usb mcp        # or, in any MCP client: {"command": "ecluse-usb", "args": ["mcp"]}
```

Tools: `usb_list`, `usb_plan` (returns a fingerprint), `usb_why_busy`, `usb_journal`, `usb_doctor` — all read-only. `usb_eject` **does not exist** unless the server runs with
`ECLUSE_USB_MCP_ALLOW_EJECT=1`; even then it needs the fingerprint from `usb_plan` (the disk has not changed), `confirm: true`, and it **rehearses by default** (`dry_run: true`).
The same guard as the CLI applies whatever the agent says.

## What is proven, and what is not

**Proven by automated tests (hermetic: fake disks and fake tools, no hardware).** Replay everything with `deno task test` (154 tests) and `bash test.sh` (the same plus **87 mutants**:
each one deliberately breaks a safety rule — for example “accept a non-USB disk”, “force the unmount”, “skip the re-check before power-off” — and the suite must turn red).

| Claim | Where it is proven |
|---|---|
| Refuses non-USB disks and any disk carrying a system mount, even hidden inside an encrypted volume | `coeur.test.mjs` (guard) |
| Fixed order; stops at the first failure; never powers off before every partition is seen unmounted | `coeur.test.mjs` (sequence) |
| Never forces an unmount; commands are argument arrays, not shell strings | `coeur.test.mjs` (commands) |
| Names the processes using a disk and never kills them; a missing/timed-out `lsof` is *not* read as “free” | `coeur.test.mjs`, `commandes.test.mjs` (`why`) |
| Re-checks the disk identity right before power-off (a swapped disk is not powered off) | `coeur.test.mjs` |
| “You can unplug” is shown only on the sequencer's verdict; “DO NOT UNPLUG” during any eject | `vue.test.mjs` |
| Detects abrupt removal, likely dirty flag; the disk being ejected never triggers a false abrupt-removal alarm | `vue.test.mjs` (model) |
| `--dry-run` executes no write | `systeme.test.mjs`, `commandes.test.mjs` |
| JSON is valid, versioned, in English, and leaks no internal identifiers | `commandes.test.mjs`, `cli.test.mjs` |
| `install` is idempotent, writes only the unit file, and its simulation writes nothing | `commandes.test.mjs` |
| The guard opens one window per arrival, none for disks already present, never two at once | `gardien.test.mjs` |
| MCP: stdout is pure JSON-RPC; eject tool absent/locked; fingerprint + confirmation + dry-run default | `mcp.test.mjs` |
| English and French catalogues have the same keys and placeholders; the English screen contains no French | `i18n.test.mjs` |

**Observed on real hardware — one machine:** Ubuntu with GNOME on Wayland, UDisks2 2.10.1, Deno 2.9.9, one NTFS USB stick.
polkit allowed `power-off` without a password both from a terminal and from the guard service; ejecting the stick through the interface went through all four steps (as reported by the maintainer);
re-plugging it opened the guard window with bell and notification; the **x86_64 release binary** downloaded from GitHub passed its SHA-256 check and ran `doctor` correctly (maintainer, 2026-12-23); a 1 TB multi-partition disk was *planned* in rehearsal mode. The 0.1.0 CLI commands `doctor`, `list`, `plan`, `why` and `eject --dry-run` ran correctly against two real USB disks (the 1 TB disk with six partitions and the NTFS stick) — `plan` and `--dry-run` execute nothing. `ecluse-usb eject` then ran **for real** on both (as reported by the maintainer, 2026-12-23): the NTFS stick (4 steps) and the 1 TB disk with four mounted partitions (13 steps), each ending with “you can unplug”.

**Not yet proven — please help:** **the aarch64 release binary has never been run on aarch64 hardware** (it is built by the CI workflow); KDE / XFCE / X11 / other distributions; ext4, exFAT, btrfs and LUKS volumes *ejected for real* (only NTFS has been); SD-card readers and USB-NVMe bridges;
the CLI sub-commands `install` and `mcp` against systemd and MCP clients, and `watch` after its 0.1.1 fix (the first real run, on 0.1.0, exposed a false “abrupt removal” after a clean eject from another terminal; fixed with eject markers and checked against fakes only) (they are tested against fake ones; the compiled binary was exercised on a machine without USB disks).

**What it cannot do — said plainly:**

* It **cannot stop you pulling a cable.** It makes the right gesture easy and shouts about the wrong one.
* It **cannot read** the NTFS “dirty” flag without root. It *infers* a probable dirty flag when an NTFS volume is mounted read-only although the disk is not.
* After a clean unmount nothing sets the dirty flag; ECLUSE-USB reports “unmounted cleanly”, not “the flag is clear”.
* A compiled binary carries a fixed permission list (Deno) that includes write access under `/home` and `/run/user`; the code writes only the PID file, the journal and (for `install`) the systemd user unit.
  Running from source narrows this to exact paths.
* Cosmetic: when run through `deno task`, Deno prints `Info Failed to resolve 'konsole' for allow-run…` on stderr for terminals you do not have installed. It is harmless (stdout is untouched) and absent from the compiled binary only if all listed programs exist.
* It is a v0.1.0: internal identifiers and many code comments are still in French (the public JSON schema and the user interface are English/French by design). Translation of the internals is on the roadmap.

## Where things live

`coeur.mjs` pure decision core and sequencer (the safety lives here) · `modele.mjs` / `vue.mjs` / `tui.mjs` interface · `commandes.mjs` / `cli.mjs` CLI · `schema.mjs` public JSON ·
`gardien*.mjs` guard · `mcp.mjs` MCP server · `installer.mjs` systemd unit · `i18n.mjs` + `lang-*.mjs` catalogues · `vendor/` trimmed terminal kit and skins · `contrib/` example unit.

## Contributing, security, licence

[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) · Apache License 2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)).
When you open an issue, paste the output of `ecluse-usb doctor`.
