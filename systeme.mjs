// ECLUSE-USB — le CONTACT avec le système (P2) : les seuls appels réels (lsblk, findmnt, udisksctl, lsof, sync, notify-send) et le mode « à blanc ».
// Tout est BORNÉ (délai par appel), en LC_ALL=C (les messages d'outils lus sont ceux de l'anglais), sans shell (tableaux d'arguments), sans élévation de droits, sans sudo.
// Permissions Deno nominatives : --allow-run=lsblk,findmnt,udisksctl,lsof,sync,notify-send  (jamais --allow-all).

import { t } from "./i18n.mjs";

/** @typedef {import("./coeur.mjs").IO} IO */

const ENV = { LC_ALL: "C", LANG: "C" };

/** Lance une commande avec délai ; code 124 si le délai est dépassé, 127 si l'outil est introuvable, 126 si Deno ne l'autorise pas. @param {string[]} argv @param {number} delaiSec @returns {Promise<{code:number, sortie:string}>} */
export async function lancerCommande(argv, delaiSec) {
  const garde = AbortSignal.timeout(delaiSec * 1000);
  try {
    const r = await new Deno.Command(argv[0], { args: argv.slice(1), env: ENV, stdin: "null", stdout: "piped", stderr: "piped", signal: garde }).output();
    if (garde.aborted) return { code: 124, sortie: t("sys.timeout", { cmd: argv[0], s: delaiSec }) };   // le processus a été tué par le délai (code 143) : on ne le prend pas pour un résultat
    const dec = new TextDecoder();
    return { code: r.code, sortie: dec.decode(r.stdout) + (r.stderr.length ? dec.decode(r.stderr) : "") };
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return { code: 127, sortie: t("sys.not_found", { cmd: argv[0] }) };
    if (e instanceof Deno.errors.PermissionDenied || e instanceof Deno.errors.NotCapable) return { code: 126, sortie: t("sys.not_allowed", { cmd: argv[0] }) };
    return { code: 124, sortie: t("sys.timeout", { cmd: argv[0], s: delaiSec }) };
  }
}

/** @returns {IO} L'IO réel : les vraies commandes. */
export function ioReel() {
  return {
    executer: lancerCommande,
    async inventaire() {
      const r = await lancerCommande(["lsblk", "-J", "-b", "-o", "NAME,TYPE,TRAN,RM,RO,FSTYPE,SIZE,MOUNTPOINTS"], 20);
      if (r.code !== 0) throw new Error(t("sys.lsblk_failed", { code: r.code }));
      return JSON.parse(r.sortie).blockdevices;
    },
    attendre: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}

/** Options de montage par partition (`sdb1` → `rw,nosuid,…`), pour détecter le montage en lecture seule. @returns {Promise<Record<string,string>>} */
export async function optionsMontage() {
  const r = await lancerCommande(["findmnt", "-rn", "-o", "SOURCE,OPTIONS"], 10), o = /** @type {Record<string,string>} */ ({});
  if (r.code !== 0) return o;
  for (const l of r.sortie.split("\n")) { const [src, opt] = l.split(" "); if (src?.startsWith("/dev/") && opt) o[src.slice(5)] = opt; }
  return o;
}

/**
 * Mode À BLANC (« simulation avant ») : les LECTURES sont réelles (inventaire, lsof), les ÉCRITURES (sync, démontage, verrouillage, extinction) sont jouées sur une copie :
 * l'inventaire rendu applique par-dessus le réel les démontages et extinctions « faits ». Rien n'est jamais exécuté sur le disque.
 * @param {IO} reel @returns {IO & {journal:string[]}}
 */
export function ioABlanc(reel) {
  /** @type {Set<string>} */ const demontes = new Set(), eteints = new Set(), journal = /** @type {string[]} */ ([]);
  /** @param {any[]} ns */ const appliquer = (ns) => ns.map((n) => ({ ...n, mountpoints: demontes.has(n.name) ? [null] : n.mountpoints, children: n.children ? appliquer(n.children) : n.children }));
  return {
    journal,
    async inventaire() { return appliquer((await reel.inventaire()).filter((b) => !eteints.has(b.name))); },
    async executer(argv, delai) {
      if (argv[0] === "lsof") return reel.executer(argv, delai);
      journal.push(`À BLANC (non exécuté) : ${argv.join(" ")}`);
      const cible = String(argv.at(-1) ?? "").replace(/^\/dev\/(mapper\/)?/, "");
      if (argv[0] === "udisksctl" && argv[1] === "unmount") demontes.add(cible);
      if (argv[0] === "udisksctl" && argv[1] === "power-off") eteints.add(cible);
      return { code: 0, sortie: "" };
    },
    attendre: (ms) => reel.attendre(Math.min(ms, 50)),
  };
}

/**
 * Émet une notification : cloche dans le terminal et/ou bulle `notify-send`. Ne bloque jamais, n'échoue jamais.
 * @param {import("./modele.mjs").Notification} n @param {(s:string)=>void} ecrire @param {(argv:string[], d:number)=>Promise<unknown>} [lancer] */
export async function notifier(n, ecrire, lancer = lancerCommande) {
  if (n.cloche) ecrire("\x07");
  if (n.bulle) await lancer(["notify-send", "-a", "ecluse-usb", "-u", n.sens === "bad" ? "critical" : "normal", "-t", n.sens === "bad" ? "0" : "8000", n.titre, n.texte], 5).catch(() => {});
}
