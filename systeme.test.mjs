// Preuves du contact système d'ECLUSE-USB : délais, outil absent, mode À BLANC (aucune écriture exécutée), notifications. Permissions : deno.json (test).
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { sequence } from "./coeur.mjs";
import { ioABlanc, lancerCommande, notifier } from "./systeme.mjs";

const blocs = () => [{ name: "sdb", type: "disk", tran: "usb", rm: true, ro: false, size: 123000000000, mountpoints: [null], children: [{ name: "sdb1", type: "part", fstype: "ntfs", ro: false, size: 6e10, mountpoints: ["/media/user/CLE"] }] }];
function reelFaux() {
  const appels = [];
  return { appels, async inventaire() { return blocs(); }, async executer(argv) { appels.push(argv.join(" ")); return { code: argv[0] === "lsof" ? 1 : 0, sortie: "" }; }, async attendre() {} };
}

Deno.test("lancerCommande : sortie et code d'un vrai outil ; outil absent → 127 ; délai dépassé → 124 ; non autorisé → 126", async () => {
  const ok = await lancerCommande(["deno", "--version"], 20); assertEquals(ok.code, 0); assert(ok.sortie.includes("deno"));
  assertEquals((await lancerCommande(["outil-inexistant"], 5)).code, 127);
  const t0 = Date.now(); assertEquals((await lancerCommande(["sleep", "5"], 0.2)).code, 124); assert(Date.now() - t0 < 3000, "le délai borne vraiment l'appel");
  assertEquals((await lancerCommande(["ls"], 5)).code, 126);
});

Deno.test("À BLANC : seul lsof atteint le vrai système ; sync, démontage, verrouillage, extinction ne sont JAMAIS exécutés", async () => {
  const reel = reelFaux(), io = ioABlanc(reel), ev = [];
  for await (const e of sequence("sdb", io)) ev.push(e);
  assertEquals(ev.at(-1).etat, "debranchable");
  assert(reel.appels.length > 0 && reel.appels.every((l) => l.startsWith("lsof")), `appels réels : ${reel.appels.join(" | ")}`);
  assert(io.journal.some((l) => l.includes("udisksctl power-off -b /dev/sdb") && l.startsWith("À BLANC")));
});
Deno.test("À BLANC : l'inventaire rendu applique démontages et extinctions sur le réel, sans le modifier", async () => {
  const reel = reelFaux(), io = ioABlanc(reel);
  await io.executer(["udisksctl", "unmount", "-b", "/dev/sdb1"], 5);
  assertEquals((await io.inventaire())[0].children[0].mountpoints, [null]); assertEquals((await reel.inventaire())[0].children[0].mountpoints, ["/media/user/CLE"]);
  await io.executer(["udisksctl", "power-off", "-b", "/dev/sdb"], 5); assertEquals(await io.inventaire(), []);
});

Deno.test("notifier : cloche et bulle selon la notification ; bulle critique sans expiration pour le rouge ; n'échoue jamais", async () => {
  const sortie = [], bulles = [];
  const lancer = async (argv) => { bulles.push(argv); };
  await notifier({ sens: "bad", titre: "T", texte: "X", cloche: true, bulle: true }, (s) => sortie.push(s), lancer);
  await notifier({ sens: "info", titre: "T2", texte: "Y", cloche: false, bulle: false }, (s) => sortie.push(s), lancer);
  assertEquals(sortie, ["\x07"]); assertEquals(bulles.length, 1);
  assert(bulles[0].includes("critical") && bulles[0].join(" ").includes("-t 0"));
  await notifier({ sens: "ok", titre: "T", texte: "X", cloche: false, bulle: true }, () => {}, () => Promise.reject(new Error("notify-send absent")));
});
