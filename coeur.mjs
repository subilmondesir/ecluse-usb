// ECLUSE-USB — le CŒUR de décision (P1) : « ce disque peut-il être rangé ? », « dans quel ordre ? », « qu'est-ce qui vient de se passer ? ».
//
// Deux couches, et la sûreté ne vit que dans la première :
//   1. FONCTIONS PURES (aucun effet de bord, aucune lecture système) : inventaire, garde de périmètre, plan, commandes (tableaux d'arguments, jamais une chaîne de shell),
//      analyse de `lsof -F`, comparaison d'inventaires (retrait brutal, arrivée), drapeau probable.
//   2. UN SÉQUENCEUR qui ne touche au système que par l'objet `io` qu'on lui donne (exécuter, inventaire, attendre) : en production `io` appelle `udisksctl`/`lsblk` ;
//      en test c'est un faux journalisé qui prouve l'ORDRE des appels.
// Règles tenues ici, prouvées par coeur.test.mjs et ses mutants : jamais le disque système ni un disque non USB ; jamais de démontage forcé (`-f`, `-l`, `--force`) ;
// jamais d'extinction avant que CHAQUE partition soit vue démontée ; on ne tue personne (on nomme les occupants) ; tout ou rien (au premier échec, on s'arrête et on le dit) ;
// l'identité du disque est revérifiée juste avant l'extinction (un disque retiré puis un autre branché sous le même nom ne doit pas être éteint par erreur).

import { t } from "./i18n.mjs";

/** @typedef {{name:string, type:string, tran?:string|null, rm?:boolean, ro?:boolean, fstype?:string|null, size?:number|string, mountpoints?:(string|null)[], mountpoint?:string|null, children?:Bloc[]}} Bloc  Un nœud de `lsblk -J -b`. */
/** @typedef {{nom:string, type:string, fstype:string|null, taille:number, montages:string[], lectureSeule:boolean, enfants:Noeud[]}} Noeud  Un bloc normalisé (partition, volume chiffré…). */
/** @typedef {{nom:string, type:string, usb:boolean, taille:number, amovible:boolean, lectureSeule:boolean, enfants:Noeud[]}} Disque  Un disque entier normalisé. */
/** @typedef {{code:string, message:string}} Refus  Une raison de ne pas toucher au disque. */
/** @typedef {{etape:"occupation"|"synchroniser"|"demonter"|"verrouiller"|"eteindre", cible:string}} Etape  Une étape du plan : `cible` est un point de montage (occupation, synchroniser) ou un périphérique `/dev/…`. */
/** @typedef {{executer:(argv:string[], delaiSec:number)=>Promise<{code:number, sortie:string}>, inventaire:()=>Promise<Bloc[]>, attendre:(ms:number)=>Promise<void>}} IO  Les seuls contacts avec le système. */

/** Points de montage qu'un disque rangeable ne doit JAMAIS porter (le système et ses services). `/` ne protège que lui-même ; les autres protègent aussi leurs sous-dossiers. */
export const PROTEGES = Object.freeze(["/", "/boot", "/boot/efi", "/home", "/var", "/usr", "/opt", "/etc", "/tmp", "[SWAP]"]);
/** Délais bornés (secondes) de chaque appel : rien ne peut bloquer. */
export const DELAIS = Object.freeze({ occupation: 20, synchroniser: 120, demonter: 60, verrouiller: 30, eteindre: 30 });
/** Nombre d'attentes d'une seconde pour voir un disque disparaître après l'extinction. */
const ATTENTE_DISPARITION = 10;

const NOM_SUR = /^[A-Za-z0-9_-]{2,32}$/;

// ---------------------------------------------------------------- inventaire (pur)

/** @param {Bloc} b @returns {string[]} */
function montagesDe(b) { return (b.mountpoints ?? (b.mountpoint ? [b.mountpoint] : [])).filter((m) => typeof m === "string" && m.length > 0); }

/** @param {Bloc} b @returns {Noeud} */
function noeud(b) {
  return { nom: b.name, type: b.type, fstype: b.fstype ?? null, taille: Number(b.size ?? 0), montages: montagesDe(b), lectureSeule: b.ro === true, enfants: (b.children ?? []).map(noeud) };
}

/**
 * Normalise la sortie de `lsblk -J -b -o NAME,TYPE,TRAN,RM,RO,FSTYPE,SIZE,MOUNTPOINTS` : TOUS les disques (le tri se fait à la garde, pas ici).
 * @param {Bloc[]} blocs `blockdevices` de lsblk.
 * @returns {Disque[]}
 */
export function inventaire(blocs) {
  return (blocs ?? []).filter((b) => b.type === "disk").map((b) => ({
    nom: b.name, type: b.type, usb: b.tran === "usb", taille: Number(b.size ?? 0), amovible: b.rm === true, lectureSeule: b.ro === true, enfants: (b.children ?? []).map(noeud),
  }));
}

/** @param {Noeud} n @returns {string} Le chemin de périphérique d'un nœud : les volumes chiffrés ou logiques vivent sous /dev/mapper. */
export function chemin(n) { return n.type === "part" || n.type === "disk" ? `/dev/${n.nom}` : `/dev/mapper/${n.nom}`; }

/** @param {Noeud[]} ns @returns {Noeud[]} Tous les descendants, les plus profonds d'abord (on démonte par le bas). */
export function aPlat(ns) { return ns.flatMap((n) => [...aPlat(n.enfants), n]); }

/** @param {Disque} d @returns {Noeud[]} Les nœuds MONTÉS du disque, du plus profond au plus haut. */
export function montes(d) { return aPlat(d.enfants).filter((n) => n.montages.length > 0); }

// ---------------------------------------------------------------- garde de périmètre (pur) — la sûreté
/**
 * Un point de montage est-il protégé ?
 * @param {string} mp
 */
export function estProtege(mp) {
  return PROTEGES.some((p) => (p === "/" || p === "[SWAP]") ? mp === p : (mp === p || mp.startsWith(p + "/")));
}

/**
 * Raisons de REFUSER de toucher à ce disque (liste vide = éligible). Aucune ne se contourne.
 * @param {Disque} d
 * @returns {Refus[]}
 */
export function refus(d) {
  /** @type {Refus[]} */ const r = [];
  if (d.type !== "disk") r.push({ code: "pas-un-disque", message: t("refus.not_disk") });
  if (!d.usb) r.push({ code: "pas-usb", message: t("refus.not_usb") });
  if (!NOM_SUR.test(d.nom)) r.push({ code: "nom-invalide", message: t("refus.bad_name") });
  for (const n of aPlat(d.enfants)) for (const m of n.montages) {
    if (estProtege(m)) r.push({ code: "monte-sur-protege", message: t("refus.protected", { mp: m }) });
  }
  return r;
}

// ---------------------------------------------------------------- plan et commandes (purs)
/**
 * Le plan de rangement d'un disque ÉLIGIBLE, dans l'ordre : occupations de tous les montages, puis pour chaque nœud monté (du bas vers le haut)
 * synchroniser puis démonter, puis verrouiller les volumes chiffrés, puis éteindre le disque entier.
 * @param {Disque} d
 * @returns {Etape[]} Vide si le disque est refusé : on ne planifie jamais un disque interdit.
 */
export function plan(d) {
  if (refus(d).length > 0) return [];
  const m = montes(d);
  /** @type {Etape[]} */ const e = [];
  for (const n of m) for (const mp of n.montages) e.push({ etape: "occupation", cible: mp });
  for (const n of m) {
    for (const mp of n.montages) e.push({ etape: "synchroniser", cible: mp });
    e.push({ etape: "demonter", cible: chemin(n) });
  }
  for (const n of aPlat(d.enfants)) if (n.type === "crypt") { const parent = parentDe(d.enfants, n); if (parent) e.push({ etape: "verrouiller", cible: chemin(parent) }); }
  e.push({ etape: "eteindre", cible: `/dev/${d.nom}` });
  return e;
}

/** @param {Noeud[]} ns @param {Noeud} cible @returns {Noeud|null} Le parent direct de `cible`. */
function parentDe(ns, cible) {
  for (const n of ns) { if (n.enfants.includes(cible)) return n; const p = parentDe(n.enfants, cible); if (p) return p; }
  return null;
}

/**
 * La commande d'une étape, en TABLEAU d'arguments (jamais une chaîne de shell). Refuse net tout périphérique ou chemin douteux et toute option de force.
 * @param {Etape} e @returns {string[]}
 */
export function commande(e) {
  const dev = /^\/dev\/(mapper\/)?[A-Za-z0-9_-]{2,64}$/;
  switch (e.etape) {
    case "occupation": if (!e.cible.startsWith("/")) throw new Error(t("err.bad_mount")); return ["lsof", "-F", "pcu", "--", e.cible];
    case "synchroniser": if (!e.cible.startsWith("/")) throw new Error(t("err.bad_mount")); return ["sync", "-f", e.cible];
    case "demonter": if (!dev.test(e.cible)) throw new Error(t("err.bad_device")); return ["udisksctl", "unmount", "-b", e.cible];
    case "verrouiller": if (!dev.test(e.cible)) throw new Error(t("err.bad_device")); return ["udisksctl", "lock", "-b", e.cible];
    case "eteindre": if (!dev.test(e.cible)) throw new Error(t("err.bad_device")); return ["udisksctl", "power-off", "-b", e.cible];
    default: throw new Error(t("err.bad_step", { etape: String(/** @type {any} */ (e).etape) }));
  }
}

// ---------------------------------------------------------------- analyses (pures)
/**
 * Occupants d'un montage d'après `lsof -F pcu` (lignes `p<pid>`, `c<commande>`, `u<uid>`). Sans doublon de pid.
 * @param {string} sortie @returns {{pid:number, nom:string, uid:number}[]}
 */
export function occupants(sortie) {
  /** @type {Map<number,{pid:number,nom:string,uid:number}>} */ const m = new Map();
  let cur = null;
  for (const l of String(sortie).split("\n")) {
    if (l.startsWith("p")) { const pid = Number(l.slice(1)); cur = Number.isInteger(pid) && pid > 0 ? { pid, nom: "?", uid: -1 } : null; if (cur && !m.has(pid)) m.set(pid, cur); else cur = m.get(pid) ?? null; }
    else if (cur && l.startsWith("c")) cur.nom = l.slice(1, 40);
    else if (cur && l.startsWith("u")) cur.uid = Number(l.slice(1));
  }
  return [...m.values()];
}

/**
 * Empreinte d'identité d'un disque : taille et structure, PAS l'état de montage. Deux disques différents ne partagent pas la leur (sauf clones exacts).
 * @param {Disque} d @returns {string}
 */
export function empreinte(d) { return `${d.nom}|${d.taille}|${aPlat(d.enfants).map((n) => `${n.nom}:${n.type}:${n.fstype ?? "-"}:${n.taille}`).sort().join(",")}`; }

/**
 * Compare deux inventaires : arrivées, retraits, et surtout RETRAITS BRUTALS (un disque a disparu alors qu'une de ses partitions était montée).
 * @param {Disque[]} avant @param {Disque[]} apres
 * @returns {{arrivees:Disque[], retraits:Disque[], brutaux:Disque[]}}
 */
export function comparer(avant, apres) {
  const a = new Set(avant.map((d) => d.nom)), b = new Set(apres.map((d) => d.nom));
  const retraits = avant.filter((d) => !b.has(d.nom) && d.usb);
  return { arrivees: apres.filter((d) => !a.has(d.nom) && d.usb), retraits, brutaux: retraits.filter((d) => montes(d).length > 0) };
}

/**
 * Le drapeau « sale » est-il probable ? Une partition NTFS montée en LECTURE SEULE alors que le disque ne l'est pas : le noyau a refusé le montage normal.
 * @param {Noeud} n @param {string} options Options de montage (`findmnt -o OPTIONS`). @param {boolean} disqueEnLectureSeule
 */
export function drapeauProbable(n, options, disqueEnLectureSeule) {
  return /^ntfs/.test(n.fstype ?? "") && n.montages.length > 0 && !disqueEnLectureSeule && options.split(",").includes("ro");
}

// ---------------------------------------------------------------- séquenceur : l'ordre est la sûreté
/** @typedef {{t:"etape", etape:string, cible:string, etat:"en-cours"|"ok"|"refus"|"echec", detail?:string}|{t:"verdict", etat:"debranchable"|"demonte-non-eteint"|"refuse"|"echec", raison:string, alerte?:boolean}} Evenement */

/**
 * Range un disque : événements en direct (pour l'écran), tout ou rien. Ne touche au système QUE par `io`.
 * @param {string} nom Nom du disque entier (`sdb`).
 * @param {IO} io
 * @returns {AsyncGenerator<Evenement>}
 */
export async function* sequence(nom, io) {
  const lire = async () => inventaire(await io.inventaire()).find((d) => d.nom === nom);
  const d0 = await lire();
  if (!d0) { yield { t: "verdict", etat: "refuse", raison: t("seq.not_found") }; return; }
  const r = refus(d0);
  if (r.length > 0) { yield { t: "verdict", etat: "refuse", raison: r.map((x) => x.message).join(" ; ") }; return; }
  const identite = empreinte(d0);
  const etapes = plan(d0);
  let tousDemontes = false;

  for (const e of etapes) {
    if (e.etape === "eteindre") {
      const dN = await lire();
      if (!dN || empreinte(dN) !== identite || refus(dN).length > 0) { yield { t: "etape", etape: "eteindre", cible: e.cible, etat: "refus", detail: t("seq.changed_detail") }; yield { t: "verdict", etat: "refuse", raison: t("seq.changed_reason") }; return; }
      if (montes(dN).length > 0) { yield { t: "etape", etape: "eteindre", cible: e.cible, etat: "refus", detail: t("seq.still_mounted_detail") }; yield { t: "verdict", etat: "echec", raison: t("seq.still_mounted_reason") }; return; }
      tousDemontes = true;
    }
    yield { t: "etape", etape: e.etape, cible: e.cible, etat: "en-cours" };
    const res = await io.executer(commande(e), DELAIS[e.etape]);
    if (e.etape === "occupation") {
      // lsof rend 0 (occupants) ou 1 (aucun) ; au-delà (absent, délai dépassé…) on ne SAIT pas : on ne conclut pas « libre »
      if (res.code > 1) { yield { t: "etape", etape: e.etape, cible: e.cible, etat: "echec", detail: t("seq.busy_check_detail") }; yield { t: "verdict", etat: "echec", raison: t("seq.busy_check_reason") }; return; }
      const o = occupants(res.sortie);
      if (o.length > 0) { const liste = o.map((x) => `${x.nom} (${x.pid})`).join(", "); yield { t: "etape", etape: e.etape, cible: e.cible, etat: "refus", detail: t("seq.busy_detail", { liste }) }; yield { t: "verdict", etat: "refuse", raison: t("seq.busy_reason", { liste }) }; return; }
    } else if (res.code !== 0) {
      yield { t: "etape", etape: e.etape, cible: e.cible, etat: "echec", detail: res.sortie.split("\n")[0].slice(0, 120) };
      if (e.etape === "eteindre" && tousDemontes) { yield { t: "verdict", etat: "demonte-non-eteint", raison: t("seq.off_refused") }; return; }
      yield { t: "verdict", etat: "echec", raison: t("seq.step_failed", { etape: e.etape }) };
      return;
    }
    yield { t: "etape", etape: e.etape, cible: e.cible, etat: "ok" };
  }

  for (let i = 0; i < ATTENTE_DISPARITION; i++) { if (!(await lire())) { yield { t: "verdict", etat: "debranchable", raison: t("seq.done") }; return; } await io.attendre(1000); }
  yield { t: "verdict", etat: "demonte-non-eteint", raison: t("seq.still_seen"), alerte: true };
}
