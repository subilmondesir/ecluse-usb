# Changelog

## 0.1.1

* **Fixed (found on real hardware):** `ecluse-usb watch` reported an *abrupt removal* right after a clean `ecluse-usb eject` run from another terminal — polling can miss the short “unmounted” state. Ejecting processes now drop a tiny marker file (disk name and time, under `$XDG_RUNTIME_DIR/ecluse-usb/ejected`) **before** powering off; `watch` and the open interface treat a removal with a fresh marker as clean, and wait a short grace period before announcing an abrupt removal.
* `eject` on the command line now writes the eject journal (as the interface does).
* Interface header: “1 USB disk” / “2 USB disks” (no more “disk(s)”). `plan` quotes paths containing spaces so commands can be pasted safely.

## 0.1.0 — first public release

* Safe-eject sequence (busy check → sync → unmount → lock → identity re-check → power off → confirm), all-or-nothing, never forced.
* Real-time terminal interface with five skins, ASCII fallback, bell and desktop notifications, abrupt-removal and likely-dirty-flag alarms.
* CLI: `list`, `plan`, `why`, `eject`, `watch`, `journal`, `doctor`, `install`, `uninstall`, `completions`, `help`, `version`; `--json` everywhere (schema 1); documented exit codes.
* Guard service (systemd user) that opens the interface when a USB disk is plugged in.
* MCP server on stdio: five read-only tools; a locked, opt-in eject tool.
* English and French.
* Tested by 154 hermetic tests and 87 mutants; exercised on one real machine (see the README for exactly what).
