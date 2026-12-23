// ECLUSE-USB — `install` / `uninstall` : pose (ou retire) le gardien comme SERVICE UTILISATEUR systemd. Sans --yes : simulation (l'unité exacte est montrée, rien n'est écrit).
// Idempotent (unité conforme + active = sautée), sans root ni sudo, seule écriture : ~/.config/systemd/user/ecluse-usb.service. Tout contact avec le monde est injecté (testable).

import { t } from "./i18n.mjs";
import { EXIT, SCHEMA } from "./schema.mjs";

export const NOM_UNITE = "ecluse-usb.service";
/** Permissions nominatives du gardien (jamais d'autorisation globale). */
export const PERMISSIONS_GARDIEN = Object.freeze(["--allow-read=/proc,/run/user", "--allow-env=XDG_RUNTIME_DIR,XDG_STATE_HOME,HOME,LANG,LC_ALL,LC_MESSAGES,ECLUSE_USB_LANG", "--allow-run=gdbus,lsblk,pkcheck,notify-send,gnome-terminal,konsole,xterm"]);

/**
 * Le texte EXACT de l'unité. `lanceur` : la commande qui démarre le gardien (`["/usr/local/bin/ecluse-usb", "guard"]` pour le binaire compilé,
 * `[deno, "run", ...permissions, cli.mjs, "guard"]` pour les sources).
 * @param {string[]} lanceur @returns {string}
 */
export function uniteTexte(lanceur) {
  return `[Unit]
Description=ECLUSE-USB — USB disk guard (opens the interface when a disk is plugged in)
PartOf=graphical-session.target
After=graphical-session.target

[Service]
Type=simple
ExecStart=${lanceur.join(" ")}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=graphical-session.target
`;
}

/** @typedef {{lire:(p:string)=>Promise<string|null>, ecrire:(p:string, texte:string)=>Promise<void>, supprimer:(p:string)=>Promise<void>}} Fichiers */

/**
 * @param {{executer:(argv:string[], delaiSec:number)=>Promise<{code:number, sortie:string}>}} d
 * @param {{oui:boolean, retirer:boolean, lanceur:string[], dossier:string, fichiers:Fichiers, attenteSec?:number, attendre?:(ms:number)=>Promise<void>}} o
 * @returns {Promise<{code:number, json:any, lignes:string[]}>}
 */
export async function cmdInstall(d, o) {
  const chemin = `${o.dossier}/${NOM_UNITE}`, attendu = uniteTexte(o.lanceur), L = /** @type {string[]} */ ([]);
  const sd = await d.executer(["systemctl", "--user", "show-environment"], 15);
  if (sd.code !== 0) return { code: EXIT.ENVIRONMENT, json: { schema: SCHEMA, action: o.retirer ? "uninstall" : "install", applied: false, error: "systemd_user_unreachable" }, lignes: [t("inst.no_systemd")] };
  const present = await o.fichiers.lire(chemin), etat = present === null ? "absent" : present === attendu ? "up_to_date" : "different";
  L.push(t("inst.unit", { path: chemin }) + `  [${etat === "absent" ? t("inst.state_absent") : etat === "up_to_date" ? t("inst.state_ok") : t("inst.state_drift")}]`);
  const json = /** @type {any} */ ({ schema: SCHEMA, action: o.retirer ? "uninstall" : "install", applied: o.oui, unit_path: chemin, unit_state: etat });
  if (!o.oui) { if (!o.retirer) L.push("", ...attendu.trimEnd().split("\n").map((l) => `  ${l}`)); L.push("", o.retirer ? t("inst.plan_remove") : t("inst.plan")); return { code: EXIT.OK, json, lignes: L }; }

  if (o.retirer) {
    if (present === null) { L.push(t("inst.already_removed")); return { code: EXIT.OK, json, lignes: L }; }
    await d.executer(["systemctl", "--user", "disable", "--now", NOM_UNITE], 30); await o.fichiers.supprimer(chemin); await d.executer(["systemctl", "--user", "daemon-reload"], 30);
    L.push(t("inst.removed")); return { code: EXIT.OK, json, lignes: L };
  }
  if (etat !== "up_to_date") { await o.fichiers.ecrire(chemin, attendu); L.push(t("inst.written", { path: chemin })); await d.executer(["systemctl", "--user", "daemon-reload"], 30); } else L.push(t("inst.skipped"));
  await d.executer(["systemctl", "--user", "enable", NOM_UNITE], 30);
  await d.executer(["systemctl", "--user", "restart", NOM_UNITE], 30);
  L.push(t("inst.enabled"));
  const attendre = o.attendre ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  let actif = false; for (let i = 0; i < (o.attenteSec ?? 20) && !actif; i++) { actif = (await d.executer(["systemctl", "--user", "is-active", NOM_UNITE], 10)).code === 0; if (!actif) await attendre(1000); }
  json.active = actif;
  if (!actif) { L.push(t("inst.not_active")); return { code: EXIT.FAILED, json, lignes: L }; }
  L.push(t("inst.active")); await attendre(1500);
  const jr = await d.executer(["journalctl", "--user", "-u", NOM_UNITE, "--no-pager", "-n", "40", "-o", "cat"], 20);
  const pol = jr.sortie.split("\n").filter((l) => l.includes("event=polkit")).pop();
  if (pol) { json.polkit_ok = pol.includes("ok=1"); L.push(json.polkit_ok ? t("inst.polkit_ok") : t("inst.polkit_ko")); }
  return { code: EXIT.OK, json, lignes: L };
}
