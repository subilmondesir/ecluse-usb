// Preuves du journal des rangements d'ECLUSE-USB : forme, vie privée, relecture tolérante, texte lisible. Pur.
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { inventaire } from "./coeur.mjs";
import { analyser, dossier, entreeEvenement, entreeRangement, formater, ligne } from "./journal.mjs";
import { carte, evenement } from "./modele.mjs";

const usb = (nom, enfants) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 114600000000, mountpoints: [null], children: enfants });
const part = (nom, mp, fs = "ntfs") => ({ name: nom, type: "part", fstype: fs, ro: false, size: 114000000000, mountpoints: [mp] });
function rangee() {
  let c = carte(inventaire([usb("sdb", [part("sdb1", "/media/user/MY STICK")])])[0]);
  for (const [etape, cible] of [["occupation", "/media/user/MY STICK"], ["synchroniser", "/media/user/MY STICK"], ["demonter", "/dev/sdb1"], ["eteindre", "/dev/sdb"]]) {
    c = evenement(c, { t: "etape", etape, cible, etat: "en-cours" }, 1000); c = evenement(c, { t: "etape", etape, cible, etat: "ok" }, 1000);
  }
  return evenement(c, { t: "verdict", etat: "debranchable", raison: "démonté, écrit, éteint : vous pouvez débrancher" }, 4500);
}

Deno.test("journal : un rangement — date, disque, partitions, étapes, durée, verdict", () => {
  const e = entreeRangement(rangee(), { mode: null, maintenant: Date.parse("2026-12-23T13:50:00Z") });
  assertEquals([e.type, e.disque, e.verdict?.etat, e.t], ["rangement", "sdb", "debranchable", "2026-12-23T13:50:00.000Z"]); assert(e.dureeMs > 0);
  assertEquals(e.partitions, [{ nom: "sdb1", fs: "ntfs" }]);
  assertEquals(e.etapes.map((x) => `${x.etape}:${x.partition}:${x.etat}`), ["occupation:sdb1:ok", "synchroniser:sdb1:ok", "demonter:sdb1:ok", "eteindre:sdb:ok"]);
});
Deno.test("journal : la durée part du PREMIER événement d'étape", () => {
  const maintenant = 1000 + 7300; assertEquals(entreeRangement(rangee(), { mode: null, maintenant }).dureeMs, 7300);
});
Deno.test("journal : VIE PRIVÉE — ni étiquette de volume, ni point de montage, ni numéro de série", () => {
  const l = ligne(entreeRangement(rangee(), { mode: "blanc", maintenant: 5000 }));
  assert(!/MY STICK|\/media|serial|SERIAL/.test(l), l);
});
Deno.test("journal : une ligne = une entrée JSON, sans saut de ligne interne", () => {
  const l = ligne({ t: "2026-12-23T00:00:00Z", type: "arrivee", texte: "a\nb\r\nc" });
  assertEquals(l.split("\n").length, 2); assert(l.endsWith("\n")); assertEquals(JSON.parse(l).type, "arrivee");
});
Deno.test("journal : relecture tolérante — une ligne tronquée ou étrangère n'empêche pas de lire le reste", () => {
  const t = ligne({ t: "2026-12-23T01:00:00Z", type: "arrivee", disque: "sdb" }) + '{"t":"2026-12-23T02:00:00Z","type":"rang\n' + "n'importe quoi\n" + '{"x":1}\n' + ligne({ t: "2026-12-23T03:00:00Z", type: "retrait-brutal", disque: "sdb" });
  assertEquals(analyser(t).map((e) => e.type), ["arrivee", "retrait-brutal"]);
});
Deno.test("journal : texte lisible, mode à blanc signalé, N dernières entrées", () => {
  const t = formater([entreeRangement(rangee(), { mode: "blanc", maintenant: Date.parse("2026-12-23T13:50:00Z") }), entreeEvenement({ type: "retrait-brutal", disque: "sdc", sens: "bad", titre: "x", texte: "« sdc » a disparu alors qu'il était monté", cloche: true, bulle: true }, { mode: null, maintenant: Date.parse("2026-12-23T14:00:00Z") })], 5);
  assert(t[0].includes("rangement") && t[0].includes("[DRY-RUN]") && t[0].includes("4/4 étapes") && t[0].includes("debranchable"));
  assert(t[1].includes("retrait-brutal") && t[1].includes("sdc")); assertEquals(formater([entreeEvenement({ type: "arrivee", disque: "a", sens: "info", titre: "", texte: "", cloche: false, bulle: false }, { mode: null, maintenant: 0 })], 0), []);
});
Deno.test("journal : dossier XDG_STATE_HOME, sinon ~/.local/state, sinon rien", () => {
  assertEquals(dossier({ XDG_STATE_HOME: "/s", HOME: "/h" }), "/s/ecluse-usb"); assertEquals(dossier({ HOME: "/h" }), "/h/.local/state/ecluse-usb"); assertEquals(dossier({}), null);
});
