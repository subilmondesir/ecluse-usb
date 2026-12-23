// ECLUSE-USB — le MODÈLE de l'écran (P2) : l'état que la vue dessine. PUR : aucune lecture système, aucun affichage.
// Il transforme (inventaires successifs, événements du séquenceur) en cartes, alertes et notifications. Ce que l'écran affirme vient d'ici — et de nulle part ailleurs.

import { comparer, drapeauProbable, inventaire, plan, refus } from "./coeur.mjs";
import { t } from "./i18n.mjs";

/** @typedef {import("./coeur.mjs").Disque} Disque */
/** @typedef {import("./coeur.mjs").Etape} Etape */
/** @typedef {import("./coeur.mjs").Refus} Refus */
/** @typedef {{etape:string, cible:string, etat:"en-cours"|"ok"|"refus"|"echec", detail?:string}} LigneEtape */
/** @typedef {{etat:string, raison:string, alerte?:boolean}} Verdict */
/** @typedef {{disque:Disque, prevu:Etape[], refus:Refus[], phase:"repos"|"rangement"|"fini", evts:LigneEtape[], verdict:Verdict|null, drapeau:boolean, debutA?:number, finiA?:number}} Carte */
/** @typedef {{id:string, sens:"bad"|"warn"|"info", titre:string, lignes:string[]}} Alerte */
/** @typedef {{type:"arrivee"|"retrait-brutal"|"drapeau-probable"|"retire-propre"|"rangement", disque?:string, sens:"ok"|"bad"|"warn"|"info", titre:string, texte:string, cloche:boolean, bulle:boolean}} Notification  Une notification à émettre (bulle `notify-send`, cloche, toast). */
/** @typedef {{cartes:Carte[], selection:number, alertes:Alerte[], toasts:{sens:string, texte:string, a:number}[], mode:"blanc"|"demo"|null, vus:Disque[]}} Modele */

/** @param {"blanc"|"demo"|null} [mode] @returns {Modele} */
export function modeleVide(mode = null) { return { cartes: [], selection: 0, alertes: [], toasts: [], mode, vus: [] }; }

/** @param {Disque} d @returns {Carte} */
export function carte(d) { return { disque: d, prevu: plan(d), refus: refus(d), phase: "repos", evts: [], verdict: null, drapeau: false }; }

/**
 * Applique un événement du séquenceur à une carte (sans la modifier).
 * @param {Carte} c @param {{t:string, etape?:string, cible?:string, etat:string, detail?:string, raison?:string, alerte?:boolean}} ev @param {number} [maintenant] horodatage (ms) du verdict, pour la purge
 * @returns {Carte}
 */
export function evenement(c, ev, maintenant = 0) {
  if (ev.t === "verdict") return { ...c, phase: "fini", finiA: maintenant, verdict: { etat: ev.etat, raison: ev.raison ?? "", alerte: ev.alerte } };
  const l = /** @type {LigneEtape} */ ({ etape: String(ev.etape), cible: String(ev.cible), etat: /** @type {any} */ (ev.etat), detail: ev.detail });
  const evts = c.evts.filter((x) => !(x.etape === l.etape && x.cible === l.cible)).concat(l);
  return { ...c, phase: "rangement", evts, debutA: c.debutA ?? maintenant };
}

/** État d'une étape prévue : celui de l'événement reçu, sinon « en attente ». @param {Carte} c @param {Etape} e @returns {LigneEtape["etat"]|"attente"} */
export function etatEtape(c, e) { return c.evts.find((x) => x.etape === e.etape && x.cible === e.cible)?.etat ?? "attente"; }

/** Avancement d'un rangement : étapes terminées sur étapes prévues. @param {Carte} c @returns {{fait:number, total:number}} */
export function avancement(c) { return { fait: c.prevu.filter((e) => etatEtape(c, e) === "ok").length, total: c.prevu.length }; }

/**
 * Met le modèle à jour avec un nouvel inventaire. Retourne le nouveau modèle ET les notifications à émettre.
 * @param {Modele} m @param {import("./coeur.mjs").Bloc[]} blocs `blockdevices` de lsblk
 * @param {Record<string,string>} [options] options de montage par partition (`sdb1` → `rw,nosuid…`) pour le drapeau probable
 * @param {number} [maintenant] horodatage (ms) des toasts, pour leur expiration
 * @param {Set<string>} [propres] disques dont un AUTRE processus a annoncé le démontage complet (marqueurs) : leur disparition n'est jamais un retrait brutal
 * @returns {{modele:Modele, notifications:Notification[]}}
 */
export function majInventaire(m, blocs, options = {}, maintenant = 0, propres = new Set()) {
  const tous = inventaire(blocs), usb = tous.filter((d) => d.usb), delta = comparer(m.vus, tous);
  /** @type {Notification[]} */ const notes = [];
  /** @type {Alerte[]} */ let alertes = m.alertes.slice();
  let cartes = m.cartes.slice();

  // Un disque que NOUS rangeons (rangement en cours ou verdict affiché) qui disparaît n'est jamais un retrait brutal, même si le dernier inventaire le montrait encore monté.
  const brutaux = delta.brutaux.filter((d) => !propres.has(d.nom) && !m.cartes.some((c) => c.disque.nom === d.nom && c.phase !== "repos"));
  for (const d of brutaux) {
    alertes = alertes.filter((a) => a.id !== `brutal:${d.nom}`).concat({
      id: `brutal:${d.nom}`, sens: "bad", titre: t("note.abrupt_title", { nom: d.nom }),
      lignes: [t("note.abrupt_l1"), t("note.abrupt_l2"), t("note.abrupt_l3")],
    });
    notes.push({ type: "retrait-brutal", disque: d.nom, sens: "bad", titre: t("note.abrupt_ntitle"), texte: t("note.abrupt_text", { nom: d.nom }), cloche: true, bulle: true });
  }
  for (const d of delta.retraits.filter((x) => !brutaux.includes(x))) {
    const c = cartes.find((x) => x.disque.nom === d.nom);
    if ((c && c.phase === "fini" && c.verdict?.etat === "debranchable") || propres.has(d.nom)) notes.push({ type: "retire-propre", disque: d.nom, sens: "ok", titre: "ECLUSE-USB", texte: t("note.clean_removed", { nom: d.nom }), cloche: false, bulle: false });
  }
  // une carte ENGAGÉE (rangement en cours, ou verdict affiché) survit à la disparition du disque : c'est là que « vous pouvez débrancher » doit rester lisible
  cartes = cartes.filter((c) => c.phase !== "repos" || usb.some((d) => d.nom === c.disque.nom));
  for (const d of usb) {
    const i = cartes.findIndex((c) => c.disque.nom === d.nom), reapparu = delta.arrivees.some((a) => a.nom === d.nom);
    if (i < 0 || reapparu) {
      if (i >= 0) cartes.splice(i, 1);
      cartes.push(carte(d)); notes.push({ type: "arrivee", disque: d.nom, sens: "info", titre: t("note.arrival_title"), texte: t("note.arrival_text", { nom: d.nom, n: d.enfants.length }), cloche: true, bulle: true });
    } else if (cartes[i].phase === "repos") cartes[i] = { ...cartes[i], disque: d, prevu: plan(d), refus: refus(d) };
    const c = cartes.find((x) => x.disque.nom === d.nom);
    if (!c) continue;
    const sale = d.enfants.some((p) => drapeauProbable(p, options[p.nom] ?? "", d.lectureSeule));
    if (sale && !c.drapeau) notes.push({ type: "drapeau-probable", disque: d.nom, sens: "warn", titre: t("note.dirty_title"), texte: t("note.dirty_text", { nom: d.nom }), cloche: true, bulle: true });
    cartes = cartes.map((x) => (x.disque.nom === d.nom ? { ...x, drapeau: sale } : x));
  }
  const selection = Math.min(Math.max(m.selection, 0), Math.max(cartes.length - 1, 0));
  const toasts = notes.map((n) => ({ sens: n.sens, texte: n.texte, a: maintenant })).concat(m.toasts).slice(0, 3);
  return { modele: { ...m, cartes, alertes, toasts, selection, vus: tous }, notifications: notes };
}

/** Durée d'affichage d'un toast. */
const DUREE_TOAST_MS = 8000;

/**
 * Retire les cartes dont le verdict est affiché depuis plus de `dureeMs` ET dont le disque n'est plus vu (on ne retire jamais une carte dont le disque est encore branché), et les toasts expirés.
 * @param {Modele} m @param {number} maintenant @param {number} [dureeMs] @returns {Modele}
 */
export function purger(m, maintenant, dureeMs = 60000) {
  const cartes = m.cartes.filter((c) => !(c.phase === "fini" && (c.finiA ?? 0) + dureeMs < maintenant && !m.vus.some((d) => d.nom === c.disque.nom && d.usb)));
  const toasts = m.toasts.filter((t) => t.a + DUREE_TOAST_MS >= maintenant);
  return cartes.length === m.cartes.length && toasts.length === m.toasts.length ? m : { ...m, cartes, toasts, selection: Math.min(m.selection, Math.max(cartes.length - 1, 0)) };
}

/** Ferme une alerte. @param {Modele} m @param {string} id @returns {Modele} */
export function fermerAlerte(m, id) { return { ...m, alertes: m.alertes.filter((a) => a.id !== id) }; }

/** Remplace une carte (par nom de disque). @param {Modele} m @param {Carte} c @returns {Modele} */
export function remplacer(m, c) { return { ...m, cartes: m.cartes.map((x) => (x.disque.nom === c.disque.nom ? c : x)) }; }

/**
 * Réaction à une touche : une ACTION ou rien. `Entrée` demande le rangement de la carte choisie — jamais pendant un rangement, jamais pour un disque refusé.
 * @param {Modele} m @param {string} touche `haut` `bas` `entree` `q` `x`
 * @returns {{action:"ranger", disque:string}|{action:"quitter"}|{action:"deplacer", selection:number}|{action:"fermer-alerte", id:string}|{action:"refus", raison:string}|{action:"peau"}|null}
 */
export function touche(m, touche) {
  const n = m.cartes.length, c = m.cartes[m.selection];
  switch (touche) {
    case "haut": return n ? { action: "deplacer", selection: (m.selection + n - 1) % n } : null;
    case "bas": return n ? { action: "deplacer", selection: (m.selection + 1) % n } : null;
    case "entree":
      if (!c) return null;
      if (m.cartes.some((x) => x.phase === "rangement")) return { action: "refus", raison: t("key.busy_run") };
      if (c.refus.length > 0) return { action: "refus", raison: c.refus[0].message };
      if (c.phase === "fini") return { action: "refus", raison: t("key.already_done") };
      return { action: "ranger", disque: c.disque.nom };
    case "p": return { action: "peau" };
    case "x": return m.alertes.length ? { action: "fermer-alerte", id: m.alertes[0].id } : null;
    case "q": return m.cartes.some((x) => x.phase === "rangement") ? { action: "refus", raison: t("key.quit_busy") } : { action: "quitter" };
    default: return null;
  }
}
