// ECLUSE-USB — la BOUCLE de l'interface (P2) : temps réel, animation, touches, alertes, notifications. Tout ce qui touche au monde (disque, terminal, notifications, horloge)
// est INJECTÉ : la boucle se prouve donc avec un faux disque et des touches scriptées. L'écran vient de vue.mjs (pur) ; les décisions de coeur.mjs (pur).
// Dessin sur l'ERREUR standard (STDOUT reste libre) ; terminal restauré quoi qu'il arrive.

import { sequence } from "./coeur.mjs";
import { t } from "./i18n.mjs";
import { entreeEvenement, entreeRangement } from "./journal.mjs";
import { evenement, fermerAlerte, majInventaire, modeleVide, purger, remplacer, touche } from "./modele.mjs";
import { ecran } from "./vue.mjs";

/** @typedef {import("./modele.mjs").Modele} Modele */
/** @typedef {{vivant:boolean, couleur:"true"|"256"|"16"|"none", cols:number, rows:number, utf8?:boolean}} Caps */

/**
 * Octets d'un terminal en mode brut → touches nommées. PUR.
 * @param {Uint8Array} o @returns {string[]}
 */
export function analyserTouches(o) {
  const s = new TextDecoder().decode(o), t = /** @type {string[]} */ ([]);
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith("\x1b[A", i)) { t.push("haut"); i += 2; } else if (s.startsWith("\x1b[B", i)) { t.push("bas"); i += 2; }
    else if (s[i] === "\r" || s[i] === "\n") t.push("entree"); else if (s[i] === "\x03") t.push("ctrl-c");
    else if (s[i] === "k") t.push("haut"); else if (s[i] === "j") t.push("bas"); else if (s[i] === "q" || s[i] === "x" || s[i] === "b" || s[i] === "p") t.push(s[i]);
  }
  return t;
}

/** Touches lues sur l'entrée standard (mode brut déjà posé par l'appelant). @param {{read:(b:Uint8Array)=>Promise<number|null>}} stdin @returns {AsyncGenerator<string>} */
export async function* touchesStdin(stdin) {
  const buf = new Uint8Array(32);
  for (;;) { const n = await stdin.read(buf); if (n === null) return; for (const t of analyserTouches(buf.subarray(0, n))) yield t; }
}

/**
 * Lance l'interface. Rend quand l'utilisateur quitte (q, Ctrl-C) ou, en mode `auto`, quand plus aucun disque ne reste.
 * @param {{io:import("./coeur.mjs").IO, mode?:"blanc"|"demo"|null, caps:()=>Caps, peau:any, ecrire:(s:string)=>void, entrees:AsyncIterable<string>, notifier:(n:import("./modele.mjs").Notification)=>Promise<void>,
 *   options?:()=>Promise<Record<string,string>>, propres?:()=>Promise<Set<string>>, marquer?:(nom:string)=>Promise<unknown>, auto?:boolean, intervalleMs?:number, imageMs?:number, fermetureMs?:number, maintenant?:()=>number,
 *   surTouche?:(t:string)=>void, journaliser?:(e:import("./journal.mjs").Entree)=>unknown, selection?:string, peaux?:Record<string,any>, peauNom?:string}} o
 * @returns {Promise<{modele:Modele}>}
 */
export async function lancer(o) {
  const intervalle = o.intervalleMs ?? 1000, imageMs = o.imageMs ?? 125, fermeture = o.fermetureMs ?? 4000, now = o.maintenant ?? Date.now;
  let m = modeleVide(o.mode ?? null), image = 0, avuDisque = false, dernierDisque = now();
  /** @type {Promise<void>[]} */ const rangements = [];
  /** @type {(v?:unknown)=>void} */ let terminer = () => {};
  const attente = new Promise((ok) => { terminer = ok; });
  /** Le journal ne fait JAMAIS échouer l'interface. */
  const jrn = async (/** @type {import("./journal.mjs").Entree} */ e) => { try { await o.journaliser?.(e); } catch { /* journal indisponible : sans gravité pour le rangement */ } };
  const toast = (/** @type {string} */ sens, /** @type {string} */ texte) => { m = { ...m, toasts: [{ sens, texte, a: now() }, ...m.toasts].slice(0, 3) }; };

  const noms = Object.keys(o.peaux ?? {}); let peauNom = o.peauNom && noms.includes(o.peauNom) ? o.peauNom : noms[0];   // « p » fait défiler les skins
  const dessiner = () => {
    const c = o.caps(), ctx = { couleur: c.couleur, cols: c.cols, peau: (peauNom && o.peaux?.[peauNom]) ?? o.peau, vivant: c.vivant, utf8: c.utf8, peauNom };
    o.ecrire("\x1b[H" + ecran(ctx, m, c.vivant ? image : 0, c.rows).map((l) => l + "\x1b[K").join("\r\n") + "\x1b[J");
  };
  const rafraichir = async () => {
    try {
      const blocs = await o.io.inventaire(), opts = o.options ? await o.options() : {}, r = majInventaire(m, blocs, opts, now(), o.propres ? await o.propres() : undefined);
      m = purger(r.modele, now());
      for (const n of r.notifications) { await o.notifier(n); await jrn(entreeEvenement(n, { mode: m.mode, maintenant: now() })); }
      if (m.cartes.length > 0) { avuDisque = true; dernierDisque = now(); }
      if (o.auto && avuDisque && m.cartes.length === 0 && m.alertes.length === 0 && now() - dernierDisque > fermeture) { terminer(); }
    } catch (e) { toast("warn", t("tui.list_error", { msg: String(e instanceof Error ? e.message : e) })); }
  };
  const ranger = async (/** @type {string} */ nom) => {
    for await (const ev of sequence(nom, o.io)) {
      const c = m.cartes.find((x) => x.disque.nom === nom); if (!c) continue;
      if (ev.t === "etape" && ev.etape === "eteindre" && ev.etat === "en-cours") { try { await o.marquer?.(nom); } catch { /* le marqueur est un confort : sans lui, un autre observateur pourrait annoncer un retrait brutal à tort */ } }
      m = remplacer(m, evenement(c, ev, now()));
      if (ev.t === "verdict") {
        await o.notifier(ev.etat === "debranchable"
          ? { type: "rangement", disque: nom, sens: "ok", titre: t("tui.done_title"), texte: t("tui.done_text", { nom }), cloche: true, bulle: true }
          : { type: "rangement", disque: nom, sens: ev.etat === "demonte-non-eteint" ? "warn" : "bad", titre: t("tui.dont_unplug_title"), texte: ev.raison, cloche: true, bulle: true });
        const fini = m.cartes.find((x) => x.disque.nom === nom); if (fini) await jrn(entreeRangement(fini, { mode: m.mode, maintenant: now() }));
      }
      dessiner();
    }
  };

  await rafraichir();
  if (o.selection) { const i = m.cartes.findIndex((c) => c.disque.nom === o.selection); if (i >= 0) m = { ...m, selection: i }; }   // le disque qui vient d'arriver est CELUI qu'Entrée vise
  dessiner();
  const tImage = setInterval(() => { image++; dessiner(); }, imageMs), tInv = setInterval(() => { rafraichir().then(dessiner); }, intervalle);
  (async () => {
    for await (const t of o.entrees) {
      if (t === "ctrl-c") { terminer(); return; }
      o.surTouche?.(t);
      const a = touche(m, t);
      if (!a) continue;
      if (a.action === "quitter") { terminer(); return; }
      if (a.action === "deplacer") m = { ...m, selection: a.selection };
      else if (a.action === "fermer-alerte") m = fermerAlerte(m, a.id);
      else if (a.action === "peau") { if (noms.length > 1) peauNom = noms[(noms.indexOf(peauNom) + 1) % noms.length]; }
      else if (a.action === "refus") toast("warn", a.raison);
      else if (a.action === "ranger") rangements.push(ranger(a.disque));
      dessiner();
    }
  })();
  await attente;
  clearInterval(tImage); clearInterval(tInv);
  await Promise.allSettled(rangements);
  return { modele: m };
}
