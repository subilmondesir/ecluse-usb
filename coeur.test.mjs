// Preuves du cœur d'ECLUSE-USB (P1). Hermétique : aucun appel système ; un FAUX `io` journalise chaque appel pour prouver l'ORDRE.
// Lancer : deno test coeur.test.mjs   — les mutants (test-coeur.sh) doivent tous être tués par ce fichier.
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { commande, comparer, drapeauProbable, empreinte, estProtege, inventaire, occupants, plan, refus, sequence } from "./coeur.mjs";

/** Un bloc lsblk de disque USB de test. */
const usb = (nom = "sdb", enfants = [], extra = {}) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 123000000000, mountpoints: [null], children: enfants, ...extra });
const part = (nom, mp, fstype = "ntfs", extra = {}) => ({ name: nom, type: "part", fstype, ro: false, size: 60000000000, mountpoints: mp ? [mp] : [null], ...extra });
const nvme = () => ({ name: "nvme0n1", type: "disk", tran: "nvme", rm: false, size: 1024209543168, mountpoints: [null], children: [part("nvme0n1p2", "/", "ext4")] });
const disque = (b) => inventaire([b])[0];

/** Faux IO : `etat` est l'inventaire vivant (modifiable) ; chaque appel est journalisé ; `reponses` pilote les codes de sortie par motif. */
function fauxIO(etat, { reponses = {}, apresDemonter = true, apresEteindre = true, lsof = "" } = {}) {
  const journal = [];
  const io = {
    journal,
    async executer(argv, delai) {
      journal.push(argv.join(" "));
      assert(delai > 0 && delai <= 120, "tout appel est borné");
      const cle = Object.keys(reponses).find((k) => argv.join(" ").includes(k));
      if (cle) return reponses[cle];
      if (argv[0] === "lsof") return { code: lsof ? 0 : 1, sortie: lsof };
      if (argv[0] === "udisksctl" && argv[1] === "unmount" && apresDemonter) for (const b of etat.blocs) for (const p of b.children ?? []) if (`/dev/${p.name}` === argv[3]) p.mountpoints = [null];
      if (argv[0] === "udisksctl" && argv[1] === "power-off" && apresEteindre) etat.blocs = etat.blocs.filter((b) => `/dev/${b.name}` !== argv[3]);
      return { code: 0, sortie: "" };
    },
    async inventaire() { return structuredClone(etat.blocs); },
    async attendre() {},
  };
  return io;
}
async function jouer(nom, io) { const ev = []; for await (const e of sequence(nom, io)) ev.push(e); return ev; }
const verdict = (ev) => ev.at(-1);
const appels = (io, mot) => io.journal.filter((l) => l.includes(mot));

// ---------------------------------------------------------------- garde de périmètre
Deno.test("garde : une clé USB montée sous /media est éligible", () => {
  assertEquals(refus(disque(usb("sdb", [part("sdb1", "/media/user/CLE")]))), []);
});
Deno.test("garde : le disque NVMe du système est refusé (pas USB, porte /)", () => {
  const c = refus(disque(nvme())).map((r) => r.code);
  assert(c.includes("pas-usb") && c.includes("monte-sur-protege"));
});
Deno.test("garde : un disque USB portant / ou /home ou [SWAP] est refusé (le bus ne suffit pas)", () => {
  for (const mp of ["/", "/home", "/home/user/x", "/boot/efi", "[SWAP]", "/var/lib"]) {
    assert(refus(disque(usb("sdb", [part("sdb1", mp)]))).some((r) => r.code === "monte-sur-protege"), mp);
  }
});
Deno.test("garde : « / » ne protège que lui-même (/media reste libre) ; /homework n'est pas /home", () => {
  assert(!estProtege("/media/user/CLE")); assert(!estProtege("/homework")); assert(estProtege("/home/x")); assert(estProtege("/"));
});
Deno.test("garde : un montage protégé caché dans un volume chiffré est vu", () => {
  const crypt = { name: "luks-abc", type: "crypt", fstype: "ext4", size: 1, mountpoints: ["/home"] };
  assert(refus(disque(usb("sdb", [part("sdb1", null, "crypto_LUKS", { children: [crypt] })]))).length > 0);
});
Deno.test("garde : nom de périphérique douteux refusé ; un « part » n'est pas un disque", () => {
  assert(refus(disque(usb("sd b;rm"))).some((r) => r.code === "nom-invalide"));
  assert(refus({ ...disque(usb()), type: "part" }).some((r) => r.code === "pas-un-disque"));
});
Deno.test("garde : un disque refusé n'a AUCUN plan", () => { assertEquals(plan(disque(nvme())), []); });

// ---------------------------------------------------------------- plan
Deno.test("plan : occupations, puis (sync, démonter) du bas vers le haut, puis extinction en dernier", () => {
  const p = plan(disque(usb("sdb", [part("sdb1", "/media/user/A"), part("sdb2", "/media/user/B", "ext4")])));
  assertEquals(p.map((e) => e.etape), ["occupation", "occupation", "synchroniser", "demonter", "synchroniser", "demonter", "eteindre"]);
  assertEquals(p.at(-1), { etape: "eteindre", cible: "/dev/sdb" });
  assert(p.findIndex((e) => e.etape === "occupation") < p.findIndex((e) => e.etape === "synchroniser"));
});
Deno.test("plan : un disque sans partition montée ne demande que l'extinction", () => {
  assertEquals(plan(disque(usb("sdb", [part("sdb1", null)]))), [{ etape: "eteindre", cible: "/dev/sdb" }]);
});
Deno.test("plan : volume chiffré — démonter le volume, puis VERROUILLER la partition, puis éteindre", () => {
  const crypt = { name: "luks-abc", type: "crypt", fstype: "ext4", size: 1, mountpoints: ["/media/user/SEC"] };
  const p = plan(disque(usb("sdb", [part("sdb1", null, "crypto_LUKS", { children: [crypt] })])));
  assertEquals(p.map((e) => `${e.etape}:${e.cible}`), ["occupation:/media/user/SEC", "synchroniser:/media/user/SEC", "demonter:/dev/mapper/luks-abc", "verrouiller:/dev/sdb1", "eteindre:/dev/sdb"]);
});

// ---------------------------------------------------------------- commandes
Deno.test("commande : tableaux d'arguments exacts, jamais de force", () => {
  assertEquals(commande({ etape: "demonter", cible: "/dev/sdb1" }), ["udisksctl", "unmount", "-b", "/dev/sdb1"]);
  assertEquals(commande({ etape: "eteindre", cible: "/dev/sdb" }), ["udisksctl", "power-off", "-b", "/dev/sdb"]);
  assertEquals(commande({ etape: "synchroniser", cible: "/media/x" }), ["sync", "-f", "/media/x"]);
  for (const e of [{ etape: "demonter", cible: "/dev/sdb1" }, { etape: "eteindre", cible: "/dev/sdb" }, { etape: "verrouiller", cible: "/dev/sdb1" }]) {
    const a = commande(e); assert(!a.some((x) => ["-f", "-l", "--force", "--lazy"].includes(x)), "pas d'option de force");
  }
});
Deno.test("commande : périphérique ou point de montage douteux refusé", () => {
  for (const cible of ["sdb1", "/dev/sdb1; rm -rf /", "/dev/../etc", "/dev/sdb1 -f", "/dev/"]) {
    let leve = false; try { commande({ etape: "demonter", cible }); } catch { leve = true; } assert(leve, cible);
  }
  let leve = false; try { commande({ etape: "occupation", cible: "relatif" }); } catch { leve = true; } assert(leve);
});

// ---------------------------------------------------------------- analyses
Deno.test("occupants : lsof -F, sans doublon de pid", () => {
  const o = occupants("p1234\ncbash\nu1000\np1234\ncbash\nu1000\np55\ncgvfsd-trash\nu1000\n");
  assertEquals(o.map((x) => [x.pid, x.nom]), [[1234, "bash"], [55, "gvfsd-trash"]]);
  assertEquals(occupants(""), []); assertEquals(occupants("n/media/x\n"), []);
});
Deno.test("comparer : un retrait alors que monté est BRUTAL ; un retrait propre ne l'est pas ; une arrivée est vue", () => {
  const monte = inventaire([usb("sdb", [part("sdb1", "/media/user/CLE")])]), propre = inventaire([usb("sdb", [part("sdb1", null)])]);
  assertEquals(comparer(monte, []).brutaux.map((d) => d.nom), ["sdb"]);
  assertEquals(comparer(propre, []).brutaux, []); assertEquals(comparer(propre, []).retraits.length, 1);
  assertEquals(comparer([], monte).arrivees.map((d) => d.nom), ["sdb"]);
  assertEquals(comparer(inventaire([nvme()]), []).retraits, [], "un disque non USB n'est jamais signalé");
});
Deno.test("drapeau probable : NTFS monté en lecture seule, disque non protégé", () => {
  const n = disque(usb("sdb", [part("sdb1", "/media/x")])).enfants[0];
  assert(drapeauProbable(n, "ro,nosuid", false)); assert(!drapeauProbable(n, "rw,nosuid", false)); assert(!drapeauProbable(n, "ro", true));
  assert(!drapeauProbable({ ...n, fstype: "ext4" }, "ro", false));
});
Deno.test("empreinte : change si la structure change, pas si l'état de montage change", () => {
  const a = disque(usb("sdb", [part("sdb1", "/media/x")])), b = disque(usb("sdb", [part("sdb1", null)])), c = disque(usb("sdb", [part("sdb1", null, "ext4")]));
  assertEquals(empreinte(a), empreinte(b)); assert(empreinte(a) !== empreinte(c));
});

// ---------------------------------------------------------------- séquence
Deno.test("séquence : cas nominal — l'ordre exact des appels, verdict « débranchable »", async () => {
  const etat = { blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, io = fauxIO(etat);
  const ev = await jouer("sdb", io);
  assertEquals(verdict(ev).etat, "debranchable");
  assertEquals(io.journal.filter((l) => !l.startsWith("lsof")), ["sync -f /media/user/CLE", "udisksctl unmount -b /dev/sdb1", "udisksctl power-off -b /dev/sdb"]);
  assert(io.journal[0].startsWith("lsof"), "l'occupation est vérifiée AVANT tout");
});
Deno.test("séquence : disque refusé — AUCUN appel, aucun événement d'étape", async () => {
  const io = fauxIO({ blocs: [nvme()] }); const ev = await jouer("nvme0n1", io);
  assertEquals(verdict(ev).etat, "refuse"); assertEquals(io.journal, []);
});
Deno.test("séquence : disque introuvable — refusé sans appel", async () => {
  const io = fauxIO({ blocs: [] }); assertEquals(verdict(await jouer("sdb", io)).etat, "refuse"); assertEquals(io.journal, []);
});
Deno.test("séquence : disque occupé — on nomme les occupants, on ne synchronise ni ne démonte rien", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { lsof: "p4242\ncpython3\nu1000\n" });
  const ev = await jouer("sdb", io);
  assertEquals(verdict(ev).etat, "refuse"); assert(verdict(ev).raison.includes("python3 (4242)"));
  assertEquals(appels(io, "sync"), []); assertEquals(appels(io, "udisksctl"), []);
});
Deno.test("séquence : lsof introuvable ou en délai (code > 1) — on ne conclut PAS « libre », rien n'est touché", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { reponses: { "lsof": { code: 127, sortie: "lsof: not found" } } });
  const ev = await jouer("sdb", io); assertEquals(verdict(ev).etat, "echec"); assertEquals(appels(io, "sync"), []); assertEquals(appels(io, "udisksctl"), []);
});
Deno.test("séquence : sync en échec — rien n'est démonté ni éteint", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { reponses: { "sync -f": { code: 1, sortie: "I/O error" } } });
  assertEquals(verdict(await jouer("sdb", io)).etat, "echec"); assertEquals(appels(io, "udisksctl"), []);
});
Deno.test("séquence : démontage refusé — jamais d'extinction", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { reponses: { "unmount": { code: 1, sortie: "target is busy" } } });
  const ev = await jouer("sdb", io); assertEquals(verdict(ev).etat, "echec"); assertEquals(appels(io, "power-off"), []);
});
Deno.test("séquence : la commande de démontage « réussit » mais le montage reste — jamais d'extinction", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { apresDemonter: false });
  assertEquals(verdict(await jouer("sdb", io)).etat, "echec"); assertEquals(appels(io, "power-off"), []);
});
Deno.test("séquence : deux partitions, la 2e refuse — on s'arrête, la 1re reste démontée, pas d'extinction", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/A"), part("sdb2", "/media/user/B", "ext4")])] }, { reponses: { "unmount -b /dev/sdb2": { code: 1, sortie: "busy" } } });
  assertEquals(verdict(await jouer("sdb", io)).etat, "echec"); assertEquals(appels(io, "power-off"), []);
});
Deno.test("séquence : le disque est REMPLACÉ sous le même nom avant l'extinction — extinction annulée", async () => {
  const etat = { blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, io = fauxIO(etat);
  const brut = io.executer; io.executer = async (argv, d) => { const r = await brut(argv, d); if (argv[1] === "unmount") etat.blocs = [usb("sdb", [part("sdb1", null, "ext4", { size: 7 })], { size: 7 })]; return r; };
  const ev = await jouer("sdb", io);
  assertEquals(verdict(ev).etat, "refuse"); assertEquals(appels(io, "power-off"), []);
});
Deno.test("séquence : une partition REMONTÉE juste avant l'extinction (2e lecture) — extinction annulée", async () => {
  const etat = { blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, io = fauxIO(etat); let lectures = 0;
  const brut = io.inventaire; io.inventaire = async () => { lectures++; const r = await brut(); if (lectures === 2) r[0].children[0].mountpoints = ["/media/user/CLE"]; return r; };
  const ev = await jouer("sdb", io); assertEquals(verdict(ev).etat, "echec"); assertEquals(appels(io, "power-off"), []);
});
Deno.test("séquence : extinction refusée après démontage propre — dit « démonté, non éteint »", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { reponses: { "power-off": { code: 1, sortie: "Not authorized" } } });
  assertEquals(verdict(await jouer("sdb", io)).etat, "demonte-non-eteint");
});
Deno.test("séquence : le disque reste visible après l'extinction — alerte « attendez »", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }, { apresEteindre: false });
  const v = verdict(await jouer("sdb", io)); assertEquals(v.etat, "demonte-non-eteint"); assert(v.alerte === true);
});
Deno.test("séquence : volume chiffré — verrouillé avant l'extinction", async () => {
  const crypt = { name: "luks-abc", type: "crypt", fstype: "ext4", size: 1, mountpoints: ["/media/user/SEC"] };
  const etat = { blocs: [usb("sdb", [part("sdb1", null, "crypto_LUKS", { children: [crypt] })])] }, io = fauxIO(etat);
  const brut = io.executer; io.executer = async (argv, d) => { const r = await brut(argv, d); if (argv[1] === "unmount") etat.blocs[0].children[0].children[0].mountpoints = [null]; return r; };
  const ev = await jouer("sdb", io); assertEquals(verdict(ev).etat, "debranchable");
  const j = io.journal.filter((l) => l.startsWith("udisksctl")); assertEquals(j, ["udisksctl unmount -b /dev/mapper/luks-abc", "udisksctl lock -b /dev/sdb1", "udisksctl power-off -b /dev/sdb"]);
});
Deno.test("séquence : aucun appel n'est un démontage forcé, quel que soit le scénario", async () => {
  const io = fauxIO({ blocs: [usb("sdb", [part("sdb1", "/media/user/CLE")])] }); await jouer("sdb", io);
  for (const l of io.journal) assert(!/ -f( |$)|--force| -l( |$)|lazy/.test(l.replace("sync -f", "sync")), l);
});
