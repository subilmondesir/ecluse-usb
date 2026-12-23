// ECLUSE-USB — les COMMANDES du CLI (list, plan, why, eject, journal, watch, doctor) : chacune reçoit ses dépendances (io, exécuteur, environnement, horloge) et rend des DONNÉES
// (objet JSON public, lignes lisibles, code de sortie). Aucune ne lit l'écran ni ne quitte le processus : cli.mjs imprime et sort. Tout est donc testable avec de faux outils.

import { aPlat, commande, comparer, empreinte, inventaire, montes, occupants, refus, sequence } from "./coeur.mjs";
import { carte, evenement } from "./modele.mjs";
import { t } from "./i18n.mjs";
import { analyser as analyserJournal, formater } from "./journal.mjs";
import { EXIT, SCHEMA, codeDeVerdict, disqueJson, empreintePublique, entreeJson, evenementJson, planJson, surveillanceJson } from "./schema.mjs";

/** @typedef {import("./coeur.mjs").IO} IO */
/** @typedef {{io:IO, executer:(argv:string[], delaiSec:number)=>Promise<{code:number, sortie:string}>, env:Record<string,string|undefined>, journalTexte:()=>Promise<string>, maintenant?:()=>number, propres?:()=>Promise<Set<string>>}} Deps */
/** @typedef {{code:number, json:any, lignes:string[], carte?:import("./modele.mjs").Carte}} Resultat */

export const COMMANDES = Object.freeze(["list", "plan", "why", "eject", "watch", "journal", "doctor", "install", "uninstall", "guard", "mcp", "completions", "version", "help"]);
const DRAPEAUX_BOOL = ["json", "yes", "dry-run", "auto", "demo", "no-color", "help", "version"];
const DRAPEAUX_VALEUR = ["lang", "skin", "select", "interval"];

/** Erreur d'usage (code 1). */
export class UsageError extends Error {}

/**
 * Analyse la ligne de commande. PUR. Alias : `--a-blanc` = `--dry-run`, `--peau` = `--skin`.
 * @param {string[]} argv @returns {{cmd:string|null, pos:string[], flags:Record<string,string|boolean>}}
 */
export function analyserArgs(argv) {
  /** @type {Record<string,string|boolean>} */ const flags = {}; /** @type {string[]} */ const pos = [];
  const alias = /** @type {Record<string,string>} */ ({ "a-blanc": "dry-run", peau: "skin", h: "help", v: "version" });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--") || (a.startsWith("-") && a.length === 2)) {
      let [nom, val] = a.replace(/^--?/, "").split("=", 2); nom = alias[nom] ?? nom;
      if (DRAPEAUX_BOOL.includes(nom)) { if (val !== undefined) throw new UsageError(t("cli.err.flag_no_value", { flag: nom })); flags[nom] = true; }
      else if (DRAPEAUX_VALEUR.includes(nom)) { const v = val ?? argv[++i]; if (v === undefined || v.startsWith("--")) throw new UsageError(t("cli.err.flag_needs_value", { flag: nom })); flags[nom] = v; }
      else throw new UsageError(t("cli.err.unknown_flag", { flag: a }));
    } else pos.push(a);
  }
  const cmd = pos[0] && COMMANDES.includes(pos[0]) ? /** @type {string} */ (pos.shift()) : pos[0] === undefined ? null : (() => { throw new UsageError(t("cli.err.unknown_cmd", { cmd: pos[0] })); })();
  return { cmd, pos, flags };
}

/** @param {Deps} d @returns {Promise<import("./coeur.mjs").Disque[]>} */
async function disquesUsb(d) { return inventaire(await d.io.inventaire()).filter((x) => x.usb); }
/** @param {Deps} d @param {string} nom */
async function trouver(d, nom) { return (await disquesUsb(d)).find((x) => x.nom === nom.replace(/^\/dev\//, "")); }
/** @param {string} nom @returns {Resultat} */
const introuvable = (nom) => ({ code: EXIT.REFUSED, json: { schema: SCHEMA, error: "disk_not_found", disk: nom }, lignes: [t("cli.err.no_disk", { disk: nom })] });
/** @param {number} o @returns {string} */
const go = (o) => (o >= 1e9 ? `${(o / 1073741824).toFixed(1)} GB` : `${Math.max(1, Math.round(o / 1048576))} MB`);

/** `list` : les disques USB et leur éligibilité. @param {Deps} d @returns {Promise<Resultat>} */
export async function cmdList(d) {
  const ds = await disquesUsb(d);
  /** @type {string[]} */ const L = [];
  if (ds.length === 0) L.push(t("cli.list.none"));
  for (const x of ds) {
    const r = refus(x);
    L.push(`${x.nom.padEnd(8)} ${go(x.taille).padStart(9)}  USB  ${r.length === 0 ? t("cli.list.eligible") : t("cli.list.protected", { raisons: r.map((y) => y.message).join("; ") })}`);
    for (const p of aPlat(x.enfants).reverse()) L.push(`  ${p.nom.padEnd(10)} ${(p.fstype ?? "-").padEnd(10)} ${go(p.taille).padStart(9)}  ${p.montages.length ? `${t("card.mounted")}  ${p.montages[0]}` : t("card.not_mounted")}`);
  }
  return { code: EXIT.OK, json: { schema: SCHEMA, disks: ds.map((x) => disqueJson(x, refus(x))) }, lignes: L };
}

/** Une commande affichée comme un shell la relirait : les arguments à espaces ou caractères spéciaux sont entre apostrophes (copier-coller sûr). @param {string[]} argv @returns {string} */
export function citer(argv) { return argv.map((a) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(" "); }

/** `plan` : ce qui serait fait, commandes exactes comprises (rien n'est exécuté). @param {string} nom @param {Deps} d @returns {Promise<Resultat>} */
export async function cmdPlan(nom, d) {
  const x = await trouver(d, nom); if (!x) return introuvable(nom);
  const r = refus(x), pj = planJson(x, r);
  /** @type {string[]} */ const L = [];
  if (r.length) L.push(t("cli.plan.refused", { disk: x.nom, raisons: r.map((y) => y.message).join("; ") }));
  else { L.push(t("cli.plan.title", { disk: x.nom, n: pj.mounted_partitions })); pj.steps.forEach((s, i) => L.push(`  ${i + 1}. ${t(`step.${stepInterne(s.step)}`)}  →  ${citer(s.command)}`)); }
  return { code: r.length ? EXIT.REFUSED : EXIT.OK, json: pj, lignes: L };
}
/** @param {string} publique @returns {string} */
function stepInterne(publique) { return ({ check_busy: "occupation", sync: "synchroniser", unmount: "demonter", lock: "verrouiller", power_off: "eteindre" })[/** @type {"sync"} */ (publique)] ?? publique; }

/** `why` : qui empêche le rangement (lecture seule). @param {string} nom @param {Deps} d @returns {Promise<Resultat>} */
export async function cmdWhy(nom, d) {
  const x = await trouver(d, nom); if (!x) return introuvable(nom);
  /** @type {any[]} */ const mounts = []; let verifie = true;
  for (const p of montes(x)) for (const mp of p.montages) {
    const res = await d.executer(commande({ etape: "occupation", cible: mp }), 20);
    if (res.code > 1) { verifie = false; mounts.push({ partition: p.nom, mount_point: mp, users: [], checked: false }); continue; }
    mounts.push({ partition: p.nom, mount_point: mp, users: occupants(res.sortie).map((o) => ({ pid: o.pid, command: o.nom, uid: o.uid })), checked: true });
  }
  const nb = mounts.reduce((n, m) => n + m.users.length, 0);
  /** @type {string[]} */ const L = [];
  if (!verifie) L.push(t("cli.why.check_failed", { disk: x.nom }));
  else if (nb === 0) L.push(t("cli.why.free", { disk: x.nom }));
  else { L.push(t("cli.why.busy", { disk: x.nom, n: nb })); for (const m of mounts) for (const u of m.users) L.push(`  ${u.command} (pid ${u.pid})  ${m.partition}`); L.push(t("cli.why.hint")); }
  return { code: verifie ? EXIT.OK : EXIT.ENVIRONMENT, json: { schema: SCHEMA, disk: x.nom, busy: nb > 0, checked: verifie, mounts }, lignes: L };
}

/**
 * `eject` : la séquence sûre. Les événements sortent un à un par `sur(evenement)` ; le code de sortie est celui du verdict.
 * @param {string} nom @param {Deps} d @param {{confirmer?:(disque:import("./coeur.mjs").Disque)=>Promise<boolean>, sur:(e:any, disque:import("./coeur.mjs").Disque)=>void|Promise<void>, empreinte?:string, io?:IO}} o @returns {Promise<Resultat>}
 */
export async function cmdEject(nom, d, o) {
  const x = await trouver(d, nom); if (!x) return introuvable(nom);
  const r = refus(x);
  if (r.length) return { code: EXIT.REFUSED, json: { schema: SCHEMA, type: "verdict", state: "refused", reason: r.map((y) => y.message).join("; "), exit_code: EXIT.REFUSED }, lignes: [t("cli.plan.refused", { disk: x.nom, raisons: r.map((y) => y.message).join("; ") })] };
  if (o.empreinte !== undefined && o.empreinte !== empreintePublique(x.nom, empreinte(x))) return { code: EXIT.REFUSED, json: { schema: SCHEMA, type: "verdict", state: "refused", reason: "stale_fingerprint", exit_code: EXIT.REFUSED }, lignes: [t("cli.eject.stale")] };
  if (o.confirmer && !(await o.confirmer(x))) return { code: EXIT.REFUSED, json: { schema: SCHEMA, type: "verdict", state: "refused", reason: "not_confirmed", exit_code: EXIT.REFUSED }, lignes: [t("cli.eject.declined")] };
  let dernier = null, fiche = carte(x);
  for await (const ev of sequence(x.nom, o.io ?? d.io)) { await o.sur(ev, x); dernier = ev; fiche = evenement(fiche, ev, (d.maintenant ?? Date.now)()); }
  const v = dernier && dernier.t === "verdict" ? dernier : { t: "verdict", etat: "echec", raison: "no verdict" };
  return { code: codeDeVerdict(v.etat), json: evenementJson(v), lignes: [v.raison], carte: fiche };
}

/** `journal` : les N dernières entrées. @param {number} n @param {Deps} d @returns {Promise<Resultat>} */
export async function cmdJournal(n, d) {
  const e = analyserJournal(await d.journalTexte()), derniers = n <= 0 ? [] : e.slice(-n);
  return { code: EXIT.OK, json: { schema: SCHEMA, entries: derniers.map(entreeJson) }, lignes: derniers.length ? formater(derniers, n) : [t("jr.empty")] };
}

/**
 * `watch` : surveille les disques USB ; un événement par changement (`sur`). S'arrête quand `signal` s'annule ou après `max` tours (tests).
 * @param {Deps} d @param {{sur:(e:any)=>void, intervalleMs?:number, signal?:AbortSignal, max?:number, attendre?:(ms:number)=>Promise<void>, graceMs?:number}} o @returns {Promise<Resultat>}
 */
export async function cmdWatch(d, o) {
  const attendre = o.attendre ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  let vus = inventaire(await d.io.inventaire()); o.sur({ schema: SCHEMA, type: "snapshot", disks: vus.filter((x) => x.usb).map((x) => disqueJson(x, refus(x))) });
  for (let i = 0; !o.signal?.aborted && (o.max === undefined || i < o.max); i++) {
    await attendre(o.intervalleMs ?? 1000);
    const tous = inventaire(await d.io.inventaire()), delta = comparer(vus, tous);
    for (const x of delta.arrivees) o.sur(surveillanceJson({ type: "arrivee", disque: x.nom }, x));
    // un retrait « brutal » n'est annoncé qu'après un court délai de grâce ET si aucun processus n'a annoncé le démontage complet (marqueur) : l'échantillonnage rate parfois l'état « démonté »
    let excuses = d.propres ? await d.propres() : new Set(/** @type {string[]} */ ([]));
    if (delta.brutaux.some((x) => !excuses.has(x.nom)) && d.propres) { await attendre(o.graceMs ?? 1500); excuses = await d.propres(); }
    for (const x of delta.retraits) o.sur(surveillanceJson({ type: delta.brutaux.includes(x) && !excuses.has(x.nom) ? "retrait-brutal" : "retire-propre", disque: x.nom }));
    for (const x of tous.filter((y) => y.usb)) { const avant = vus.find((y) => y.nom === x.nom); if (avant && montes(avant).length > 0 && montes(x).length === 0) o.sur({ schema: SCHEMA, type: "unmounted", disk: x.nom }); }
    vus = tous;
  }
  return { code: EXIT.OK, json: { schema: SCHEMA, type: "stopped" }, lignes: [] };
}

// ---------------------------------------------------------------- doctor
/** @typedef {{id:string, level:"ok"|"warn"|"fail", essential:boolean, detail:string}} Verification */
const present = (/** @type {{code:number}} */ r) => r.code !== 127 && r.code !== 126;

/**
 * `doctor` : ce dont ECLUSE-USB a besoin est-il là ? (session, outils, UDisks2, signaux, droits polkit, terminal, systemd, gardien, disques).
 * @param {Deps} d @returns {Promise<Resultat>}
 */
export async function cmdDoctor(d) {
  /** @type {Verification[]} */ const V = [];
  const v = (/** @type {string} */ id, /** @type {"ok"|"warn"|"fail"} */ level, /** @type {boolean} */ essential, /** @type {string} */ detail = "") => V.push({ id, level, essential, detail });
  const st = d.env.XDG_SESSION_TYPE; v("session", st ? "ok" : "warn", false, st ?? "?");
  for (const [outil, essentiel] of [["lsblk", true], ["findmnt", true], ["udisksctl", true], ["lsof", false], ["notify-send", false], ["pkcheck", false], ["gdbus", false]]) {
    const r = await d.executer([/** @type {string} */ (outil), "--help"], 5); v(`tool_${outil}`, present(r) ? "ok" : essentiel ? "fail" : "warn", /** @type {boolean} */ (essentiel));
  }
  const ver = await d.executer(["gdbus", "call", "--system", "--dest", "org.freedesktop.UDisks2", "--object-path", "/org/freedesktop/UDisks2/Manager", "--method", "org.freedesktop.DBus.Properties.Get", "org.freedesktop.UDisks2.Manager", "Version"], 15);
  v("udisks2", ver.code === 0 ? "ok" : "fail", true, ver.code === 0 ? (ver.sortie.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? "") : `code ${ver.code}`);
  const mon = await d.executer(["gdbus", "monitor", "--system", "--dest", "org.freedesktop.UDisks2", "--object-path", "/org/freedesktop/UDisks2"], 3);
  v("signals", mon.code === 124 ? "ok" : "warn", false, mon.code === 124 ? "" : `code ${mon.code}`);
  for (const [id, action] of [["polkit_power_off", "power-off-drive"], ["polkit_unmount_others", "filesystem-unmount-others"]]) {
    const r = await d.executer(["pkcheck", "--action-id", `org.freedesktop.udisks2.${action}`, "--process", String(Deno.pid)], 15);
    v(id, r.code === 0 ? "ok" : "warn", false, r.code === 0 ? "" : r.code === 127 ? "pkcheck?" : `code ${r.code}`);
  }
  let terminal = ""; for (const n of ["gnome-terminal", "konsole", "xterm"]) if (!terminal && present(await d.executer([n, "--version"], 5))) terminal = n;
  v("terminal", terminal ? "ok" : "warn", false, terminal);
  const sd = await d.executer(["systemctl", "--user", "show-environment"], 15);
  v("systemd", sd.code === 0 ? "ok" : "warn", false, sd.code === 0 ? "" : `code ${sd.code}`);
  if (sd.code === 0) v("display_for_services", /(^|\n)(WAYLAND_DISPLAY|DISPLAY)=/.test(sd.sortie) ? "ok" : "warn", false);
  const g = await d.executer(["systemctl", "--user", "is-active", "ecluse-usb.service"], 10);
  v("guard", g.code === 0 ? "ok" : "warn", false, g.code === 0 ? "" : g.sortie.split("\n")[0]);
  const ds = await disquesUsb(d); v("disks", "ok", false, String(ds.length));
  const lignes = V.map((c) => `${c.level === "ok" ? "✔" : c.level === "warn" ? "⚠" : "✘"} ${t(`doc.${c.id}`)}${c.detail ? `  (${c.detail})` : ""}${c.level !== "ok" ? `\n    → ${t(`doc.advice.${c.id}`)}` : ""}`);
  const manque = V.filter((c) => c.level === "fail" && c.essential), reserves = V.filter((c) => c.level !== "ok").length;
  lignes.push("", manque.length ? t("doc.summary_fail", { liste: manque.map((c) => c.id).join(", ") }) : reserves ? t("doc.summary_warn", { n: reserves }) : t("doc.summary_ok"));
  return { code: manque.length ? EXIT.ENVIRONMENT : EXIT.OK, json: { schema: SCHEMA, ok: manque.length === 0, checks: V.map((c) => ({ id: c.id, level: c.level, essential: c.essential, detail: c.detail })) }, lignes };
}

