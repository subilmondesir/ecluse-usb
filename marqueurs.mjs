// ECLUSE-USB — les MARQUEURS de retrait propre : quand un processus (CLI, interface, MCP) a démonté TOUTES les partitions d'un disque et s'apprête à l'éteindre, il pose un petit fichier
// `$XDG_RUNTIME_DIR/ecluse-usb/ejected/<disque>` (l'heure en ms). Un AUTRE processus qui voit ce disque disparaître (watch, interface ouverte) sait ainsi que ce n'est PAS un retrait brutal.
// Pourquoi : l'échantillonnage ne voit pas toujours l'état « démonté » (démontage puis extinction en moins d'une seconde) ; constaté sur matériel le 2026-12-23 : `watch` annonçait un retrait brutal
// après un `eject` réussi. Le marqueur est posé AVANT l'extinction, jamais après. Aucun nom de volume, aucune étiquette : seulement le nom du disque et l'heure. Tout contact avec le disque est injecté.

/** Durée pendant laquelle un marqueur excuse un retrait (ms). */
export const DUREE_MARQUEUR_MS = 120000;
/** Au-delà, un marqueur est purgé (ms). */
export const PURGE_MARQUEUR_MS = 600000;

/** @param {Record<string,string|undefined>} env @returns {string|null} */
export function dossierMarqueurs(env) { return env.XDG_RUNTIME_DIR ? `${env.XDG_RUNTIME_DIR}/ecluse-usb/ejected` : null; }

/** @typedef {{ecrire:(chemin:string, texte:string)=>Promise<void>, lister:(dossier:string)=>Promise<{nom:string, texte:string}[]>, supprimer:(chemin:string)=>Promise<void>}} FichiersMarqueurs */

/** Pose le marqueur d'un disque. @param {string} nom @param {{dossier:string|null, fichiers:FichiersMarqueurs, maintenant:()=>number}} o @returns {Promise<boolean>} */
export async function poser(nom, o) {
  if (!o.dossier || !/^[A-Za-z0-9_-]{2,32}$/.test(nom)) return false;
  try { await o.fichiers.ecrire(`${o.dossier}/${nom}`, String(o.maintenant())); return true; } catch { return false; }
}

/** Les disques dont le marqueur est récent (excuse valable). Purge les marqueurs trop vieux. @param {{dossier:string|null, fichiers:FichiersMarqueurs, maintenant:()=>number}} o @returns {Promise<Set<string>>} */
export async function propres(o) {
  /** @type {Set<string>} */ const s = new Set(); if (!o.dossier) return s;
  let l; try { l = await o.fichiers.lister(o.dossier); } catch { return s; }
  const now = o.maintenant();
  for (const { nom, texte } of l) {
    const t = Number(texte.trim()); if (!Number.isFinite(t)) continue;
    if (now - t <= DUREE_MARQUEUR_MS && now - t >= -5000) s.add(nom);
    else if (now - t > PURGE_MARQUEUR_MS) await o.fichiers.supprimer(`${o.dossier}/${nom}`).catch(() => {});
  }
  return s;
}

/** Les vrais fichiers (dossier créé à la demande). @returns {FichiersMarqueurs} */
export function fichiersReels() {
  return {
    async ecrire(chemin, texte) { await Deno.mkdir(chemin.replace(/\/[^/]+$/, ""), { recursive: true }); await Deno.writeTextFile(chemin, texte); },
    async lister(dossier) { /** @type {{nom:string, texte:string}[]} */ const r = []; for await (const e of Deno.readDir(dossier)) if (e.isFile) r.push({ nom: e.name, texte: await Deno.readTextFile(`${dossier}/${e.name}`) }); return r; },
    async supprimer(chemin) { await Deno.remove(chemin); },
  };
}
