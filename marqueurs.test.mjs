// Preuves des marqueurs de retrait propre : pose, expiration, purge, noms sûrs, tolérance aux pannes de fichier. Hermétique (faux fichiers).
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { DUREE_MARQUEUR_MS, PURGE_MARQUEUR_MS, dossierMarqueurs, poser, propres } from "./marqueurs.mjs";

function faux(dossier = "/run/user/1000/ecluse-usb/ejected", maintenant = 1_000_000) {
  const f = new Map(), supprimes = []; let now = maintenant;
  const o = { dossier, maintenant: () => now, fichiers: {
    ecrire: async (p, t) => { f.set(p, t); },
    lister: async (d) => [...f].filter(([p]) => p.startsWith(d + "/")).map(([p, texte]) => ({ nom: p.slice(d.length + 1), texte })),
    supprimer: async (p) => { supprimes.push(p); f.delete(p); } } };
  return { o, f, supprimes, avancer: (ms) => { now += ms; } };
}

Deno.test("dossier : sous XDG_RUNTIME_DIR (jamais un chemin devine), absent sans lui", () => {
  assertEquals(dossierMarqueurs({ XDG_RUNTIME_DIR: "/run/user/1000" }), "/run/user/1000/ecluse-usb/ejected"); assertEquals(dossierMarqueurs({}), null);
});
Deno.test("pose : écrit l'heure sous le nom du disque ; refuse un nom douteux ; sans dossier, ne fait rien", async () => {
  const m = faux(); assert(await poser("sda", m.o)); assertEquals(m.f.get("/run/user/1000/ecluse-usb/ejected/sda"), "1000000");
  for (const mauvais of ["../etc", "sd a", "", "x", "a/b", "sdb; rm"]) assertEquals(await poser(mauvais, m.o), false, mauvais);
  assertEquals(m.f.size, 1); assertEquals(await poser("sda", { ...m.o, dossier: null }), false);
});
Deno.test("pose : un disque en panne d'écriture rend faux, sans exception", async () => {
  const m = faux(); m.o.fichiers.ecrire = async () => { throw new Error("disque plein"); }; assertEquals(await poser("sda", m.o), false);
});
Deno.test("lecture : un marqueur récent excuse le retrait ; périmé non ; l'heure du futur lointain ou illisible est ignorée", async () => {
  const m = faux(); await poser("sda", m.o); await poser("sdb", m.o);
  assertEquals([...await propres(m.o)].sort(), ["sda", "sdb"]);
  m.avancer(DUREE_MARQUEUR_MS + 1); assertEquals((await propres(m.o)).size, 0);
  m.f.set("/run/user/1000/ecluse-usb/ejected/sdc", "pas un nombre"); m.f.set("/run/user/1000/ecluse-usb/ejected/sdd", String(m.o.maintenant() + 3_600_000)); assertEquals((await propres(m.o)).size, 0);
});
Deno.test("purge : les marqueurs de plus de dix minutes sont supprimés ; les récents restent", async () => {
  const m = faux(); await poser("sda", m.o); m.avancer(PURGE_MARQUEUR_MS + 1); await poser("sdb", m.o);
  await propres(m.o); assertEquals(m.supprimes, ["/run/user/1000/ecluse-usb/ejected/sda"]); assert(m.f.has("/run/user/1000/ecluse-usb/ejected/sdb"));
});
Deno.test("lecture : dossier absent ou illisible → aucun excuse (jamais d'exception)", async () => {
  const m = faux(); m.o.fichiers.lister = async () => { throw new Error("absent"); }; assertEquals((await propres(m.o)).size, 0); assertEquals((await propres({ ...m.o, dossier: null })).size, 0);
});
