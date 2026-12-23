// ECLUSE-USB — internationalisation minimale : un catalogue par langue, des clés stables, des paramètres {nom}. Anglais par défaut ; le français sur demande.
// Langue : `--lang fr|en` > variable ECLUSE_USB_LANG > locale du système (LC_ALL, LC_MESSAGES, LANG : « fr… » → français) > anglais.
// Une clé absente de la langue demandée retombe sur l'anglais, puis sur la clé elle-même (jamais d'exception pour un message).
import { EN } from "./lang-en.mjs";
import { FR } from "./lang-fr.mjs";

/** @typedef {"en"|"fr"} Langue */
/** @type {Record<Langue, Record<string,string>>} */
export const CATALOGUES = { en: EN, fr: FR };
export const LANGUES = /** @type {const} */ (["en", "fr"]);

/** Langue déduite de l'environnement. @param {Record<string,string|undefined>} env @returns {Langue} */
export function detecterLangue(env) {
  const v = (env.ECLUSE_USB_LANG ?? "").toLowerCase();
  if (v === "fr" || v === "en") return v;
  const loc = (env.LC_ALL || env.LC_MESSAGES || env.LANG || "").toLowerCase();
  return loc.startsWith("fr") ? "fr" : "en";
}

/** @type {Langue} */ let courante = "en";
/** Fixe la langue courante. @param {string} l @returns {Langue} */
export function fixerLangue(l) { courante = l === "fr" ? "fr" : "en"; return courante; }
/** @returns {Langue} */ export function langue() { return courante; }

/**
 * Le message d'une clé, paramètres `{nom}` substitués.
 * @param {string} cle @param {Record<string, string|number>} [vars] @returns {string}
 */
export function t(cle, vars) {
  const m = CATALOGUES[courante][cle] ?? CATALOGUES.en[cle] ?? cle;
  return m.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? `{${k}}`));
}
