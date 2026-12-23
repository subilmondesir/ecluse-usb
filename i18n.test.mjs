// Preuves de l'internationalisation : parité des catalogues, détection de la langue, repli, et un écran COMPLET rendu en anglais sans reste de français.
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@^1";
import { chargerPeau, largeurVisible } from "./vendor/scene-terminal/mod.mjs";
import { sequence } from "./coeur.mjs";
import { ioDemo } from "./demo.mjs";
import { CATALOGUES, detecterLangue, fixerLangue, langue, t } from "./i18n.mjs";
import { inventaire } from "./coeur.mjs";
import { carte, evenement, majInventaire, modeleVide } from "./modele.mjs";
import { ecran } from "./vue.mjs";

const peau = await chargerPeau("basalte");
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const AUTORISES_IDENTIQUES = new Set(["guard.polkit_ok", "guard.polkit_detail_ko", "tui.list_error", "cli.version"]);   // mêmes mots dans les deux langues
const brut = { couleur: "none", cols: 110, peau, vivant: false };
const texte = (L) => L.join("\n");
const usb = (nom, enfants) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 114600000000, mountpoints: [null], children: enfants });
const part = (nom, mp) => ({ name: nom, type: "part", fstype: "ntfs", ro: false, size: 114000000000, mountpoints: [mp] });

Deno.test("catalogues : mêmes clés, mêmes paramètres, aucun message vide", () => {
  const fr = Object.keys(CATALOGUES.fr).sort(), en = Object.keys(CATALOGUES.en).sort();
  assertEquals(fr, en, "une clé n'existe que dans une langue");
  for (const k of fr) { assert(CATALOGUES.fr[k].length > 0 && CATALOGUES.en[k].length > 0, k); assertEquals(vars(CATALOGUES.fr[k]), vars(CATALOGUES.en[k]), `paramètres différents : ${k}`); }
});
Deno.test("catalogues : l'anglais n'est pas du français recopié", () => {
  for (const k of Object.keys(CATALOGUES.en)) if (!AUTORISES_IDENTIQUES.has(k)) assertNotEquals(CATALOGUES.en[k], CATALOGUES.fr[k], `non traduit : ${k}`);
  for (const [k, v] of Object.entries(CATALOGUES.en)) assert(!/(débrancher|rangement|disque |monté|éteint|écrit|NE PAS|VOUS POUVEZ)/i.test(v), `reste de français dans l'anglais : ${k} = ${v}`);
});
Deno.test("langue : --lang > ECLUSE_USB_LANG > locale (fr…) > anglais ; une locale inconnue donne l'anglais", () => {
  assertEquals(detecterLangue({}), "en"); assertEquals(detecterLangue({ LANG: "fr_FR.UTF-8" }), "fr"); assertEquals(detecterLangue({ LC_ALL: "fr_CA", LANG: "en_US" }), "fr");
  assertEquals(detecterLangue({ LANG: "de_DE" }), "en"); assertEquals(detecterLangue({ ECLUSE_USB_LANG: "en", LANG: "fr_FR" }), "en"); assertEquals(detecterLangue({ ECLUSE_USB_LANG: "fr", LANG: "en_US" }), "fr");
  assertEquals(detecterLangue({ ECLUSE_USB_LANG: "xx", LANG: "fr_FR" }), "fr", "valeur invalide ignorée");
});
Deno.test("t : paramètres substitués, clé inconnue rendue telle quelle, paramètre manquant visible, repli sur l'anglais", () => {
  fixerLangue("en"); assertEquals(t("note.clean_removed", { nom: "sdb" }), "“sdb” removed cleanly"); assertEquals(t("n.existe.pas"), "n.existe.pas");
  assertEquals(t("note.clean_removed"), "“{nom}” removed cleanly"); assertEquals(langue(), "en");
  fixerLangue("fr"); assertEquals(t("note.clean_removed", { nom: "sdb" }), "« sdb » retiré proprement"); fixerLangue("zz"); assertEquals(langue(), "en");
});
Deno.test("anglais : un écran complet (repos, rangement, verdict, alerte, drapeau) ne contient plus de français", () => {
  fixerLangue("en");
  try {
    let m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/STICK"), part("sdb2", "/media/user/DATA")]), usb("sdc", [part("sdc1", "/media/user/BACKUP")])], { sdb1: "ro" }).modele;
    let c = m.cartes[0]; c = evenement(c, { t: "etape", etape: "demonter", cible: "/dev/sdb1", etat: "en-cours" }, 1);
    const ecrans = [texte(ecran(brut, m, 0, 60)), texte(ecran(brut, { ...m, cartes: [c, m.cartes[1]] }, 0, 60)),
      texte(ecran(brut, { ...m, cartes: [evenement(c, { t: "verdict", etat: "debranchable", raison: t("seq.done") }, 2), m.cartes[1]] }, 0, 60)),
      texte(ecran(brut, majInventaire(majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/STICK")])]).modele, []).modele, 0, 60))];
    const tout = ecrans.join("\n");
    for (const mot of ["YOU CAN UNPLUG", "DO NOT UNPLUG", "Unmount", "Flush", "Power off", "mounted", "READ-ONLY", "unmounts 2 partitions", "ABRUPT REMOVAL", "select", "eject", "quit", "USB disk"]) assert(tout.includes(mot), `manque « ${mot} » en anglais`);
    assert(!/(DÉBRANCHER|Occupants|Démont|Extinction|monté |Rangement|choisir|ranger |quitter|RETRAIT|LECTURE SEULE|disque\(s\))/.test(tout), tout.match(/.*(DÉBRANCHER|Occupants|Démont|Extinction|monté |Rangement|choisir|ranger |quitter|RETRAIT|LECTURE SEULE).*/)?.[0]);
    for (const l of ecrans.join("\n").split("\n")) assert(largeurVisible(l) <= 110);
  } finally { fixerLangue("fr"); }
});
Deno.test("anglais : les verdicts du séquenceur sont en anglais (disque refusé, occupé, terminé)", async () => {
  fixerLangue("en");
  try {
    const verdict = async (blocs, lsof = "") => { const io = ioDemo({ pause: 0 }); io.blocs.splice(0, 2, ...blocs); const base = io.executer; io.executer = async (a, d) => (a[0] === "lsof" && lsof ? { code: 0, sortie: lsof } : base(a, d)); let v; for await (const e of sequence(blocs[0].name, io)) v = e; return v.raison; };
    assert((await verdict([usb("sdb", [part("sdb1", "/home")])])).includes("carries “/home”"));
    assert((await verdict([usb("sdb", [part("sdb1", "/media/user/X")])], "p42\ncvim\nu1000\n")).includes("in use by vim (42)"));
    assert((await verdict([usb("sdb", [part("sdb1", "/media/user/X")])])).includes("you can unplug"));
  } finally { fixerLangue("fr"); }
});
