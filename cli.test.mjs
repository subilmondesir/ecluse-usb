// Preuves du point d'entrée `cli.mjs` en SOUS-PROCESSUS (comme un utilisateur) : aide, version, erreurs d'usage, sorties JSON, codes de sortie, langues, absence de couleur hors terminal.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@^1";
import { fixerLangue } from "./i18n.mjs";
fixerLangue("en");

const CLI = new URL("./cli.mjs", import.meta.url).pathname;
const PERMS = ["--allow-read", "--allow-env", "--allow-run=lsblk,findmnt,udisksctl,lsof,sync,notify-send,gdbus,pkcheck,systemctl,journalctl,gnome-terminal,konsole,xterm"];
async function cli(args, env = {}) {
  const r = await new Deno.Command(Deno.execPath(), { args: ["run", ...PERMS, CLI, ...args], env: { PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin", DENO_DIR: Deno.env.get("DENO_DIR") ?? `${Deno.env.get("HOME")}/.cache/deno`, LANG: "C", HOME: "/nonexistent-home", ...env }, clearEnv: true, stdin: "null", stdout: "piped", stderr: "piped" }).output();
  const d = new TextDecoder(); return { code: r.code, out: d.decode(r.stdout), err: d.decode(r.stderr) };
}
const jsonl = (s) => s.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

Deno.test("cli : help (anglais par défaut, français avec --lang fr), version, codes", async () => {
  const en = await cli(["help"]); assertEquals(en.code, 0); assert(en.out.includes("Usage: ecluse-usb") && en.out.includes("Exit codes"));
  const fr = await cli(["help", "--lang", "fr"]); assert(fr.out.includes("Usage : ecluse-usb") && fr.out.includes("Codes de sortie"));
  assertEquals((await cli(["--help"])).code, 0); assertMatch((await cli(["--version"])).out, /^ecluse-usb \d+\.\d+\.\d+/); assertEquals(JSON.parse((await cli(["version", "--json"])).out).name, "ecluse-usb");
  assert((await cli(["help"], { LANG: "fr_FR.UTF-8" })).out.includes("Usage : "), "la locale française donne le français");
});
Deno.test("cli : erreurs d'usage → code 1, message sur stderr, rien sur stdout", async () => {
  for (const args of [["frobnicate"], ["list", "--nope"], ["--lang", "de", "list"], ["plan"], ["completions", "powershell"]]) { const r = await cli(args); assertEquals(r.code, 1, args.join(" ")); assertEquals(r.out, "", args.join(" ")); assert(r.err.length > 0); }
});
Deno.test("cli : list/plan/why --json sur la démonstration — JSON valide, schéma public, codes", async () => {
  const l = await cli(["list", "--demo", "--json"]); assertEquals(l.code, 0); const lj = JSON.parse(l.out); assertEquals([lj.schema, lj.disks.length, lj.disks[0].name], [1, 2, "sdb"]);
  const p = await cli(["plan", "sdb", "--demo", "--json"]); assertEquals(p.code, 0); assertEquals(JSON.parse(p.out).steps.map((s) => s.step), ["check_busy", "sync", "unmount", "power_off"]);
  const w = await cli(["why", "sdb", "--demo", "--json"]); assertEquals([w.code, JSON.parse(w.out).busy], [0, false]);
  const z = await cli(["plan", "zzz", "--demo", "--json"]); assertEquals(z.code, 2); assertEquals(JSON.parse(z.out).error, "disk_not_found");
});
Deno.test("cli : eject sans --yes ni terminal → refus (code 2, rien fait) ; avec --yes → flux JSON puis verdict « safe_to_unplug », code 0", async () => {
  const non = await cli(["eject", "sdb", "--demo"]); assertEquals(non.code, 2); assert(non.err.includes("--yes"));
  const oui = await cli(["eject", "sdb", "--demo", "--yes", "--json"]); assertEquals(oui.code, 0); const ev = jsonl(oui.out);
  assertEquals(ev.at(-1).state, "safe_to_unplug"); assertEquals(ev.filter((e) => e.type === "step" && e.state === "ok").map((e) => e.step), ["check_busy", "sync", "unmount", "power_off"]);
  assert(ev.every((e) => e.schema === 1));
});
Deno.test("cli : sortie lisible — sans terminal, aucun code ANSI ; français sur demande", async () => {
  const r = await cli(["list", "--demo"]); assert(!/\x1b\[/.test(r.out)); assert(r.out.includes("sdb") && r.out.includes("ejectable"));
  const e = await cli(["eject", "sdb", "--demo", "--yes"]); assert(!/\x1b\[/.test(e.out)); assert(e.out.includes("you can unplug"));
  const fr = await cli(["list", "--demo", "--lang", "fr"]); assert(fr.out.includes("rangeable"));
});
Deno.test("cli : completions bash/zsh/fish sur stdout ; sans commande ni terminal → message + liste, jamais d'interface cassée", async () => {
  for (const sh of ["bash", "zsh", "fish"]) { const r = await cli(["completions", sh]); assertEquals(r.code, 0); assert(r.out.includes("ecluse-usb"), sh); }
  const r = await cli(["--demo"]); assert(r.err.includes("needs a terminal")); assert(r.out.includes("sdb"));
});
