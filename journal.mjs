// ECLUSE-USB — le JOURNAL des rangements (une ligne JSON par événement, ajout seul) : une preuve datée et relisible, y compris pour ce que le gardien a fait sans que personne ne copie l'écran.
// Pur : ce module FORME et LIT les lignes ; l'écriture sur disque est faite par cli.mjs. Rien de privé n'y entre : ni étiquette de volume, ni point de montage, ni numéro de série —
// seulement le nom du disque (sdb), sa taille, ses partitions (nom, système de fichiers) et ce qui s'est passé.

import { aPlat } from "./coeur.mjs";
import { t } from "./i18n.mjs";

/** @typedef {import("./modele.mjs").Carte} Carte */
/** @typedef {import("./modele.mjs").Notification} Notification */
/** @typedef {{t:string, type:string, disque?:string, mode?:string|null, taille?:number, partitions?:{nom:string, fs:string|null}[], etapes?:{etape:string, partition:string, etat:string, detail?:string}[], verdict?:{etat:string, raison:string, alerte?:boolean}, dureeMs?:number, texte?:string}} Entree */

/** Dossier du journal : `$XDG_STATE_HOME/ecluse` ou `~/.local/state/ecluse-usb`. @param {{XDG_STATE_HOME?:string, HOME?:string}} env @returns {string|null} */
export function dossier(env) {
  if (env.XDG_STATE_HOME) return `${env.XDG_STATE_HOME}/ecluse-usb`;
  return env.HOME ? `${env.HOME}/.local/state/ecluse-usb` : null;
}

/** Nom de la partition d'une étape : le périphérique tel quel, ou la partition qui porte ce point de montage (jamais le point de montage lui-même). @param {Carte} c @param {{etape:string, cible:string}} e @returns {string} */
function partitionDe(c, e) {
  if (e.cible.startsWith("/dev/")) return e.cible.replace(/^\/dev\/(mapper\/)?/, "");
  return aPlat(c.disque.enfants).find((n) => n.montages.includes(e.cible))?.nom ?? "?";
}

/**
 * L'entrée de journal d'un rangement terminé.
 * @param {Carte} c @param {{mode:string|null, maintenant:number}} o @returns {Entree}
 */
export function entreeRangement(c, o) {
  return {
    t: new Date(o.maintenant).toISOString(), type: "rangement", disque: c.disque.nom, mode: o.mode, taille: c.disque.taille,
    partitions: c.disque.enfants.map((p) => ({ nom: p.nom, fs: p.fstype })),
    etapes: c.evts.map((e) => ({ etape: e.etape, partition: partitionDe(c, e), etat: e.etat, ...(e.detail ? { detail: e.detail.slice(0, 80) } : {}) })),
    verdict: c.verdict ?? undefined, dureeMs: c.debutA === undefined ? undefined : Math.max(0, o.maintenant - c.debutA),
  };
}

/** L'entrée de journal d'un événement (arrivée, retrait brutal, drapeau probable, retrait propre). @param {Notification} n @param {{mode:string|null, maintenant:number}} o @returns {Entree} */
export function entreeEvenement(n, o) { return { t: new Date(o.maintenant).toISOString(), type: n.type, disque: n.disque, mode: o.mode, texte: n.texte }; }

/** Une ligne JSON, sans saut de ligne interne. @param {Entree} e @returns {string} */
export function ligne(e) { return JSON.stringify(e).replace(/[\r\n]+/g, " ") + "\n"; }

/** Relit un journal : les lignes illisibles sont ignorées (un journal tronqué par une coupure de courant ne doit jamais empêcher de lire le reste). @param {string} texte @returns {Entree[]} */
export function analyser(texte) {
  /** @type {Entree[]} */ const out = [];
  for (const l of texte.split("\n")) { if (!l.trim()) continue; try { const e = JSON.parse(l); if (e && typeof e.t === "string" && typeof e.type === "string") out.push(e); } catch { /* ligne tronquée */ } }
  return out;
}

/** Les `n` dernières entrées, en texte lisible. @param {Entree[]} entrees @param {number} [n] @returns {string[]} */
export function formater(entrees, n = 20) {
  return (n <= 0 ? [] : entrees.slice(-n)).map((e) => {
    const d = e.t.replace("T", " ").slice(0, 19), mode = e.mode ? ` [${e.mode === "blanc" ? "DRY-RUN" : e.mode}]` : "";
    if (e.type !== "rangement") return `${d}  ${e.type.padEnd(16)} ${e.disque ?? ""}${mode}  ${e.texte ?? ""}`;
    const ok = (e.etapes ?? []).filter((x) => x.etat === "ok").length, tot = (e.etapes ?? []).length;
    return `${d}  ${t("jr.rangement").padEnd(16)} ${e.disque}${mode}  ${e.verdict?.etat ?? "?"}  ${t("jr.steps", { ok, tot })}${e.dureeMs === undefined ? "" : `  ${(e.dureeMs / 1000).toFixed(1)} s`}  — ${e.verdict?.raison ?? ""}`;
  });
}
