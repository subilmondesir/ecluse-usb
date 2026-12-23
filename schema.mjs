// ECLUSE-USB — le SCHÉMA PUBLIC : ce que `--json`, `watch` et le serveur MCP exposent. Identifiants en ANGLAIS et STABLES (version de schéma dans `schema`), indépendants des
// identifiants internes (français) et de la langue d'affichage. PUR : aucune lecture système.

import { aPlat, commande, montes, plan } from "./coeur.mjs";

/** Version du schéma JSON (à incrémenter à toute rupture). */
export const SCHEMA = 1;

/** Codes de sortie documentés (CLI). */
export const EXIT = Object.freeze({ OK: 0, USAGE: 1, REFUSED: 2, FAILED: 3, PARTIAL: 4, ENVIRONMENT: 5 });

/** @type {Record<string,string>} */ const ETAPES = { occupation: "check_busy", synchroniser: "sync", demonter: "unmount", verrouiller: "lock", eteindre: "power_off" };
/** @type {Record<string,string>} */ const ETATS_ETAPE = { "en-cours": "running", ok: "ok", refus: "refused", echec: "failed" };
/** @type {Record<string,string>} */ const VERDICTS = { debranchable: "safe_to_unplug", "demonte-non-eteint": "unmounted_not_powered_off", refuse: "refused", echec: "failed" };
/** @type {Record<string,string>} */ const REFUS = { "pas-un-disque": "not_a_disk", "pas-usb": "not_usb", "nom-invalide": "bad_name", "monte-sur-protege": "protected_mount" };
/** @type {Record<string,string>} */ const TYPES = { "retrait-brutal": "abrupt_removal", arrivee: "arrival", "drapeau-probable": "dirty_flag_likely", "retire-propre": "clean_removal", rangement: "eject" };

/** @param {string} e @returns {string} */ export const nomEtape = (e) => ETAPES[e] ?? e;
/** @param {string} e @returns {string} */ export const nomVerdict = (e) => VERDICTS[e] ?? e;
/** @param {string} e @returns {string} */ export const nomType = (e) => TYPES[e] ?? e;

/** Code de sortie d'un verdict de séquence. @param {string} etat @returns {number} */
export function codeDeVerdict(etat) {
  return etat === "debranchable" ? EXIT.OK : etat === "refuse" ? EXIT.REFUSED : etat === "demonte-non-eteint" ? EXIT.PARTIAL : EXIT.FAILED;
}

/**
 * Un disque, côté public.
 * @param {import("./coeur.mjs").Disque} d @param {import("./coeur.mjs").Refus[]} refus
 */
export function disqueJson(d, refus) {
  return {
    name: d.nom, device: `/dev/${d.nom}`, size_bytes: d.taille, removable: d.amovible, read_only: d.lectureSeule, eligible: refus.length === 0,
    refusals: refus.map((r) => ({ code: REFUS[r.code] ?? r.code, message: r.message })),
    partitions: aPlat(d.enfants).reverse().map((p) => ({ name: p.nom, kind: p.type, filesystem: p.fstype, size_bytes: p.taille, mounted: p.montages.length > 0, mount_points: p.montages, read_only: p.lectureSeule })),
  };
}

/** Le plan d'un disque, côté public (commandes exactes incluses). @param {import("./coeur.mjs").Disque} d @param {import("./coeur.mjs").Refus[]} refus */
export function planJson(d, refus) {
  const etapes = refus.length ? [] : plan(d);
  return { schema: SCHEMA, disk: d.nom, eligible: refus.length === 0, refusals: disqueJson(d, refus).refusals, mounted_partitions: montes(d).length, steps: etapes.map((e) => ({ step: nomEtape(e.etape), target: e.cible, command: commande(e) })) };
}

/** Empreinte publique d'un disque (le MCP la redemande avant d'éjecter). @param {string} nom @param {string} empreinteInterne @returns {string} */
export function empreintePublique(nom, empreinteInterne) { let h = 2166136261; for (const c of `${nom}|${empreinteInterne}`) { h ^= c.codePointAt(0) ?? 0; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, "0"); }

/** Un événement du séquenceur, côté public. @param {any} ev @returns {object} */
export function evenementJson(ev) {
  if (ev.t === "verdict") return { schema: SCHEMA, type: "verdict", state: nomVerdict(ev.etat), reason: ev.raison, wait: ev.alerte === true, exit_code: codeDeVerdict(ev.etat) };
  return { schema: SCHEMA, type: "step", step: nomEtape(ev.etape), target: ev.cible, state: ETATS_ETAPE[ev.etat] ?? ev.etat, ...(ev.detail ? { detail: ev.detail } : {}) };
}

/** Une entrée de journal, côté public. @param {import("./journal.mjs").Entree} e */
export function entreeJson(e) {
  return { schema: SCHEMA, time: e.t, type: nomType(e.type), disk: e.disque, mode: e.mode === "blanc" ? "dry_run" : e.mode ?? null, size_bytes: e.taille, partitions: e.partitions?.map((p) => ({ name: p.nom, filesystem: p.fs })),
    steps: e.etapes?.map((s) => ({ step: nomEtape(s.etape), partition: s.partition, state: ETATS_ETAPE[s.etat] ?? s.etat })), verdict: e.verdict ? { state: nomVerdict(e.verdict.etat), reason: e.verdict.raison } : undefined, duration_ms: e.dureeMs, text: e.texte };
}

/** Un événement de surveillance (`watch`), côté public. @param {{type:string, disque:string}} n @param {{taille?:number}} [d] */
export function surveillanceJson(n, d) { return { schema: SCHEMA, type: nomType(n.type), disk: n.disque, ...(d?.taille ? { size_bytes: d.taille } : {}) }; }
