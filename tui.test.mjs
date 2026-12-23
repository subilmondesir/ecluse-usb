// Preuves de la boucle d'ECLUSE-USB (P2) : faux disque (demo.mjs), touches scriptées, sortie collectée. Temporisations réelles mais courtes. Permissions : voir deno.json (test).
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { chargerPeau } from "./vendor/scene-terminal/mod.mjs";
import { ioDemo } from "./demo.mjs";
import { analyserTouches, lancer } from "./tui.mjs";

const peau = await chargerPeau("basalte");
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const caps = () => ({ vivant: false, couleur: "none", cols: 100, rows: 60 });

/** Joue une scène : `scenario(api)` pousse des touches ; renvoie { sortie, notifs, modele, io }. */
async function jouer(scenario, { io = ioDemo({ pause: 0 }), auto = false, selection, journaliser, marquer, propres } = {}) {
  let sortie = ""; const notifs = [], file = []; let reveil = null;
  const entrees = (async function* () { for (;;) { while (file.length) yield file.shift(); await new Promise((ok) => { reveil = ok; }); } })();
  const api = {
    io, touche: (t) => { file.push(t); reveil?.(); },
    attendre: async (motif, ms = 3000) => { const t0 = Date.now(); while (!sortie.includes(motif)) { if (Date.now() - t0 > ms) throw new Error(`« ${motif} » jamais affiché`); await dormir(5); } },
    sortie: () => sortie, estTermine: () => termine,
  };
  let termine = false;
  const fini = lancer({ io, peau, caps, ecrire: (s) => { sortie += s; }, entrees, notifier: async (n) => { notifs.push(n); }, intervalleMs: 10, imageMs: 10, fermetureMs: 40, auto, selection, journaliser, marquer, propres });
  fini.then(() => { termine = true; });
  const garde = setTimeout(() => api.touche("ctrl-c"), 8000);
  await scenario(api); const r = await fini; clearTimeout(garde);
  return { sortie, notifs, modele: r.modele, io };
}

Deno.test("touches : octets de terminal → touches nommées", () => {
  const t = (s) => analyserTouches(new TextEncoder().encode(s));
  assertEquals(t("\x1b[A\x1b[B\r"), ["haut", "bas", "entree"]); assertEquals(t("jkqx\x03"), ["bas", "haut", "q", "x", "ctrl-c"]); assertEquals(t("zz"), []);
});

Deno.test("boucle : rangement complet d'un disque — l'écran affiche « DÉBRANCHER » à la fin seulement, la cloche sonne, l'ordre des appels est le bon", async () => {
  const r = await jouer(async (a) => {
    await a.attendre("sdb"); a.touche("entree"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); a.touche("q");
  });
  const avant = r.sortie.slice(0, r.sortie.indexOf("VOUS POUVEZ DÉBRANCHER"));
  assert(avant.includes("NE PAS DÉBRANCHER"), "le rangement affiche « ne pas débrancher » avant la fin");
  assertEquals(r.io.journal.filter((l) => !l.startsWith("lsof")), ["sync -f /media/demo/CLE-OTG", "udisksctl unmount -b /dev/sdb1", "udisksctl power-off -b /dev/sdb"]);
  assert(r.notifs.some((n) => n.sens === "ok" && n.cloche && n.texte.includes("vous pouvez débrancher")));
  assert(!r.io.journal.some((l) => l.includes("sdc")), "le disque non choisi n'est pas touché");
});

Deno.test("boucle : le marqueur de retrait propre est posé AVANT l'extinction (et une seule fois)", async () => {
  const io = ioDemo({ pause: 0 }); const marques = [];
  const r = await jouer(async (a) => { await a.attendre("sdb"); a.touche("entree"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); a.touche("q"); }, { io, marquer: async (nom) => { marques.push([nom, io.journal.some((l) => l.includes("power-off"))]); } });
  assertEquals(marques, [["sdb", false]], "posé une fois, quand l'extinction n'avait pas encore été lancée"); assert(r.io.journal.some((l) => l.includes("power-off -b /dev/sdb")));
});
Deno.test("boucle : un disque éjecté ailleurs (marqueur d'un autre processus) ne déclenche aucune alerte brutale dans l'interface ouverte", async () => {
  const io = ioDemo({ pause: 0 });
  const r = await jouer(async (a) => { await a.attendre("sdb"); a.io.retraitBrutal("sdb"); await dormir(80); a.touche("q"); }, { io, propres: async () => new Set(["sdb"]) });
  assertEquals(r.modele.alertes, []); assert(!r.sortie.includes("RETRAIT BRUTAL"));
});
Deno.test("boucle : retrait BRUTAL — alerte rouge à l'écran, notification critique avec cloche ; « x » ferme l'alerte", async () => {
  const r = await jouer(async (a) => {
    await a.attendre("sdb"); a.io.retraitBrutal("sdb"); await a.attendre("RETRAIT BRUTAL"); a.touche("x"); await dormir(50); a.touche("q");
  });
  assert(r.notifs.some((n) => n.sens === "bad" && n.cloche && n.bulle && n.titre.includes("retrait brutal")));
  assertEquals(r.modele.alertes, [], "l'alerte a été fermée");
});

Deno.test("boucle : « q » refusé pendant un rangement (dit à l'écran) ; le rangement va à son terme", async () => {
  const io = ioDemo({ pause: 30 });
  const r = await jouer(async (a) => {
    await a.attendre("sdb"); a.touche("entree"); await dormir(40); a.touche("q"); await a.attendre("rangement en cours : attendez la fin"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); a.touche("q");
  }, { io });
  assert(r.io.journal.some((l) => l.includes("power-off -b /dev/sdb")));
});

Deno.test("boucle : un second « Entrée » pendant un rangement est refusé (un seul rangement à la fois)", async () => {
  const io = ioDemo({ pause: 30 });
  const r = await jouer(async (a) => {
    await a.attendre("sdb"); a.touche("entree"); await dormir(40); a.touche("bas"); a.touche("entree"); await a.attendre("un rangement est déjà en cours"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); a.touche("q");
  }, { io });
  assert(!r.io.journal.some((l) => l.includes("sdc")), "le second disque n'est pas touché");
});

Deno.test("boucle : mode auto — se ferme quand plus aucun disque ne reste (retraits propres), jamais avant d'en avoir vu un", async () => {
  const io = ioDemo({ pause: 0 });
  const r = await jouer(async (a) => {
    await a.attendre("sdb");
    for (const nom of ["sdb", "sdc"]) { io.blocs.find((b) => b.name === nom).children[0].mountpoints = [null]; await dormir(60); io.retraitBrutal(nom); }
    await dormir(300);
  }, { io, auto: true });
  assertEquals(r.modele.cartes, []); assertEquals(r.modele.alertes, [], "retraits propres : aucune alerte");
});

Deno.test("boucle : mode auto sans disque au départ — ne se ferme PAS tout seul (on attend un branchement)", async () => {
  const io = ioDemo({ pause: 0 }); io.blocs.splice(0, 2);
  await jouer(async (a) => { await dormir(250); assert(!a.estTermine(), "fermée trop tôt"); a.touche("ctrl-c"); }, { io, auto: true });
});
Deno.test("boucle : le disque ARRIVÉ est sélectionné d'emblée — Entrée immédiat range celui-là, pas le premier de la liste", async () => {
  const r = await jouer(async (a) => { await a.attendre("sdc"); a.touche("entree"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); a.touche("q"); }, { selection: "sdc" });
  assert(r.io.journal.some((l) => l.includes("power-off -b /dev/sdc"))); assert(!r.io.journal.some((l) => l.includes("/dev/sdb")), "le premier disque n'est pas touché");
});
Deno.test("boucle : un nom de sélection inconnu laisse la sélection au début, sans erreur", async () => {
  const r = await jouer(async (a) => { await a.attendre("sdb"); a.touche("q"); }, { selection: "zzz" }); assertEquals(r.modele.selection, 0);
});
Deno.test("journal (boucle) : un rangement complet = une entrée « rangement » avec verdict, étapes et durée ; les arrivées sont journalisées", async () => {
  const entrees = [];
  await jouer(async (a) => { await a.attendre("sdb"); a.touche("entree"); await a.attendre("VOUS POUVEZ DÉBRANCHER"); await dormir(30); a.touche("q"); }, { journaliser: (e) => { entrees.push(e); } });
  const r = entrees.filter((e) => e.type === "rangement"); assertEquals(r.length, 1);
  assertEquals([r[0].disque, r[0].verdict.etat, r[0].etapes.length], ["sdb", "debranchable", 4]); assert(r[0].dureeMs >= 0);
  assertEquals(entrees.filter((e) => e.type === "arrivee").map((e) => e.disque).sort(), ["sdb", "sdc"]);
});
Deno.test("journal (boucle) : un journal qui échoue ne casse JAMAIS l'interface (toutes les notifications partent, aucun « inventaire illisible »)", async () => {
  const entrees = []; let appels = 0;
  const r = await jouer(async (a) => { await a.attendre("sdb"); a.io.retraitBrutal("sdb"); await a.attendre("RETRAIT BRUTAL"); a.touche("q"); }, { journaliser: (e) => { appels++; entrees.push(e); throw new Error("disque plein"); } });
  assert(appels >= 3); assert(entrees.some((e) => e.type === "retrait-brutal")); assertEquals(r.modele.alertes.length, 1);
  assertEquals(r.notifs.filter((n) => n.type === "arrivee").length, 2, "les deux arrivées sont notifiées malgré le journal en panne");
  assert(!r.sortie.includes("inventaire illisible"));
});
Deno.test("boucle : « p » fait défiler les skins, le nom de la skin suit à l'écran", async () => {
  const peaux = { basalte: await chargerPeau("basalte"), riso: await chargerPeau("riso") }; let sortie = "";
  const file = [], io = ioDemo({ pause: 0 }); let r;
  const entrees = (async function* () { for (;;) { while (file.length) yield file.shift(); await dormir(5); } })();
  const fini = lancer({ io, peau: peaux.basalte, peaux, peauNom: "basalte", caps: () => ({ vivant: true, couleur: "true", cols: 100, rows: 50, utf8: true }), ecrire: (s) => { sortie += s; }, entrees, notifier: async () => {}, intervalleMs: 10, imageMs: 10 });
  await dormir(80); assert(sortie.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").includes("peau basalte")); file.push("p"); await dormir(80);
  assert(sortie.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").includes("peau riso")); file.push("ctrl-c"); r = await fini; assert(r);
});
