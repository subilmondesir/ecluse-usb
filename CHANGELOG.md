# Changelog

## 0.1.0 — first public release

* Safe-eject sequence (busy check → sync → unmount → lock → identity re-check → power off → confirm), all-or-nothing, never forced.
* Real-time terminal interface with five skins, ASCII fallback, bell and desktop notifications, abrupt-removal and likely-dirty-flag alarms.
* CLI: `list`, `plan`, `why`, `eject`, `watch`, `journal`, `doctor`, `install`, `uninstall`, `completions`, `help`, `version`; `--json` everywhere (schema 1); documented exit codes.
* Guard service (systemd user) that opens the interface when a USB disk is plugged in.
* MCP server on stdio: five read-only tools; a locked, opt-in eject tool.
* English and French.
* Tested by 141 hermetic tests and 80 mutants; exercised on one real machine (see the README for exactly what).
