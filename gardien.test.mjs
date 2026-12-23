// Preuves du gardien d'ECLUSE-USB (P3) : parties pures, puis la boucle avec faux disque, faux flux D-Bus et fausse ouverture de fenêtre. Temporisations réelles mais courtes.
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { choisirTerminal, commandeFenetre, estSignalDisque, fenetreOuverte, gardien, permissionsInterface } from "./gardien.mjs";

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const usb = (nom, mp = "/media/user/X") => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 1e11, mountpoints: [null], children: [{ name: `${nom}1`, type: "part", fstype: "ntfs", ro: false, size: 9e10, mountpoints: [mp] }] });

Deno.test("signal : seuls les événements de disques et de blocs d'UDisks2 comptent", () => {
  assert(estSignalDisque("/org/freedesktop/UDisks2: org.freedesktop.DBus.ObjectManager.InterfacesAdded (objpath '/org/freedesktop/UDisks2/block_devices/sdb', {})"));
  assert(estSignalDisque("/org/freedesktop/UDisks2/drives/Kingston: org.freedesktop.DBus.Properties.PropertiesChanged"));
  assert(!estSignalDisque("/org/freedesktop/UDisks2/jobs/3: Completed")); assert(!estSignalDisque("n'importe quoi"));
});
Deno.test("terminal : gnome-terminal d'abord, repli konsole puis xterm, aucun → null", () => {
  assertEquals(choisirTerminal((n) => n === "gnome-terminal" || n === "xterm"), ["gnome-terminal", "--"]);
  assertEquals(choisirTerminal((n) => n === "xterm"), ["xterm", "-e"]); assertEquals(choisirTerminal(() => false), null);
});
Deno.test("fenêtre : commande en tableau d'arguments, permissions nominatives, mode auto, jamais --allow-all", () => {
  const argv = commandeFenetre({ terminal: ["gnome-terminal", "--"], deno: "/usr/local/bin/deno", cli: "/x/cli.mjs", runtime: "/run/user/1000" });
  assertEquals(argv.slice(0, 4), ["gnome-terminal", "--title=ECLUSE-USB", "--geometry=110x40", "--"]);
  assertEquals(argv.slice(-2), ["/x/cli.mjs", "--auto"]);
  assert(argv.includes("--allow-write=/run/user/1000/ecluse-usb.pid,/run/user/1000/ecluse-usb")); assert(!argv.some((a) => /^(-A|--allow-all)$/.test(a)));
  assert(permissionsInterface("/r").every((p) => !/^(-A|--allow-all)$/.test(p)));
});
Deno.test("fenêtre : le disque ARRIVÉ est celui que l'interface choisit d'emblée (--select) ; un nom douteux n'est jamais transmis", () => {
  const base = { terminal: ["gnome-terminal", "--"], deno: "/d", cli: "/x/cli.mjs", runtime: "/r", etat: "/s/ecluse-usb" };
  const a = commandeFenetre({ ...base, selection: "sdb" }); assertEquals(a.slice(-4), ["/x/cli.mjs", "--auto", "--select", "sdb"]);
  assert(a.some((x) => x.startsWith("--allow-write=/r/ecluse-usb.pid,/r/ecluse-usb,/s/ecluse-usb")));
  assert(!commandeFenetre({ ...base, selection: "sdb; rm -rf /" }).includes("--select")); assert(!commandeFenetre(base).includes("--select"));
});
Deno.test("pid : une interface vivante bloque la seconde ; pid absurde ou mort → fenêtre fermée", async () => {
  const vivant = async (pid) => pid === 4242;
  assert(await fenetreOuverte("4242\n", vivant)); assert(!await fenetreOuverte("4243", vivant)); assert(!await fenetreOuverte("", vivant)); assert(!await fenetreOuverte("abc", vivant)); assert(!await fenetreOuverte("1", async () => true));
});

/** Monte un gardien de test ; `api.signal()` simule un événement D-Bus ; `api.fermer()` ferme le flux. */
function monter({ blocs = [], ouverte = false, test = { ok: true, detail: "ok" }, reposMs = 10000 } = {}) {
  const etat = { blocs, ouvertures: 0, notifs: [], journal: [], ouverte };
  let pousser, fin; const file = [];
  const signaux = (async function* () { for (;;) { while (file.length) yield file.shift(); if (fin) return; await new Promise((ok) => { pousser = ok; }); } })();
  const api = { etat, signal: () => { file.push("/org/freedesktop/UDisks2/block_devices/sdz"); pousser?.(); }, fermer: () => { fin = true; pousser?.(); } };
  const promesse = gardien({
    io: { async inventaire() { etat.lectures = (etat.lectures ?? 0) + 1; if (etat.panne) throw new Error("lsblk a échoué"); return structuredClone(etat.blocs); }, async executer() { return { code: 0, sortie: "" }; }, async attendre() {} },
    signaux, ouvrir: async (noms) => { etat.ouvertures++; etat.noms = noms; }, fenetreOuverte: async () => etat.ouverte, notifier: async (titre, texte) => { etat.notifs.push(titre + " " + texte); },
    autoTest: async () => test, journal: (m) => etat.journal.push(m), pasMs: 5, silenceMs: 30, battementMs: 100000, reposMs,
  });
  return { api, promesse };
}

Deno.test("gardien : aucun disque ne rouvre rien au démarrage (les disques déjà présents n'ouvrent PAS de fenêtre)", async () => {
  const { api, promesse } = monter({ blocs: [usb("sda")] }); api.signal(); await dormir(120); api.fermer(); await promesse;
  assertEquals(api.etat.ouvertures, 0);
});
Deno.test("gardien : un disque qui ARRIVE ouvre UNE fenêtre, malgré une rafale de signaux", async () => {
  const { api, promesse } = monter({ blocs: [usb("sda")] });
  api.etat.blocs.push(usb("sdb")); for (let i = 0; i < 6; i++) { api.signal(); await dormir(10); }   // rafale ÉTALÉE sur 60 ms : chaque signal est plus proche du suivant que le silence (30 ms)
  await dormir(150); api.fermer(); await promesse;
  assertEquals(api.etat.ouvertures, 1); assertEquals(api.etat.noms, ["sdb"]); assert(api.etat.lectures <= 3, `rafale = une seule vérification (lectures : ${api.etat.lectures})`);
});
Deno.test("gardien : interface déjà ouverte — pas de seconde fenêtre", async () => {
  const { api, promesse } = monter({ ouverte: true }); api.etat.blocs.push(usb("sdb")); api.signal(); await dormir(120); api.fermer(); await promesse;
  assertEquals(api.etat.ouvertures, 0); assert(api.etat.journal.some((l) => l.includes("déjà ouverte")));
});
Deno.test("gardien : repos entre deux ouvertures — une interface qui planterait aussitôt ne boucle pas", async () => {
  const { api, promesse } = monter();
  api.etat.blocs.push(usb("sdb")); api.signal(); await dormir(120);
  api.etat.blocs.splice(0, 1); api.signal(); await dormir(120);
  api.etat.blocs.push(usb("sdc")); api.signal(); await dormir(120); api.fermer(); await promesse;
  assertEquals(api.etat.ouvertures, 1); assert(api.etat.journal.some((l) => l.includes("repos")));
});
Deno.test("gardien : un disque non USB qui arrive n'ouvre rien", async () => {
  const { api, promesse } = monter(); api.etat.blocs.push({ ...usb("nvme1n1"), tran: "nvme" }); api.signal(); await dormir(120); api.fermer(); await promesse;
  assertEquals(api.etat.ouvertures, 0);
});
Deno.test("gardien : auto-test de polkit refusé — le service le DIT (notification), continue de veiller", async () => {
  const { api, promesse } = monter({ test: { ok: false, detail: "pkcheck code 2" } }); await dormir(30);
  api.etat.blocs.push(usb("sdb")); api.signal(); await dormir(120); api.fermer(); await promesse;
  assert(api.etat.notifs.some((n) => n.includes("polkit"))); assertEquals(api.etat.ouvertures, 1);
});
Deno.test("gardien : auto-test réussi — aucune notification", async () => {
  const { api, promesse } = monter(); await dormir(30); api.fermer(); await promesse; assertEquals(api.etat.notifs, []);
});
Deno.test("gardien : le flux D-Bus se ferme — le gardien s'arrête (systemd le relancera) et le dit", async () => {
  const { api, promesse } = monter(); api.fermer(); const r = await promesse;
  assertEquals(r.raison, "signaux-fermes"); assert(api.etat.journal.at(-1).includes("systemd relance"));
});
Deno.test("gardien : un inventaire illisible n'arrête pas la veille ; le disque arrivé pendant la panne est vu à la reprise", async () => {
  const { api, promesse } = monter(); api.etat.panne = true; api.etat.blocs.push(usb("sdb")); api.signal(); await dormir(120);
  assert(api.etat.journal.some((l) => l.includes("vérification impossible"))); assertEquals(api.etat.ouvertures, 0);
  api.etat.panne = false; api.signal(); await dormir(120); api.fermer(); await promesse; assertEquals(api.etat.ouvertures, 1);
});
Deno.test("gardien : le flux D-Bus ne démarre pas (gdbus absent) — arrêt PROPRE avec la cause au journal, pas une exception", async () => {
  const journal = [];
  const r = await gardien({
    io: { async inventaire() { return []; }, async executer() { return { code: 0, sortie: "" }; }, async attendre() {} },
    signaux: (async function* () { throw new Error("Failed to spawn 'gdbus'"); })(), ouvrir: async () => {}, fenetreOuverte: async () => false, notifier: async () => {},
    autoTest: async () => ({ ok: true, detail: "ok" }), journal: (m) => journal.push(m), pasMs: 5,
  });
  assertEquals(r.raison, "signaux-fermes"); assert(journal.some((l) => l.includes("flux D-Bus en erreur") && l.includes("gdbus")));
});
