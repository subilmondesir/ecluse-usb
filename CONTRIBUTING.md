# Contributing

Thank you for helping. The most useful contribution right now is **a test on your machine**.

## Test it on your setup (no code needed)

1. `ecluse-usb doctor` — paste the output in an issue (use the “Environment report” template), whatever the result.
2. `ecluse-usb eject <disk> --dry-run` then, on a disk you can afford to lose, `ecluse-usb eject <disk> --yes`. Tell us the desktop (KDE/XFCE/GNOME…), X11 or Wayland, the distribution, the filesystem(s), and what you saw.
3. If a disk was refused that should not have been (or the reverse), include `ecluse-usb list --json`.

## Develop

```bash
deno task test      # the whole suite (hermetic: no hardware needed)
bash test.sh        # the suite, then every mutant must turn it red
deno task run --demo      # try the interface with fake disks, no contact with your system
```

Rules of the house:

* **Safety lives in `coeur.mjs`.** A change there needs a test that fails without it, and a mutant in `test.sh` (a one-line sabotage that the suite must catch).
* **Pure functions first.** `vue.mjs`, `modele.mjs`, `schema.mjs` render and decide; anything that touches the system goes through the injected `io` / `executer` so it can be faked.
* **Never** `--allow-all`, `sudo`, a forced unmount, or a shell string built from user input.
* **Messages** are in `lang-en.mjs` and `lang-fr.mjs`; `deno task test` fails if the catalogues drift. New language: add `lang-xx.mjs`, register it in `i18n.mjs`.
* **JSON** output is a public API: change `schema.mjs` additively, bump `SCHEMA` on a breaking change.
* **Known debt:** internal identifiers and many comments are in French. Translating them is welcome as small, mechanical, test-backed pull requests.

By contributing you agree your work is released under the Apache License 2.0.
