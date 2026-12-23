## What and why

## Checklist
- [ ] `deno task test` passes
- [ ] `bash test.sh` passes (every mutant is killed); a safety change adds a mutant
- [ ] No `--allow-all`, `sudo`, forced unmount or shell string built from input
- [ ] Messages added to **both** `lang-en.mjs` and `lang-fr.mjs`
- [ ] JSON changes are additive (or `SCHEMA` is bumped)
