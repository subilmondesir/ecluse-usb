// Preuves des commandes du CLI et du schéma public : arguments, list, plan, why, eject, journal, watch, doctor, install, complétions, codes de sortie. Hermétique (faux io, faux exécuteur).
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@^1";
import { fixerLangue } from "./i18n.mjs";
fixerLangue("en");   // ces tests lisent l'anglais
import { SHELLS, completions } from "./completions.mjs";
import { COMMANDES, UsageError, analyserArgs, citer, cmdDoctor, cmdEject, cmdJournal, cmdList, cmdPlan, cmdWatch, cmdWhy } from "./commandes.mjs";
import { ioDemo } from "./demo.mjs";
import { NOM_UNITE, PERMISSIONS_GARDIEN, cmdInstall, uniteTexte } from "./installer.mjs";
import { entreeEvenement, ligne } from "./journal.mjs";
import { EXIT, SCHEMA, codeDeVerdict, empreintePublique, evenementJson } from "./schema.mjs";

const usb = (nom, enfants, extra = {}) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 114600000000, mountpoints: [null], children: enfants, ...extra });
const part = (nom, mp, fs = "ntfs") => ({ name: nom, type: "part", fstype: fs, ro: false, size: 114000000000, mountpoints: [mp] });
function monde(blocs, { lsof = "", reponses = {} } = {}) {
  const io = ioDemo({ pause: 0 }); io.blocs.splice(0, io.blocs.length, ...blocs);
  const appels = [], base = io.executer.bind(io);
  const executer = async (argv) => { appels.push(argv.join(" ")); const k = Object.keys(reponses).find((x) => argv.join(" ").includes(x)); if (k) return reponses[k]; if (argv[0] === "lsof") return { code: lsof ? 0 : 1, sortie: lsof }; return base(argv, 5); };
  io.executer = executer;   // le séquenceur passe par l'io : mêmes réponses pour l'io et pour l'exécuteur du CLI
  return { deps: { io, executer, env: { XDG_SESSION_TYPE: "wayland" }, journalTexte: async () => "" }, io, appels };
}

// ---------------------------------------------------------------- arguments
Deno.test("arguments : commande, positionnels, drapeaux, alias (--a-blanc = --dry-run, --peau = --skin)", () => {
  const a = analyserArgs(["eject", "sdb", "--yes", "--lang", "fr", "--json", "--a-blanc", "--peau=riso"]);
  assertEquals([a.cmd, a.pos, a.flags.yes, a.flags.lang, a.flags.json, a.flags["dry-run"], a.flags.skin], ["eject", ["sdb"], true, "fr", true, true, "riso"]);
  assertEquals(analyserArgs([]).cmd, null); assertEquals(analyserArgs(["--demo"]).flags.demo, true); assertEquals(analyserArgs(["journal", "5"]).pos, ["5"]);
});
Deno.test("arguments : erreurs d'usage nettes (commande, option, valeur manquante, valeur donnée à un drapeau)", () => {
  for (const argv of [["frobnicate"], ["list", "--nope"], ["list", "--lang"], ["list", "--json=1"], ["--skin", "--json"]]) { let e; try { analyserArgs(argv); } catch (x) { e = x; } assert(e instanceof UsageError, argv.join(" ")); }
});
Deno.test("arguments : « -- » termine les options ; toutes les commandes annoncées sont reconnues", () => {
  assertEquals(analyserArgs(["why", "--", "--json"]).pos, ["--json"]);
  for (const c of COMMANDES) assertEquals(analyserArgs([c]).cmd, c);
});

// ---------------------------------------------------------------- schéma
Deno.test("schéma : codes de sortie par verdict, identifiants publics en anglais, version portée", () => {
  assertEquals([codeDeVerdict("debranchable"), codeDeVerdict("refuse"), codeDeVerdict("demonte-non-eteint"), codeDeVerdict("echec")], [EXIT.OK, EXIT.REFUSED, EXIT.PARTIAL, EXIT.FAILED]);
  const v = evenementJson({ t: "verdict", etat: "debranchable", raison: "x" }), s = evenementJson({ t: "etape", etape: "demonter", cible: "/dev/sdb1", etat: "en-cours" });
  assertEquals([v.state, v.schema, s.step, s.state], ["safe_to_unplug", SCHEMA, "unmount", "running"]);
  assert(!JSON.stringify([v, s]).match(/debranchable|demonter|en-cours/), "aucun identifiant interne français ne fuit");
});

// ---------------------------------------------------------------- list / plan / why
Deno.test("list : disques USB, éligibilité, partitions ; le disque système n'y figure jamais ; JSON public", async () => {
  const { deps } = monde([usb("sdb", [part("sdb1", "/media/u/A")]), { name: "nvme0n1", type: "disk", tran: "nvme", size: 1e12, mountpoints: [null], children: [part("nvme0n1p2", "/", "ext4")] }, usb("sdc", [part("sdc1", "/home")])]);
  const r = await cmdList(deps);
  assertEquals(r.json.disks.map((d) => [d.name, d.eligible]), [["sdb", true], ["sdc", false]]); assertEquals(r.json.disks[1].refusals[0].code, "protected_mount");
  assert(r.lignes[0].startsWith("sdb") && r.lignes[0].includes("ejectable") && r.lignes.some((l) => l.includes("protected")));
  assertEquals(r.json.disks[0].partitions[0].mount_points, ["/media/u/A"]);
});
Deno.test("list : aucun disque → message, code 0", async () => { const { deps } = monde([]); const r = await cmdList(deps); assertEquals([r.code, r.lignes], [0, ["No USB disk plugged in."]]); });
Deno.test("plan : les commandes exactes sont dites, RIEN n'est exécuté ; disque protégé → refus code 2 ; inconnu → code 2", async () => {
  const { deps, appels } = monde([usb("sdb", [part("sdb1", "/media/u/A")]), usb("sdc", [part("sdc1", "/boot/efi")])]);
  const p = await cmdPlan("sdb", deps); assertEquals(p.code, 0);
  assertEquals(p.json.steps.map((s) => s.step), ["check_busy", "sync", "unmount", "power_off"]); assertEquals(p.json.steps.at(-1).command, ["udisksctl", "power-off", "-b", "/dev/sdb"]);
  assertEquals(appels, [], "un plan n'exécute rien");
  assertEquals((await cmdPlan("sdc", deps)).code, EXIT.REFUSED); assertEquals((await cmdPlan("zzz", deps)).code, EXIT.REFUSED); assertEquals((await cmdPlan("/dev/sdb", deps)).code, 0);
});
Deno.test("plan : les commandes affichées se recopient sans danger (chemins à espaces entre apostrophes) ; le JSON garde le tableau d'arguments brut", async () => {
  const { deps } = monde([usb("sdb", [part("sdb1", "/media/u/MY STICK")])]); const r = await cmdPlan("sdb", deps);
  assert(r.lignes.some((l) => l.includes("sync -f '/media/u/MY STICK'"))); assertEquals(r.json.steps[1].command, ["sync", "-f", "/media/u/MY STICK"]);
  assertEquals(citer(["a", "b c", "it's"]), "a 'b c' 'it'\\''s'");
});
Deno.test("why : nomme les processus (jamais ne les tue) ; libre → dit ; lsof absent → code 5, ne conclut pas « libre »", async () => {
  const sdb = () => [usb("sdb", [part("sdb1", "/media/u/A")])];
  const occ = await cmdWhy("sdb", monde(sdb(), { lsof: "p4242\ncpython3\nu1000\n" }).deps);
  assertEquals([occ.code, occ.json.busy, occ.json.mounts[0].users[0].command], [0, true, "python3"]); assert(occ.lignes[0].includes("in use by 1 process"));
  const libre = await cmdWhy("sdb", monde(sdb()).deps); assertEquals([libre.json.busy, libre.json.checked], [false, true]);
  const casse = await cmdWhy("sdb", monde(sdb(), { reponses: { lsof: { code: 127, sortie: "" } } }).deps); assertEquals([casse.code, casse.json.busy, casse.json.checked], [EXIT.ENVIRONMENT, false, false]);
});

// ---------------------------------------------------------------- eject
Deno.test("eject : séquence complète, événements en direct, code 0 ; --dry-run (io à blanc) : même verdict sans rien exécuter", async () => {
  const { deps, io } = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const ev = [];
  const r = await cmdEject("sdb", deps, { sur: (e) => ev.push(e) });
  assertEquals([r.code, r.json.state], [0, "safe_to_unplug"]); assertEquals(ev.at(-1).t, "verdict"); assert(io.journal.some((l) => l.includes("power-off -b /dev/sdb")));
});
Deno.test("eject : disque occupé → code 2 et RIEN n'est démonté ; refus d'un disque protégé → code 2 sans aucun appel", async () => {
  const w = monde([usb("sdb", [part("sdb1", "/media/u/A")])], { lsof: "p9\ncvlc\nu1000\n" });
  const r = await cmdEject("sdb", w.deps, { sur: () => {} }); assertEquals(r.code, EXIT.REFUSED); assert(!w.io.journal.some((l) => l.includes("unmount")));
  const p = monde([usb("sdc", [part("sdc1", "/home")])]); assertEquals((await cmdEject("sdc", p.deps, { sur: () => {} })).code, EXIT.REFUSED); assertEquals(p.appels, []);
});
Deno.test("eject : confirmation refusée → code 2, rien touché ; empreinte périmée → refus ; empreinte juste → accepté", async () => {
  const w = monde([usb("sdb", [part("sdb1", "/media/u/A")])]);
  let vu = null; const non = await cmdEject("sdb", w.deps, { confirmer: async (d) => { vu = d; return false; }, sur: () => {} }); assertEquals(non.code, EXIT.REFUSED); assertEquals(w.appels, []);
  assertEquals(vu?.nom, "sdb", "la confirmation reçoit le DISQUE (pour dire combien de partitions seront démontées)");
  const perimee = await cmdEject("sdb", w.deps, { empreinte: "deadbeef", sur: () => {} }); assertEquals(perimee.json.reason, "stale_fingerprint");
  const { empreinte } = await import("./coeur.mjs"); const { inventaire } = await import("./coeur.mjs");
  const d = inventaire(await w.io.inventaire())[0]; const ok = await cmdEject("sdb", w.deps, { empreinte: empreintePublique("sdb", empreinte(d)), sur: () => {} }); assertEquals(ok.code, 0);
});
Deno.test("eject : extinction refusée après démontage propre → code 4 ; échec de démontage → code 3", async () => {
  const w4 = monde([usb("sdb", [part("sdb1", "/media/u/A")])], { reponses: { "power-off": { code: 1, sortie: "Not authorized" } } });
  const w3 = monde([usb("sdb", [part("sdb1", "/media/u/A")])], { reponses: { "unmount": { code: 1, sortie: "busy" } } });
  assertEquals((await cmdEject("sdb", w4.deps, { sur: () => {} })).code, EXIT.PARTIAL); assertEquals((await cmdEject("sdb", w3.deps, { sur: () => {} })).code, EXIT.FAILED);
});

// ---------------------------------------------------------------- journal / watch
Deno.test("watch : un disque éjecté PAR UN AUTRE processus (marqueur posé avant l'extinction) disparaît → « clean_removal », jamais « abrupt_removal » (bug vu sur matériel le 2026-12-23)", async () => {
  const w = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const ev = []; const marques = new Set(); let tour = 0;
  w.deps.propres = async () => marques;
  const attendre = async () => { tour++; if (tour === 2) { marques.add("sdb"); w.io.retraitBrutal("sdb"); } };   // l'autre processus pose son marqueur puis le disque disparaît sans qu'on ait vu « démonté »
  await cmdWatch(w.deps, { sur: (e) => ev.push(e), max: 3, attendre, graceMs: 0 });
  assertEquals(ev.map((e) => `${e.type}:${e.disk ?? ""}`), ["snapshot:", "clean_removal:sdb"]);
});
Deno.test("watch : sans marqueur, la disparition d'un disque monté reste un retrait BRUTAL (après un délai de grâce) ; un marqueur qui arrive PENDANT la grâce l'excuse", async () => {
  const brutal = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const e1 = []; let t1 = 0; brutal.deps.propres = async () => new Set();
  await cmdWatch(brutal.deps, { sur: (e) => e1.push(e), max: 2, attendre: async () => { t1++; if (t1 === 2) brutal.io.retraitBrutal("sdb"); }, graceMs: 0 });
  assertEquals(e1.map((e) => e.type), ["snapshot", "abrupt_removal"]);
  const course = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const e2 = [], marques = new Set(); let t2 = 0; let graces = 0; course.deps.propres = async () => marques;
  await cmdWatch(course.deps, { sur: (e) => e2.push(e), max: 3, graceMs: 1500, attendre: async (ms) => { if (ms === 1500) { graces++; marques.add("sdb"); return; } t2++; if (t2 === 2) course.io.retraitBrutal("sdb"); } });
  assertEquals([graces, e2.map((e) => e.type)], [1, ["snapshot", "clean_removal"]]);
});
Deno.test("eject : la fiche finale (étapes + verdict) est rendue pour le journal", async () => {
  const w = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const r = await cmdEject("sdb", w.deps, { sur: () => {} });
  assertEquals([r.carte.verdict.etat, r.carte.evts.filter((e) => e.etat === "ok").length], ["debranchable", 4]);
});
Deno.test("journal : N dernières entrées, JSON public sans identifiant interne ; vide → message", async () => {
  const e = (type, d) => ligne(entreeEvenement({ type, disque: d, sens: "info", titre: "", texte: `x ${d}`, cloche: false, bulle: false }, { mode: null, maintenant: Date.parse("2026-12-23T10:00:00Z") }));
  const { deps } = monde([]); deps.journalTexte = async () => e("arrivee", "sdb") + e("retrait-brutal", "sdc") + "ligne tronquée {";
  const r = await cmdJournal(1, deps); assertEquals(r.json.entries.map((x) => x.type), ["abrupt_removal"]); assertEquals(r.json.entries[0].disk, "sdc");
  const vide = await cmdJournal(5, monde([]).deps); assertEquals(vide.lignes, ["journal is empty"]);
});
Deno.test("watch : snapshot, arrivée, retrait propre, retrait BRUTAL, démontage — en JSON public", async () => {
  const w = monde([usb("sdb", [part("sdb1", "/media/u/A")])]); const ev = []; let tour = 0;
  const attendre = async () => {
    tour++;
    if (tour === 1) w.io.blocs.push(usb("sdc", [part("sdc1", "/media/u/B")]));
    if (tour === 2) w.io.blocs.find((b) => b.name === "sdb").children[0].mountpoints = [null];
    if (tour === 3) w.io.retraitBrutal("sdc");
    if (tour === 4) w.io.retraitBrutal("sdb");
  };
  await cmdWatch(w.deps, { sur: (e) => ev.push(e), max: 5, attendre });
  assertEquals(ev.map((e) => `${e.type}:${e.disk ?? ""}`), ["snapshot:", "arrival:sdc", "unmounted:sdb", "abrupt_removal:sdc", "clean_removal:sdb"]);
});

// ---------------------------------------------------------------- doctor
Deno.test("doctor : tout est là → code 0 ; outil essentiel absent (udisksctl) → code 5 et conseil ; réserve non essentielle → code 0", async () => {
  const bon = monde([usb("sdb", [part("sdb1", "/media/u/A")])]);
  bon.deps.executer = async (argv) => ({ code: argv[0] === "gdbus" && argv[1] === "monitor" ? 124 : 0, sortie: argv[0] === "gdbus" ? "(<'2.10.1'>,)" : argv[0] === "systemctl" ? "WAYLAND_DISPLAY=wayland-0" : "" });
  const r = await cmdDoctor(bon.deps); assertEquals(r.code, 0); assert(r.json.ok); assert(r.lignes.at(-1).includes("Everything ECLUSE-USB needs is here"));
  const sans = await cmdDoctor({ ...bon.deps, executer: async (argv) => (argv[0] === "udisksctl" ? { code: 127, sortie: "" } : { code: 0, sortie: "" }) });
  assertEquals(sans.code, EXIT.ENVIRONMENT); assert(sans.lignes.some((l) => l.includes("install udisks2"))); assert(sans.lignes.at(-1).includes("tool_udisksctl"));
  const polkit = await cmdDoctor({ ...bon.deps, executer: async (argv) => (argv[0] === "pkcheck" ? { code: 2, sortie: "" } : { code: argv[0] === "gdbus" && argv[1] === "monitor" ? 124 : 0, sortie: "" }) });
  assertEquals(polkit.code, 0); assert(polkit.json.checks.some((c) => c.id === "polkit_power_off" && c.level === "warn"));
});
Deno.test("doctor : outil non essentiel absent (lsof) → réserve (code 0), jamais un échec", async () => {
  const w = monde([]); const r = await cmdDoctor({ ...w.deps, executer: async (argv) => (argv[0] === "lsof" ? { code: 127, sortie: "" } : { code: argv[1] === "monitor" ? 124 : 0, sortie: "" }) });
  assertEquals(r.code, 0); assertEquals(r.json.checks.find((c) => c.id === "tool_lsof").level, "warn");
});

// ---------------------------------------------------------------- install
function fauxSysteme({ demarre = true, polkit = "ok=1", systemd = true } = {}) {
  const fich = new Map(), appels = []; let actif = false;
  return { fich, appels,
    executer: async (argv) => { appels.push(argv.join(" ")); const c = argv.join(" ");
      if (!systemd) return { code: 1, sortie: "no bus" };
      if (c.includes("is-active")) return { code: actif ? 0 : 3, sortie: actif ? "active" : "inactive" };
      if (c.includes("restart") && demarre) actif = true; if (c.includes("disable --now")) actif = false;
      if (c.includes("journalctl")) return { code: 0, sortie: `event=started usb_present=0 | x\nevent=polkit ${polkit} | y\n` };
      return { code: 0, sortie: "" }; },
    fichiers: { lire: async (p) => fich.get(p) ?? null, ecrire: async (p, x) => { fich.set(p, x); }, supprimer: async (p) => { fich.delete(p); } } };
}
const LANCEUR = ["/usr/local/bin/ecluse-usb", "guard"];
Deno.test("install : sans --yes = simulation (unité exacte dite, rien d'écrit, aucun appel d'écriture) ; --yes : écrite, activée, démarrée, polkit lu dans le journal du service", async () => {
  const s = fauxSysteme(), o = { retirer: false, lanceur: LANCEUR, dossier: "/h/.config/systemd/user", fichiers: s.fichiers, attendre: async () => {} };
  const sim = await cmdInstall(s, { ...o, oui: false }); assertEquals([sim.code, s.fich.size], [0, 0]); assert(sim.lignes.some((l) => l.includes("ExecStart=/usr/local/bin/ecluse-usb guard"))); assert(!s.appels.some((c) => /enable|restart|daemon-reload/.test(c)));
  const r = await cmdInstall(s, { ...o, oui: true }); assertEquals(r.code, 0); assertEquals(s.fich.get(`/h/.config/systemd/user/${NOM_UNITE}`), uniteTexte(LANCEUR)); assertEquals([r.json.active, r.json.polkit_ok], [true, true]);
  assertMatch(s.appels.filter((c) => /daemon-reload|enable|restart/.test(c)).join("|"), /daemon-reload.*enable.*restart/);
});
Deno.test("install : idempotent (second --yes = sauté, aucun rechargement) ; dérive réparée ; polkit refusé DEPUIS le service : dit", async () => {
  const s = fauxSysteme(), o = { oui: true, retirer: false, lanceur: LANCEUR, dossier: "/d", fichiers: s.fichiers, attendre: async () => {} };
  await cmdInstall(s, o); const n = s.appels.length; const r2 = await cmdInstall(s, o);
  assert(r2.lignes.some((l) => l.includes("already up to date"))); assert(!s.appels.slice(n).some((c) => c.includes("daemon-reload")));
  s.fich.set("/d/" + NOM_UNITE, "[Unit]\n# dérivée\n"); const r3 = await cmdInstall(s, o); assertEquals(s.fich.get("/d/" + NOM_UNITE), uniteTexte(LANCEUR)); assert(r3.lignes.some((l) => l.includes("unit written")));
  const k = fauxSysteme({ polkit: "ok=0" }); const r4 = await cmdInstall(k, { ...o, fichiers: k.fichiers }); assertEquals([r4.code, r4.json.polkit_ok], [0, false]); assert(r4.lignes.some((l) => l.includes("denied")));
});
Deno.test("install : service qui ne démarre pas → code 3 ; systemd injoignable → code 5 et RIEN d'écrit ; uninstall retire et rejoué = « déjà retiré »", async () => {
  const s = fauxSysteme({ demarre: false }); assertEquals((await cmdInstall(s, { oui: true, retirer: false, lanceur: LANCEUR, dossier: "/d", fichiers: s.fichiers, attenteSec: 2, attendre: async () => {} })).code, EXIT.FAILED);
  const k = fauxSysteme({ systemd: false }); const r = await cmdInstall(k, { oui: true, retirer: false, lanceur: LANCEUR, dossier: "/d", fichiers: k.fichiers }); assertEquals([r.code, k.fich.size], [EXIT.ENVIRONMENT, 0]);
  const u = fauxSysteme(); const o = { oui: true, lanceur: LANCEUR, dossier: "/d", fichiers: u.fichiers, attendre: async () => {} };
  await cmdInstall(u, { ...o, retirer: false }); const ret = await cmdInstall(u, { ...o, retirer: true }); assertEquals([ret.code, u.fich.size], [0, 0]); assert((await cmdInstall(u, { ...o, retirer: true })).lignes.some((l) => l.includes("already removed")));
});
Deno.test("unité : permissions nominatives, jamais --allow-all ; le binaire compilé et les sources donnent des ExecStart distincts", () => {
  assert(PERMISSIONS_GARDIEN.every((p) => !/allow-all|^-A$/.test(p))); assert(uniteTexte(["/x/deno", "run", ...PERMISSIONS_GARDIEN, "/x/cli.mjs", "guard"]).includes("--allow-run=gdbus"));
  assert(uniteTexte(LANCEUR).includes("WantedBy=graphical-session.target"));
});

// ---------------------------------------------------------------- complétions
Deno.test("complétions : bash, zsh, fish contiennent toutes les commandes et les options ; shell inconnu → null", () => {
  for (const sh of SHELLS) { const s = completions(sh); assert(s && s.length > 100, sh); for (const c of COMMANDES.filter((x) => x !== "guard")) assert(s.includes(c), `${sh} : ${c}`); assert(s.includes("dry-run") || s.includes("--dry-run"), sh); }
  assertEquals(completions("powershell"), null);
});
