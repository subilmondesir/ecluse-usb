// scene — terminal rendering kit (vendored, trimmed): capability detection, colour depth, "one colour = one meaning" skins, gauges, seals, safe text measurement.
// All rendering functions are PURE (they return lines): no side effects, therefore testable. Degrades cleanly: not a terminal, NO_COLOR, TERM=dumb or < 72x24 -> plain text, no ANSI.
// Skins are JSON files in ./peaux (colours projected onto a dark terminal background with a WCAG contrast >= 6).


/** @typedef {"true"|"256"|"16"|"none"} Couleur  Profondeur de couleur du terminal. */
/** @typedef {"ok"|"warn"|"bad"|"info"|"decide"|"neutre"} Sens  Une couleur = un sens. */
/** @typedef {{vivant:boolean, couleur:Couleur, cols:number, rows:number, utf8:boolean}} Capacites  Ce que le terminal sait faire. */
/** @typedef {Record<Sens, [number,number,number]>} JetonsPeau  Couleurs de terminal d'une peau (rgb 0-255). */
/** @typedef {{couleur:Couleur, cols:number, peau:JetonsPeau}} Contexte  Contexte de rendu des planches. */

const ESC = "\x1b";

// ---------------------------------------------------------------- détection
/**
 * Détecte les capacités d'un flux de sortie. Vif seulement si le flux est un terminal, UTF-8, sans NO_COLOR, TERM≠dumb, au moins 72 × 24.
 * @param {{env?:Record<string,string>, terminal?:boolean, cols?:number, rows?:number, force?:boolean, couleur?:Couleur}} [o]
 * @returns {Capacites}
 */
export function detecter(o = {}) {
  const env = o.env ?? Deno.env.toObject();
  const terminal = o.terminal ?? (Deno.stderr.isTerminal?.() ?? false);
  const lang = env.LC_ALL || env.LC_CTYPE || env.LANG || "";
  const utf8 = /utf-?8/i.test(lang) || o.force === true;
  let cols = o.cols, rows = o.rows;
  if (cols === undefined || rows === undefined) { try { const t = Deno.consoleSize(); cols ??= t.columns; rows ??= t.rows; } catch { /* pas de terminal */ } }
  cols = Math.min(cols ?? 80, 120); rows ??= 24;
  let vivant = (o.force === true || (terminal && !env.NO_COLOR && (env.TERM ?? "dumb") !== "dumb")) && utf8;
  if (cols < 72 || rows < 24) vivant = false;
  /** @type {Couleur} */ let couleur = "none";
  if (vivant) {
    const ct = o.couleur ?? env.COLORTERM ?? "";
    couleur = o.couleur ?? (/^(true|truecolor|24bit)$/.test(ct) ? "true" : /256color|direct/.test(env.TERM ?? "") ? "256" : "16");
  }
  return { vivant, couleur, cols, rows, utf8 };
}

// ---------------------------------------------------------------- palette arc-en-ciel et couleurs
/** Palette arc-en-ciel de 60 teintes (saturation 85 %, valeur 100 %), arithmétique ENTIÈRE comme le shell. @type {readonly [number,number,number][]} */
export const PAL = Object.freeze(Array.from({ length: 60 }, (_, i) => {
  const h = i * 6, s = 217, f = h % 60, p = 255 - s, q = 255 - Math.trunc(s * f / 60), t = 255 - Math.trunc(s * (60 - f) / 60);
  switch (Math.trunc(h / 60)) { case 0: return [255, t, p]; case 1: return [q, 255, p]; case 2: return [p, 255, t]; case 3: return [p, q, 255]; case 4: return [t, p, 255]; default: return [255, p, q]; }
}));

/**
 * Séquence ANSI de premier plan pour un rgb, selon la profondeur du terminal.
 * @param {Couleur} c @param {number} r @param {number} g @param {number} b @returns {string}
 */
export function fg(c, r, g, b) {
  if (c === "true") return `${ESC}[38;2;${r};${g};${b}m`;
  if (c === "256") return `${ESC}[38;5;${16 + 36 * Math.trunc(r * 5 / 255) + 6 * Math.trunc(g * 5 / 255) + Math.trunc(b * 5 / 255)}m`;
  if (c === "16") {
    const m = Math.max(r, g, b); let n = 0;
    if (r > Math.trunc(m * 2 / 3)) n |= 1; if (g > Math.trunc(m * 2 / 3)) n |= 2; if (b > Math.trunc(m * 2 / 3)) n |= 4;
    return `${ESC}[${30 + n}m`;
  }
  return "";
}
/** Remise à zéro, gras, estompé (vides si pas de couleur). @param {Couleur} c */
export const z = (c) => (c === "none" ? "" : `${ESC}[0m`);
/** @param {Couleur} c */ export const gras = (c) => (c === "none" ? "" : `${ESC}[1m`);
/** @param {Couleur} c */ export const doux = (c) => (c === "none" ? "" : `${ESC}[2m`);
/**
 * Couleur d'un sens, dans la peau du contexte (« une couleur = un sens »).
 * @param {Contexte} ctx @param {string} sens @returns {string}
 */
export function sens(ctx, sens) {
  const t = ctx.peau[/** @type {Sens} */ (sens)] ?? ctx.peau.neutre;
  return fg(ctx.couleur, t[0], t[1], t[2]);
}
/**
 * Texte en dégradé arc-en-ciel, caractère par caractère (les espaces ne sont pas colorés).
 * @param {Couleur} c @param {string} texte @param {number} phase @returns {string}
 */
export function degrade(c, texte, phase) {
  if (c === "none") return texte;
  let out = ""; let i = 0;
  for (const ch of texte) {
    if (ch === " ") { out += " "; i++; continue; }
    const idx = (i * 2 + phase) % 60, [r, g, b] = PAL[idx];
    out += c === "true" ? `${ESC}[38;2;${r};${g};${b}m${ch}` : c === "256" ? `${ESC}[38;5;${16 + 36 * Math.trunc(r * 5 / 255) + 6 * Math.trunc(g * 5 / 255) + Math.trunc(b * 5 / 255)}m${ch}` : `${ESC}[3${(Math.trunc(idx / 10) % 6) + 1}m${ch}`;
    i++;
  }
  return out + `${ESC}[0m`;
}

// ---------------------------------------------------------------- utilitaires purs
/** Complète ou tronque À LA LARGEUR en caractères (jamais en octets). @param {string} s @param {number} w @returns {string} */
export function cellule(s, w) { const c = [...s].slice(0, Math.max(w, 0)); return c.join("") + " ".repeat(Math.max(w - c.length, 0)); }
/** Largeur visible d'une chaîne (ANSI retiré). @param {string} s @returns {number} */
export function largeurVisible(s) { return [...s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\x1b[78]/g, "")].length; }
/**
 * Barre à huitièmes de bloc, colorée par le sens ; le reste en tracé fin estompé. Largeur EXACTE `w`.
 * @param {Contexte} ctx @param {number} v @param {number} m @param {number} w @param {string} [s] @returns {string}
 */
export function jauge(ctx, v, m, w, s = "ok") {
  if (m <= 0) m = 1; if (v > m) v = m; if (v < 0) v = 0;
  const part = [" ", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
  const eighths = Math.trunc(v * w * 8 / m), plein = Math.trunc(eighths / 8), frac = eighths % 8, reste = w - plein - (frac > 0 ? 1 : 0);
  return sens(ctx, s) + "█".repeat(plein) + (frac > 0 ? part[frac] : "") + z(ctx.couleur) + doux(ctx.couleur) + "─".repeat(Math.max(reste, 0)) + z(ctx.couleur);
}
/** Replie un texte à `w` caractères, aux espaces (algorithme glouton ; mot plus long que `w` : coupé net). @param {string} t @param {number} w @returns {string[]} */
export function replier(t, w) {
  w = Math.trunc(w) >= 1 ? Math.trunc(w) : 1; // T-024 : une largeur ≤ 0 (ou NaN) boucle sans fin — repli sur 1, comme _sc_wrap côté shell (parité)
  const mots = t.split(/\s+/).filter(Boolean); /** @type {string[]} */ const lignes = []; let cur = "";
  for (let m of mots) {
    while ([...m].length > w) { if (cur) { lignes.push(cur); cur = ""; } lignes.push([...m].slice(0, w).join("")); m = [...m].slice(w).join(""); }
    if (cur === "") cur = m; else if ([...cur].length + 1 + [...m].length <= w) cur += " " + m; else { lignes.push(cur); cur = m; }
  }
  if (cur !== "") lignes.push(cur);
  return lignes;
}

// ---------------------------------------------------------------- logo, sceau, marque
/**
 * Bandeau final (3 lignes) : dégradé pour ok, une couleur de sens pour warn/ko.
 * @param {Contexte} ctx @param {"ok"|"warn"|"ko"} etat @param {string} texte @param {number} [phase] @returns {string[]}
 */
export function sceau(ctx, etat, texte, phase = 0) {
  const sym = etat === "ok" ? "✔" : etat === "warn" ? "⚠" : "✘", w = ctx.cols - 4, cadre = "═".repeat(w), ligne = `  ${sym}  ${texte}  ${sym}`, c = ctx.couleur;
  if (etat === "ok") return [`  ${degrade(c, cadre, phase)}`, `  ${gras(c)}${degrade(c, ligne, phase)}`, `  ${degrade(c, cadre, phase + 30)}`];
  const s = sens(ctx, etat === "ko" ? "bad" : "warn");
  return [`  ${s}${cadre}`, `  ${gras(c)}${s}${ligne}`, `  ${s}${cadre}${z(c)}`];
}
// ---------------------------------------------------------------- peaux : la couleur vient des skins, projetée pour un fond de terminal sombre
/** Noms des skins gérées. */
export const PEAUX = Object.freeze(["atelier", "basalte", "riso", "neo-brutal", "cinema"]);
/** Contraste WCAG minimal d'une couleur de sens sur le fond du terminal (AA = 4,5 ; on vise 6 : lisible au premier regard, sur fond d'écran en image). */
export const CONTRASTE_MIN = 6;
/** Fond de terminal supposé (sombre) pour la projection de contraste. @type {[number,number,number]} */
export const FOND_TERMINAL = [18, 14, 11];
/** @param {string} h @returns {[number,number,number]} */
export function hexVersRgb(h) { const n = parseInt(h.replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
/** Luminance relative WCAG. @param {number[]} rgb */
function lum([r, g, b]) { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
/** Rapport de contraste WCAG entre deux couleurs. @param {number[]} a @param {number[]} b @returns {number} */
export function contraste(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
/** @param {number[]} rgb @returns {[number,number,number]} h(0-360) s l (0-1) */
function versHsl([r, g, b]) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, s, l]; }
/** @param {number} h @param {number} s @param {number} l @returns {[number,number,number]} */
function depuisHsl(h, s, l) { const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = (t) => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return [Math.round(f(h / 360 + 1 / 3) * 255), Math.round(f(h / 360) * 255), Math.round(f(h / 360 - 1 / 3) * 255)]; }
/**
 * Projette une couleur de peau sur un fond de terminal sombre : on garde la teinte et on ne fait monter que la clarté, jusqu'à un contraste WCAG ≥ 6.
 * Une couleur déjà lisible n'est pas modifiée (peau « basalte »).
 * @param {[number,number,number]} rgb @param {[number,number,number]} [fond] @returns {[number,number,number]}
 */
export function projeter(rgb, fond = FOND_TERMINAL) {
  if (contraste(rgb, fond) >= CONTRASTE_MIN) return rgb;
  const [h, s, l0] = versHsl(rgb);
  for (let l = Math.max(l0, 0.4); l <= 0.92; l += 0.01) { const c = depuisHsl(h, s, l); if (contraste(c, fond) >= CONTRASTE_MIN) return c; }
  return depuisHsl(h, s, 0.92);
}
/**
 * Résout une couleur de peau (hex, encre + trame, surimpression) en rgb.
 * @param {any} v @param {Record<string,string>} encres @param {[number,number,number]} papier @returns {[number,number,number]}
 */
function resoudre(v, encres, papier) {
  if (typeof v === "string") return hexVersRgb(v);
  if (v?.surimpression) { const [a, b] = v.surimpression.map((n) => hexVersRgb(encres[n])); return [Math.trunc(a[0] * b[0] / 255), Math.trunc(a[1] * b[1] / 255), Math.trunc(a[2] * b[2] / 255)]; }
  const ink = hexVersRgb(encres[v.encre]), t = v.trame ?? 1;
  return [Math.round(ink[0] * t + papier[0] * (1 - t)), Math.round(ink[1] * t + papier[1] * (1 - t)), Math.round(ink[2] * t + papier[2] * (1 - t))];
}
/**
 * Jetons de terminal d'une skin (le JSON de la peau, lu tel quel).
 * Les cinq sens viennent de `sens` ; « neutre » (le texte) est le plus clair de papier et encre — l'encre d'une peau claire est sombre, son papier clair.
 * @param {any} json @returns {JetonsPeau}
 */
export function jetonsDepuisPeau(json) {
  const encres = json.encres ?? {}, co = json.couleurs ?? {}, papier = resoudre(co.papier ?? "#FFFFFF", encres, [255, 255, 255]), encre = resoudre(co.encre ?? "#000000", encres, papier);
  const out = /** @type {JetonsPeau} */ ({});
  for (const s of ["ok", "warn", "bad", "info", "decide"]) out[/** @type {Sens} */ (s)] = projeter(resoudre(json.sens[s], encres, papier));
  out.neutre = lum(papier) >= lum(encre) ? papier : encre;
  if (contraste(out.neutre, FOND_TERMINAL) < CONTRASTE_MIN) out.neutre = projeter(out.neutre);
  return out;
}
/**
 * Charge une peau d'skin par son nom.
 * @param {string} nom @param {string} [dossier] défaut : le dossier ./peaux @returns {Promise<JetonsPeau>}
 */
export async function chargerPeau(nom, dossier = new URL("./peaux/", import.meta.url).pathname) {
  return jetonsDepuisPeau(JSON.parse(await Deno.readTextFile(`${dossier}${nom}.json`)));
}
