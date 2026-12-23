#!/usr/bin/env -S deno run
// ECLUSE-USB — point d'entrée : `ecluse-usb [commande] [options]` (voir `ecluse-usb help`). Sans commande : l'interface en temps réel. Chaque commande a une sortie lisible ET `--json` (schéma public : schema.mjs).
// Codes de sortie : 0 ok · 1 usage · 2 refusé · 3 échec · 4 démonté mais non éteint · 5 environnement. Les ERREURS vont sur stderr ; STDOUT ne porte que le résultat (ou le flux JSON).
import { PEAUX, chargerPeau, detecter, doux, gras, sens, z } from "./vendor/scene-terminal/mod.mjs";
import { demarrerGardien } from "./gardien-cli.mjs";
import { cmdDoctor, cmdEject, cmdJournal, cmdList, cmdPlan, cmdWatch, cmdWhy, UsageError, analyserArgs } from "./commandes.mjs";
import { completions, SHELLS } from "./completions.mjs";
import { montes } from "./coeur.mjs";
import { ioDemo } from "./demo.mjs";
import { detecterLangue, fixerLangue, t } from "./i18n.mjs";
import { cmdInstall, PERMISSIONS_GARDIEN } from "./installer.mjs";
import { dossier, ligne } from "./journal.mjs";
import { EXIT, evenementJson } from "./schema.mjs";
import { dossierMarqueurs, fichiersReels, poser, propres } from "./marqueurs.mjs";
import { entreeRangement } from "./journal.mjs";
import { ioABlanc, ioReel, lancerCommande, notifier, optionsMontage } from "./systeme.mjs";
import { lancer, touchesStdin } from "./tui.mjs";
import { libelle } from "./vue.mjs";

export const VERSION = "0.1.1";
const enc = new TextEncoder();
const out = (/** @type {string} */ s) => Deno.stdout.writeSync(enc.encode(s + "\n")), err = (/** @type {string} */ s) => Deno.stderr.writeSync(enc.encode(s + "\n"));
const envDe = () => Object.fromEntries(["ECLUSE_USB_LANG", "LC_ALL", "LC_MESSAGES", "LANG", "XDG_SESSION_TYPE", "XDG_RUNTIME_DIR", "XDG_STATE_HOME", "HOME", "NO_COLOR"].map((k) => [k, Deno.env.get(k)]));

/** @param {string[]} argv @returns {Promise<number>} le code de sortie */
export async function main(argv) {
  const env = envDe();
  /** @type {ReturnType<typeof analyserArgs>} */ let a;
  try { a = analyserArgs(argv); } catch (e) { fixerLangue(detecterLangue(env)); if (e instanceof UsageError) { err(`ecluse-usb: ${e.message}`); return EXIT.USAGE; } throw e; }
  const lg = a.flags.lang; if (lg !== undefined && lg !== "fr" && lg !== "en") { err("ecluse-usb: --lang fr|en"); return EXIT.USAGE; }
  fixerLangue(typeof lg === "string" ? lg : detecterLangue(env));
  const json = a.flags.json === true, cmd = a.cmd, dossierJournal = dossier(env);
  if (a.flags.help || cmd === "help") { out(t("help.main")); return EXIT.OK; }
  if (a.flags.version || cmd === "version") { out(json ? JSON.stringify({ name: "ecluse-usb", version: VERSION }) : t("cli.version", { v: VERSION })); return EXIT.OK; }
  if (cmd === "completions") { const s = completions(a.pos[0] ?? ""); if (!s) { err(`ecluse-usb: completions ${SHELLS.join("|")}`); return EXIT.USAGE; } out(s.trimEnd()); return EXIT.OK; }
  if (cmd === "guard") { await demarrerGardien(); return EXIT.FAILED; }
  if (cmd === "mcp") { const { servirMcp } = await import("./mcp.mjs"); return await servirMcp({ env }); }

  const reel = a.flags.demo ? ioDemo({ pause: 0 }) : ioReel();
  const marq = { dossier: dossierMarqueurs(env), fichiers: fichiersReels(), maintenant: Date.now }, propresFn = () => propres(marq), poserFn = (/** @type {string} */ nom) => poser(nom, marq);
  const deps = { propres: propresFn, io: reel, executer: a.flags.demo ? (/** @type {string[]} */ argv, /** @type {number} */ d) => reel.executer(argv, d) : lancerCommande, env, journalTexte: async () => (dossierJournal ? await Deno.readTextFile(`${dossierJournal}/journal.jsonl`).catch(() => "") : "") };
  const couleur = !a.flags["no-color"] && !env.NO_COLOR && Deno.stdout.isTerminal();
  const peau = await chargerPeau("basalte"), ctx = { couleur: couleur ? detecter({ terminal: true }).couleur : "none", cols: 100, peau };
  const c = { ok: (/** @type {string} */ s) => `${sens(ctx, "ok")}${gras(ctx.couleur)}${s}${z(ctx.couleur)}`, warn: (/** @type {string} */ s) => `${sens(ctx, "warn")}${s}${z(ctx.couleur)}`, bad: (/** @type {string} */ s) => `${sens(ctx, "bad")}${gras(ctx.couleur)}${s}${z(ctx.couleur)}`, dim: (/** @type {string} */ s) => `${doux(ctx.couleur)}${s}${z(ctx.couleur)}` };
  const afficher = (/** @type {{code:number, json:any, lignes:string[]}} */ r) => { if (json) out(JSON.stringify(r.json)); else for (const l of r.lignes) out(l); return r.code; };
  const disque = a.pos[0];
  const requiert = () => { if (!disque) { err(`ecluse-usb: ${t("cli.err.missing_disk")}`); return false; } return true; };

  switch (cmd) {
    case "list": return afficher(await cmdList(deps));
    case "plan": return requiert() ? afficher(await cmdPlan(disque, deps)) : EXIT.USAGE;
    case "why": return requiert() ? afficher(await cmdWhy(disque, deps)) : EXIT.USAGE;
    case "journal": return afficher(await cmdJournal(Number(disque) || 20, deps));
    case "doctor": {
      const r = await cmdDoctor(deps);
      if (json) out(JSON.stringify(r.json)); else for (const l of r.lignes) out(l.replace(/^✔/, c.ok("✔")).replace(/^⚠/, c.warn("⚠")).replace(/^✘/, c.bad("✘")));
      return r.code;
    }
    case "eject": {
      if (!requiert()) return EXIT.USAGE;
      const blanc = a.flags["dry-run"] === true, oui = a.flags.yes === true, tty = Deno.stdin.isTerminal();
      if (!blanc && !oui && !tty) { err(`ecluse-usb: ${t("cli.eject.need_yes")}`); return EXIT.REFUSED; }
      if (blanc && !json) out(c.warn(t("cli.eject.dry")));
      const r = await cmdEject(disque, { ...deps, io: blanc ? ioABlanc(reel) : reel }, {
        io: blanc ? ioABlanc(reel) : reel,
        confirmer: blanc || oui ? undefined : async (x) => { const rep = (prompt(t("cli.eject.confirm", { disk: x.nom, n: montes(x).length })) ?? "").trim().toLowerCase(); return ["y", "yes", "o", "oui"].includes(rep); },
        sur: async (ev, d) => {
          if (ev.t === "etape" && ev.etape === "eteindre" && ev.etat === "en-cours" && !blanc && !a.flags.demo) await poserFn(d.nom);   // AVANT l'extinction : un observateur qui voit le disque disparaître sait que c'est propre
          if (json) { out(JSON.stringify(evenementJson(ev))); return; }
          if (ev.t === "etape" && ev.etat !== "en-cours") out(`${ev.etat === "ok" ? c.ok("✔") : ev.etat === "refus" ? c.warn("⚠") : c.bad("✘")} ${libelle(ev, d)}${ev.detail ? c.dim("  " + ev.detail) : ""}`);
          if (ev.t === "verdict") out((ev.etat === "debranchable" ? c.ok : ev.etat === "demonte-non-eteint" ? c.warn : c.bad)(ev.raison));
        },
      });
      if (dossierJournal && !a.flags.demo && r.carte && r.carte.evts.length > 0) { try { await Deno.mkdir(dossierJournal, { recursive: true }); await Deno.writeTextFile(`${dossierJournal}/journal.jsonl`, ligne(entreeRangement(r.carte, { mode: blanc ? "blanc" : null, maintenant: Date.now() })), { append: true }); } catch { /* le journal est un confort */ } }
      if (!json && r.json?.error) out(r.lignes.join("\n"));
      if (json && r.json?.error) out(JSON.stringify(r.json));
      return r.code;
    }
    case "watch": {
      const ctl = new AbortController(); Deno.addSignalListener("SIGINT", () => ctl.abort());
      if (!json) out(t("cli.watch.header"));
      await cmdWatch(deps, { signal: ctl.signal, intervalleMs: Number(a.flags.interval) || 1000, sur: (e) => out(json ? JSON.stringify(e) : `${new Date().toTimeString().slice(0, 8)}  ${String(e.type).padEnd(18)} ${e.disk ?? (e.disks ? `${e.disks.length} disk(s)` : "")}`) });
      return EXIT.OK;
    }
    case "install": case "uninstall": {
      const home = env.HOME ?? "", exe = Deno.execPath(), source = /(^|\/)deno(\.exe)?$/.test(exe);
      const cli = new URL("./cli.mjs", import.meta.url).pathname;
      const lanceur = source ? [exe, "run", ...PERMISSIONS_GARDIEN, cli, "guard"] : [exe, "guard"];
      const r = await cmdInstall(deps, { oui: a.flags.yes === true, retirer: cmd === "uninstall", lanceur, dossier: `${home}/.config/systemd/user`,
        fichiers: { lire: (p) => Deno.readTextFile(p).catch(() => null), ecrire: async (p, x) => { await Deno.mkdir(p.replace(/\/[^/]+$/, ""), { recursive: true }); const tmp = `${p}.tmp.${Deno.pid}`; await Deno.writeTextFile(tmp, x); await Deno.rename(tmp, p); }, supprimer: (p) => Deno.remove(p) } });
      return afficher(r);
    }
    default: break;
  }

  // sans commande : l'interface en temps réel (ou, hors terminal, la liste)
  if (!Deno.stderr.isTerminal() || !Deno.stdin.isTerminal()) { err(`ecluse-usb: ${t("cli.need_terminal")}`); return afficher(await cmdList(deps)); }
  const demo = a.flags.demo === true, blanc = a.flags["dry-run"] === true, skin = typeof a.flags.skin === "string" && PEAUX.includes(a.flags.skin) ? a.flags.skin : "basalte";
  const peaux = Object.fromEntries(await Promise.all(PEAUX.map(async (n) => [n, await chargerPeau(n)])));
  const io = blanc && !demo ? ioABlanc(reel) : reel;
  const ecrire = (/** @type {string} */ s) => { Deno.stderr.writeSync(enc.encode(s)); };
  const pidFichier = `${env.XDG_RUNTIME_DIR ?? `/run/user/${Deno.uid()}`}/ecluse-usb.pid`;
  try { Deno.writeTextFileSync(pidFichier, String(Deno.pid)); } catch { /* sans fichier de pid, le gardien pourrait rouvrir une fenêtre : sans gravité */ }
  Deno.stdin.setRaw(true); ecrire("\x1b[?1049h\x1b[?25l");
  try {
    await lancer({
      io, peau: peaux[skin], peaux, peauNom: skin, mode: demo ? "demo" : blanc ? "blanc" : null, auto: a.flags.auto === true, ecrire, intervalleMs: Number(a.flags.interval) || 500,
      selection: typeof a.flags.select === "string" ? a.flags.select : undefined, entrees: touchesStdin(Deno.stdin),
      journaliser: demo || !dossierJournal ? undefined : async (e) => { await Deno.mkdir(dossierJournal, { recursive: true }); await Deno.writeTextFile(`${dossierJournal}/journal.jsonl`, ligne(e), { append: true }); },
      caps: () => { const k = detecter(); return { vivant: k.vivant, couleur: k.couleur, cols: k.cols, rows: k.rows, utf8: k.utf8 }; },
      options: demo ? async () => ({}) : optionsMontage, propres: propresFn, marquer: demo ? undefined : poserFn, notifier: (n) => notifier(n, ecrire),
      surTouche: (k) => { if (demo && k === "b" && "retraitBrutal" in reel) /** @type {any} */ (reel).retraitBrutal(/** @type {any} */ (reel).blocs[0]?.name ?? ""); },
    });
  } finally { try { Deno.removeSync(pidFichier); } catch { /* déjà retiré */ } ecrire("\x1b[?25h\x1b[?1049l"); try { Deno.stdin.setRaw(false); } catch { /* déjà restauré */ } }
  return EXIT.OK;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
