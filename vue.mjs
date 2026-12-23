// ECLUSE-USB — la VUE : fonctions PURES qui rendent des lignes de texte à partir du modèle (modele.mjs). Aucune écriture, aucune horloge : l'animation est pilotée par `image` (un entier).
// Une couleur = un sens (skin changeable en direct : touche « p »), dégradation propre (contexte sans couleur : aucun ANSI, aucune animation ; sans UTF-8 : cadres et glyphes ASCII),
// largeur MESURÉE (jamais une ligne plus large que le terminal).
// Mise en page : un en-tête (logo, puces de skin et de disques), UNE CARTE ENCADRÉE par disque (titre dans le filet, partitions en tableau, plan en ligne d'étapes, avancement),
// les alertes en cadres rouges, un pied de touches. Règle de sûreté de l'écran : « vous pouvez débrancher » ne s'affiche QUE sur le verdict « debranchable » du séquenceur ;
// « NE PAS DÉBRANCHER » s'affiche pendant tout rangement.

import { cellule, degrade, doux, gras, jauge, largeurVisible, replier, sceau, sens, z } from "./vendor/scene-terminal/mod.mjs";
import { aPlat } from "./coeur.mjs";
import { t } from "./i18n.mjs";
import { avancement, etatEtape } from "./modele.mjs";

/** @typedef {import("./vendor/scene-terminal/mod.mjs").Contexte & {vivant?:boolean, utf8?:boolean, peauNom?:string}} Ctx  Contexte de rendu ; `vivant === false` : texte brut, sans animation ; `utf8 === false` : cadres et glyphes ASCII. */
/** @typedef {import("./modele.mjs").Carte} Carte */
/** @typedef {import("./modele.mjs").Modele} Modele */

/** Logo « ECLUSE » : DESSIN ORIGINAL en lettres de bloc (cinq lignes, `█` et espaces — aucune police tierce). @type {readonly string[]} */
export const LOGO = Object.freeze([
  "█████   ████  █      █   █   ████  █████",
  "█      █      █      █   █  █      █    ",
  "████   █      █      █   █   ███   ████ ",
  "█      █      █      █   █      █  █    ",
  "█████   ████  █████   ███   ████   █████",
]);
/** Largeur du logo (mesurée). */
export const LOGO_LARGEUR = 40;
/** Repli compact du logo. */
export const LOGO_COMPACT = "E C L U S E";
const ROUE = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** @param {Ctx} ctx */ const vif = (ctx) => ctx.vivant !== false && ctx.couleur !== "none";
/** @param {Ctx} ctx */ const u8 = (ctx) => ctx.utf8 !== false;
/** @param {number} octets @returns {string} */
export function taille(octets) { return octets >= 1e9 ? `${(octets / 1073741824).toFixed(1).replace(".", ",")} Go` : `${Math.max(1, Math.round(octets / 1048576))} Mo`; }

/**
 * Libellé d'une étape. Un point de montage est nommé par sa PARTITION quand on la connaît (les montages sans étiquette s'appellent « wwn-0x… » : illisible).
 * @param {{etape:string, cible:string}} e @param {import("./coeur.mjs").Disque} [d] @returns {string}
 */
export function libelle(e, d) {
  const base = t(`step.${e.etape}`);
  const nom = d && e.cible.startsWith("/") && !e.cible.startsWith("/dev/") ? aPlat(d.enfants).find((n) => n.montages.includes(e.cible))?.nom : undefined;
  return `${base} — ${nom ?? e.cible.split("/").filter(Boolean).slice(-1)[0] ?? ""}`;
}

/** @param {Ctx} ctx @param {string} etat @param {number} image @returns {string} Le glyphe coloré d'un état d'étape. */
export function glyphe(ctx, etat, image) {
  const c = ctx.couleur, f = (/** @type {string} */ s, /** @type {string} */ g) => `${sens(ctx, s)}${gras(c)}${g}${z(c)}`, a = !u8(ctx);
  switch (etat) {
    case "ok": return f("ok", a ? "OK" : "✔");
    case "en-cours": return f("info", vif(ctx) ? ROUE[image % ROUE.length] : "…");
    case "refus": return f("warn", a ? "!!" : "⚠");
    case "echec": return f("bad", a ? "XX" : "✘");
    default: return `${doux(c)}${a ? "." : "·"}${z(c)}`;
  }
}

/** Logo animé (dégradé) ou repli compact. @param {Ctx} ctx @param {number} image @param {number} rows @returns {string[]} */
export function logo(ctx, image, rows) {
  if (!vif(ctx) || ctx.cols < LOGO_LARGEUR + 2 || rows < 32) return [`  ${vif(ctx) ? degrade(ctx.couleur, LOGO_COMPACT, (image * 3) % 60) : LOGO_COMPACT}`];
  const pad = " ".repeat(Math.trunc((ctx.cols - LOGO_LARGEUR) / 2));
  return LOGO.map((l, i) => pad + degrade(ctx.couleur, l, (image * 5 + i * 4) % 60));
}

// ---------------------------------------------------------------- briques de mise en page
/** Complète à `n` cellules VISIBLES (ou coupe). @param {string} s @param {number} n @returns {string} */
export function pad(s, n) { const v = largeurVisible(s); return v > n ? coupe(s, n) : s + " ".repeat(n - v); }
/** Centre à `n` cellules visibles. @param {string} s @param {number} n @returns {string} */
function centre(s, n) { const v = largeurVisible(s), g = Math.max(n - v, 0), a = Math.trunc(g / 2); return " ".repeat(a) + s + " ".repeat(g - a); }

/**
 * Cadre arrondi de largeur EXACTE `w`, titre dans le filet du haut (à gauche et à droite), bordure de la couleur du sens.
 * @param {Ctx} ctx @param {string} sensB @param {string} gauche @param {string} droite @param {string[]} lignes @param {number} w @param {boolean} [estompe] bordure estompée (carte non choisie)
 * @returns {string[]}
 */
export function boite(ctx, sensB, gauche, droite, lignes, w, estompe = false) {
  const [tl, tr, bl, br, h, v] = u8(ctx) ? ["╭", "╮", "╰", "╯", "─", "│"] : ["+", "+", "+", "+", "-", "|"], col = ctx.couleur, r = z(col);
  const b = (estompe ? doux(col) : "") + sens(ctx, sensB), g = ` ${gauche} `, d = droite ? ` ${droite} ` : "";
  const fill = Math.max(w - 4 - largeurVisible(g) - largeurVisible(d), 1);
  const haut = `${b}${tl}${h}${r}${g}${b}${h.repeat(fill)}${r}${d}${b}${h}${tr}${r}`;
  const corps = lignes.map((l) => `${b}${v}${r} ${pad(l, w - 4)} ${b}${v}${r}`);
  return [haut, ...corps, `${b}${bl}${h.repeat(w - 2)}${br}${r}`];
}

/**
 * Les PHASES du plan (une par type d'étape, dans l'ordre) avec leur état agrégé : « 2/4 » quand une phase porte plusieurs partitions.
 * @param {Carte} c @returns {{etape:string, nom:string, fait:number, total:number, etat:string}[]}
 */
export function phases(c) {
  /** @type {Map<string, import("./coeur.mjs").Etape[]>} */ const g = new Map();
  for (const e of c.prevu) g.set(e.etape, [...(g.get(e.etape) ?? []), e]);
  return [...g].map(([etape, es]) => {
    const etats = es.map((e) => etatEtape(c, e)), fait = etats.filter((x) => x === "ok").length;
    const etat = etats.includes("echec") ? "echec" : etats.includes("refus") ? "refus" : fait === es.length ? "ok" : etats.includes("en-cours") ? "en-cours" : "attente";
    return { etape, nom: t(`phase.${etape}`), fait, total: es.length, etat };
  });
}

/** Le plan en ligne : noms des phases reliés par un filet, glyphes et compteurs dessous. @param {Ctx} ctx @param {Carte} c @param {number} inner @param {number} image @returns {string[]} */
function ligneDePhases(ctx, c, inner, image) {
  const ph = phases(c), n = ph.length; if (n === 0) return [];
  const lien = u8(ctx) ? " ─ " : " - ", cw = Math.max(Math.min(Math.trunc((inner - (n - 1) * 3) / n), 16), 8), col = ctx.couleur;
  const noms = ph.map((p) => centre(`${p.etat === "attente" ? doux(col) : gras(col)}${p.nom}${z(col)}`, cw)).join(`${doux(col)}${lien}${z(col)}`);
  const etats = ph.map((p) => centre(`${glyphe(ctx, p.etat, image)}${p.total > 1 ? ` ${doux(col)}${p.fait}/${p.total}${z(col)}` : ""}`, cw)).join(" ".repeat(3));
  return [noms, etats];
}

/**
 * La bannière d'état d'une carte : la phrase qui compte. « Débranchable » seulement sur le verdict du séquenceur.
 * @param {Ctx} ctx @param {Carte} c @param {number} image @returns {string[]}
 */
export function banniere(ctx, c, image) {
  const col = ctx.couleur;
  if (c.phase === "rangement") {
    const s = vif(ctx) && image % 2 === 0 ? sens(ctx, "bad") + gras(col) : sens(ctx, "bad");
    return [`${s}${u8(ctx) ? "◼" : "#"}  ${t("ban.keep_plugged")}${z(col)}`];
  }
  if (c.phase !== "fini" || !c.verdict) return [];
  const v = c.verdict;
  if (v.etat === "debranchable") return sceau(ctx, "ok", t("ban.can_unplug"), image * 2);
  if (v.etat === "demonte-non-eteint") return sceau(ctx, "warn", v.alerte ? t("ban.wait") : t("ban.unmounted_only"), 0);
  if (v.etat === "refuse") return sceau(ctx, "warn", t("ban.not_done"), 0);
  return sceau(ctx, "ko", t("ban.interrupted"), 0);
}

/**
 * Une carte de disque, encadrée : titre dans le filet, partitions, plan en ligne, avancement, étape en cours, verdict. La bannière « NE PAS DÉBRANCHER » est DANS le cadre ;
 * les sceaux de fin (« vous pouvez débrancher ») sont dessous.
 * @param {Ctx} ctx @param {Carte} c @param {boolean} choisie @param {number} image @returns {string[]}
 */
export function carteRendu(ctx, c, choisie, image) {
  const col = ctx.couleur, d = c.disque, W = Math.min(ctx.cols - 4, 108), inner = W - 4;
  /** @type {string[]} */ const L = [];
  const mq = choisie ? `${sens(ctx, "decide")}${gras(col)}${u8(ctx) ? "▶" : ">"}${z(col)}` : " ";
  for (const p of d.enfants) {
    const monte = p.montages.length > 0, fs = p.fstype ? p.fstype.toUpperCase() : p.taille < 16 * 1048576 ? t("card.reserved") : t("card.unknown");
    const nomMontage = monte ? p.montages[0].split("/").filter(Boolean).slice(-1)[0] ?? "" : "";
    const etat = monte ? `${sens(ctx, "ok")}${u8(ctx) ? "●" : "*"} ${t("card.mounted")}${z(col)}  ${doux(col)}${nomMontage.slice(0, Math.max(inner - 40, 8))}${z(col)}` : `${doux(col)}${u8(ctx) ? "○" : "o"} ${t("card.not_mounted")}${z(col)}`;
    L.push(`${cellule(p.nom, 8)} ${cellule(fs, 9)} ${cellule(taille(p.taille), 9)} ${etat}`);
  }
  const nMontes = d.enfants.filter((p) => p.montages.length > 0).length;
  if (c.drapeau) L.push(`${sens(ctx, "warn")}${gras(col)}${t("card.readonly_flag")}${z(col)}`);
  if (c.phase === "repos" && c.refus.length === 0 && nMontes > 1) L.push(`${sens(ctx, "warn")}${t("card.scope", { n: nMontes })}${z(col)}`);
  if (c.refus.length > 0) L.push("", ...replier(t("card.refused", { raisons: c.refus.map((r) => r.message).join(" ; ") }), inner).map((l) => `${sens(ctx, "bad")}${l}${z(col)}`));
  else {
    L.push("", ...ligneDePhases(ctx, c, inner, image));
    const { fait, total } = avancement(c);
    if (c.phase !== "repos") L.push(`${doux(col)}${t("card.progress")}${z(col)} ${jauge(ctx, fait, Math.max(total, 1), Math.max(Math.min(inner - 20, 40), 8), c.verdict && c.verdict.etat !== "debranchable" ? "warn" : "ok")}  ${fait}/${total}`);
    const courante = c.prevu.find((e) => ["en-cours", "refus", "echec"].includes(etatEtape(c, e)));
    if (courante) { const ev = c.evts.find((x) => x.etape === courante.etape && x.cible === courante.cible); L.push(`${glyphe(ctx, ev?.etat ?? "attente", image)} ${libelle(courante, d)}${ev?.detail ? `  ${doux(col)}${ev.detail.slice(0, 44)}${z(col)}` : ""}`); }
  }
  if (c.verdict && c.phase === "fini") L.push(...replier(c.verdict.raison, inner).map((l) => `${doux(col)}${l}${z(col)}`));
  const ban = banniere(ctx, c, image);
  if (c.phase === "rangement") L.push(...ban);
  const sensB = c.refus.length > 0 ? "bad" : c.phase === "fini" ? (c.verdict?.etat === "debranchable" ? "ok" : "warn") : c.phase === "rangement" ? "info" : choisie ? "decide" : "neutre";
  const cadre = boite(ctx, sensB, `${mq} ${gras(col)}${d.nom}${z(col)}`, `${doux(col)}${taille(d.taille)} · USB${d.lectureSeule ? t("card.hw_readonly") : ""}${z(col)}`, L, W, !choisie && sensB === "neutre");
  return [...cadre.map((l) => "  " + l), ...(c.phase === "rangement" ? [] : ban)];
}

/** @param {Ctx} ctx @param {Modele["alertes"][number]} a @param {number} image @returns {string[]} */
export function alerteRendu(ctx, a, image) {
  const col = ctx.couleur, W = Math.min(ctx.cols - 4, 108), inner = W - 4, s = sens(ctx, a.sens), g = vif(ctx) && image % 2 === 0 ? gras(col) : "";
  const corps = [...a.lignes.flatMap((l) => replier(l, inner)), `${doux(col)}${t("view.close_alert")}${z(col)}`];
  return boite(ctx, a.sens, `${s}${g}${a.titre.slice(0, Math.max(W - 10, 12))}${z(col)}`, "", corps, W).map((l) => "  " + l);
}

/** Le pied : les touches sous forme de capuchons. @param {Ctx} ctx @returns {string} */
function pied(ctx) {
  const col = ctx.couleur, k = (/** @type {string} */ t, /** @type {string} */ l) => `${sens(ctx, "decide")}${gras(col)}${u8(ctx) ? t : t.replace("↑↓", "^v").replace("⏎", "Entree")}${z(col)} ${doux(col)}${l}${z(col)}`;
  return `  ${[k("↑↓", t("keys.choose")), k("⏎", t("keys.eject")), k("p", t("keys.skin")), k("x", t("keys.alert")), k("q", t("keys.quit"))].join("   ")}`;
}

/**
 * L'écran complet, ligne par ligne. Jamais plus large que `ctx.cols`, jamais plus haut que `rows` (le logo cède d'abord la place).
 * @param {Ctx} ctx @param {Modele} m @param {number} image @param {number} rows @returns {string[]}
 */
export function ecran(ctx, m, image, rows) {
  const col = ctx.couleur;
  const entete = (/** @type {string[]} */ l0) => {
    const nb = m.cartes.length, puces = `${ctx.peauNom ? `${doux(col)}${t("view.skin")} ${z(col)}${sens(ctx, "info")}${ctx.peauNom}${z(col)}  ` : ""}${doux(col)}${t(nb === 1 ? "view.disk_one" : "view.disks", { n: nb })}${z(col)}`;
    const gauche = `${gras(col)}ECLUSE-USB${z(col)} ${doux(col)}· ${t("view.tagline")}${z(col)}`, vide = Math.max(ctx.cols - 4 - largeurVisible(gauche) - largeurVisible(puces), 2);
    const regle = `  ${doux(col)}${(u8(ctx) ? "─" : "-").repeat(Math.max(ctx.cols - 4, 4))}${z(col)}`;
    return l0.length > 1 ? [...l0, `  ${gauche}${" ".repeat(vide)}${puces}`, regle] : [`${l0[0]}  ${doux(col)}${t("view.tagline_short")}${z(col)}${" ".repeat(Math.max(ctx.cols - 4 - largeurVisible(l0[0]) - 15 - largeurVisible(puces), 2))}${puces}`, regle];
  };
  const corps = () => {
    /** @type {string[]} */ const L = [];
    if (m.mode) L.push(`  ${sens(ctx, "decide")}${gras(col)}${m.mode === "blanc" ? t("view.mode_blank") : t("view.mode_demo")}${z(col)} ${doux(col)}— ${m.mode === "blanc" ? t("view.mode_blank_text") : t("view.mode_demo_text")}${z(col)}`);
    for (const t of m.toasts) L.push(`  ${sens(ctx, t.sens)}${gras(col)}◆${z(col)} ${t.texte}`);
    if (m.cartes.length === 0) L.push("", `  ${doux(col)}${t("view.none")}${z(col)}`);
    m.cartes.forEach((c, i) => { L.push("", ...carteRendu(ctx, c, i === m.selection, image)); });
    for (const a of m.alertes) L.push("", ...alerteRendu(ctx, a, image));
    L.push("", pied(ctx));
    return L;
  };
  let L = [...entete(logo(ctx, image, rows)), ...corps()];
  if (L.length > rows) L = [...entete([`  ${vif(ctx) ? degrade(ctx.couleur, LOGO_COMPACT, (image * 3) % 60) : LOGO_COMPACT}`]), ...corps()];
  return L.slice(0, Math.max(rows, 4)).map((l) => (largeurVisible(l) > ctx.cols ? coupe(l, ctx.cols) : l));
}

/** Coupe une ligne à `w` cellules VISIBLES sans casser une séquence ANSI. @param {string} s @param {number} w @returns {string} */
export function coupe(s, w) {
  let out = "", vis = 0;
  for (let i = 0; i < s.length;) {
    // deno-lint-ignore no-control-regex
    const m = /^\x1b\[[0-9;?]*[a-zA-Z]/.exec(s.slice(i));
    if (m) { out += m[0]; i += m[0].length; continue; }
    const ch = String.fromCodePoint(s.codePointAt(i) ?? 32);
    if (vis >= w) break;
    out += ch; vis++; i += ch.length;
  }
  return out + (s.includes("\x1b[") ? "\x1b[0m" : "");
}
