// ECLUSE-USB — le GARDIEN (P3) : un petit service utilisateur qui écoute les événements d'UDisks2 (D-Bus) et ouvre la fenêtre d'ECLUSE-USB quand un disque USB ARRIVE.
// Règles : il n'ouvre RIEN pour les disques déjà présents au démarrage (un disque de 1 To branché en permanence ne doit pas ouvrir une fenêtre à chaque ouverture de session) ;
// jamais deux fenêtres (pid de l'interface) ; un délai de repos entre deux ouvertures (une interface qui planterait aussitôt ne boucle pas) ; il se TESTE lui-même au démarrage
// (polkit lui reconnaît-il, depuis un service, le droit d'éteindre un disque ?) et le DIT. Si le flux D-Bus se ferme, il s'arrête en échec : systemd le relance.
// Tout contact avec le monde est injecté (testable) ; les parties pures sont en tête de fichier.

import { comparer, inventaire } from "./coeur.mjs";
import { t } from "./i18n.mjs";

/** Une ligne de journal du gardien : `event=… clé=valeur… | texte localisé`. Les champs `event=` sont STABLES (analysables par un script) ; le texte suit la langue. @param {string} evt @param {Record<string,string|number>} champs @param {string} texte @returns {string} */
export function ligneJournal(evt, champs, texte) { return `event=${evt}${Object.entries(champs).map(([k, v]) => ` ${k}=${v}`).join("")} | ${texte}`; }

/** @typedef {import("./coeur.mjs").IO} IO */

/** Terminaux gérés, par ordre de préférence, avec l'option qui introduit la commande à lancer. */
export const TERMINAUX = Object.freeze([["gnome-terminal", "--"], ["konsole", "-e"], ["xterm", "-e"]]);
/** Permissions Deno de l'INTERFACE ouverte par le gardien (nominatives). `runtime` : dossier d'exécution de l'utilisateur (fichier de pid) ; `etat` : dossier du journal. @param {string} runtime @param {string} [etat] @returns {string[]} */
export function permissionsInterface(runtime, etat) {
  return ["--allow-read", "--allow-env", `--allow-write=${runtime}/ecluse-usb.pid,${runtime}/ecluse-usb${etat ? `,${etat}` : ""}`, "--allow-run=lsblk,findmnt,udisksctl,lsof,sync,notify-send"];
}

/** Une ligne de `gdbus monitor` concerne-t-elle un disque ou un bloc d'UDisks2 ? @param {string} ligne */
export function estSignalDisque(ligne) { return /UDisks2\/(block_devices|drives)\//.test(ligne); }

/** @param {(nom:string)=>boolean} present @returns {[string,string]|null} Le premier terminal installé. */
export function choisirTerminal(present) { const t = TERMINAUX.find(([n]) => present(n)); return t ? [t[0], t[1]] : null; }

/**
 * La commande qui ouvre l'interface dans une fenêtre de terminal : TABLEAU d'arguments, jamais une chaîne de shell. `selection` : le disque arrivé, que l'interface choisit d'emblée (c'est lui que « Entrée » vise).
 * @param {{terminal:[string,string], deno:string, cli:string, runtime:string, etat?:string, selection?:string, compile?:boolean}} o @returns {string[]}
 */
export function commandeFenetre(o) {
  const [nom, option] = o.terminal;
  const interface_ = o.compile ? [o.deno] : [o.deno, "run", ...permissionsInterface(o.runtime, o.etat), o.cli];   // binaire compilé : il porte ses permissions ; sources : deno run + permissions nominatives
  return [nom, ...(nom === "gnome-terminal" ? ["--title=ECLUSE-USB", "--geometry=110x40"] : []), option, ...interface_, "--auto", ...(o.selection && /^[A-Za-z0-9_-]{2,32}$/.test(o.selection) ? ["--select", o.selection] : [])];
}

/** Le contenu du fichier de pid désigne-t-il une interface VIVANTE ? @param {string} contenu @param {(pid:number)=>Promise<boolean>} vivant */
export async function fenetreOuverte(contenu, vivant) {
  const pid = Number.parseInt(contenu.trim(), 10);
  return Number.isInteger(pid) && pid > 1 && await vivant(pid);
}

/**
 * La boucle du gardien.
 * @param {{io:IO, signaux:AsyncIterable<string>, ouvrir:(arrivees:string[])=>Promise<void>, fenetreOuverte:()=>Promise<boolean>, notifier:(titre:string, texte:string, critique:boolean)=>Promise<void>,
 *   autoTest:()=>Promise<{ok:boolean, detail:string}>, journal:(m:string)=>void, maintenant?:()=>number, reposMs?:number, battementMs?:number, pasMs?:number, silenceMs?:number}} o
 * @returns {Promise<{raison:"signaux-fermes"}>}
 */
export async function gardien(o) {
  const now = o.maintenant ?? Date.now, repos = o.reposMs ?? 10000, battement = o.battementMs ?? 30000, pas = o.pasMs ?? 100, silence = o.silenceMs ?? 1500;
  let vus = inventaire(await o.io.inventaire()), sale = false, dernierSignal = 0, dernierOuvert = -Infinity, dernierBattement = now(), ferme = false;
  const nUsb = vus.filter((d) => d.usb).length;
  o.journal(ligneJournal("started", { usb_present: nUsb }, t("guard.started", { n: nUsb })));
  const essai = await o.autoTest();
  o.journal(ligneJournal("polkit", { ok: essai.ok ? 1 : 0 }, t("guard.polkit", { etat: essai.ok ? t("guard.polkit_ok") : t("guard.polkit_denied"), detail: essai.detail })));
  if (!essai.ok) await o.notifier(t("guard.polkit_title"), t("guard.polkit_text"), false);

  (async () => {
    try { for await (const _ of o.signaux) { sale = true; dernierSignal = now(); } } catch (e) { o.journal(ligneJournal("stream_error", {}, t("guard.stream_error", { msg: String(e instanceof Error ? e.message : e) }))); }
    ferme = true;
  })();

  const verifier = async () => {
    try {
      const tous = inventaire(await o.io.inventaire()), { arrivees } = comparer(vus, tous);
      vus = tous;
      if (arrivees.length === 0) return;
      o.journal(ligneJournal("arrival", { disks: arrivees.map((d) => d.nom).join(",") }, t("guard.arrival", { noms: arrivees.map((d) => d.nom).join(", ") })));
      if (await o.fenetreOuverte()) { o.journal(ligneJournal("already_open", {}, t("guard.already_open"))); return; }
      if (now() - dernierOuvert < repos) { o.journal(ligneJournal("cooldown", {}, t("guard.rest"))); return; }
      dernierOuvert = now(); await o.ouvrir(arrivees.map((d) => d.nom)); o.journal(ligneJournal("opened", {}, t("guard.opened")));
    } catch (e) { o.journal(ligneJournal("check_failed", {}, t("guard.check_failed", { msg: String(e instanceof Error ? e.message : e) }))); }
  };

  while (!ferme) {
    await new Promise((ok) => setTimeout(ok, pas));
    if (sale && now() - dernierSignal >= silence) { sale = false; dernierBattement = now(); await verifier(); }
    else if (now() - dernierBattement >= battement) { dernierBattement = now(); await verifier(); }
  }
  o.journal(ligneJournal("stream_closed", {}, t("guard.stream_closed")));
  return { raison: "signaux-fermes" };
}
