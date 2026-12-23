// Preuves du serveur MCP : protocole (initialize, tools/list, tools/call, erreurs JSON-RPC), outils de LECTURE, outil d'ÉCRITURE verrouillé (absent, empreinte, confirmation, à blanc par défaut),
// STDOUT pur. Hermétique (faux disques) + un sous-processus réel pour la pureté de stdout.
import { assert, assertEquals } from "jsr:@std/assert@^1";
import { fixerLangue } from "./i18n.mjs";
fixerLangue("en");
import { ioDemo } from "./demo.mjs";
import { appelerOutil, outils, servirMcp } from "./mcp.mjs";

const usb = (nom, enfants) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 114600000000, mountpoints: [null], children: enfants });
const part = (nom, mp) => ({ name: nom, type: "part", fstype: "ntfs", ro: false, size: 114000000000, mountpoints: [mp] });

/** Joue des requêtes ; rend { reponses (objets JSON), brut (chaînes écrites), io }. */
async function session(requetes, { eject = false, lsof = "" } = {}) {
  const io = ioDemo({ pause: 0 }); io.blocs.splice(0, 2, usb("sdb", [part("sdb1", "/media/u/A")]), usb("sdc", [part("sdc1", "/home")]));
  const base = io.executer.bind(io); io.executer = async (a, d) => (a[0] === "lsof" && lsof ? { code: 0, sortie: lsof } : base(a, d));
  const brut = [];
  const deps = { io, executer: (a, d) => io.executer(a, d), env: {}, journalTexte: async () => "" };
  const lignes = (async function* () { for (const r of requetes) yield typeof r === "string" ? r : JSON.stringify(r); })();
  await servirMcp({ env: eject ? { ECLUSE_USB_MCP_ALLOW_EJECT: "1" } : {}, lignes, ecrire: (s) => brut.push(s), deps, ioReel: io });
  return { reponses: brut.map((s) => JSON.parse(s)), brut, io };
}
const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const appel = (id, name, args) => rpc(id, "tools/call", { name, arguments: args });

Deno.test("protocole : initialize (version négociée, serveur, capacités), ping, notification sans réponse", async () => {
  const { reponses } = await session([rpc(1, "initialize", { protocolVersion: "2024-11-05" }), { jsonrpc: "2.0", method: "notifications/initialized" }, rpc(2, "ping"), rpc(3, "initialize", { protocolVersion: "1999-01-01" })]);
  assertEquals(reponses.length, 3, "la notification ne reçoit pas de réponse");
  assertEquals([reponses[0].result.protocolVersion, reponses[0].result.serverInfo.name, typeof reponses[0].result.capabilities.tools], ["2024-11-05", "ecluse-usb", "object"]);
  assertEquals(reponses[1].result, {}); assertEquals(reponses[2].result.protocolVersion, "2025-06-18", "version inconnue : repli sur la plus récente connue");
});
Deno.test("protocole : erreurs JSON-RPC (JSON invalide, requête invalide, méthode inconnue) — jamais de plantage", async () => {
  const { reponses } = await session(["{pas du json", JSON.stringify({ id: 1, method: "x" }), rpc(2, "nope/nope"), rpc(3, "tools/call", { arguments: {} })]);
  assertEquals(reponses.map((r) => r.error.code), [-32700, -32600, -32601, -32602]);
});
Deno.test("outils : par défaut cinq outils de LECTURE, tous annotés readOnly, aucun outil d'écriture annoncé", async () => {
  const { reponses } = await session([rpc(1, "tools/list")]); const t = reponses[0].result.tools;
  assertEquals(t.map((x) => x.name), ["usb_list", "usb_plan", "usb_why_busy", "usb_journal", "usb_doctor"]); assert(t.every((x) => x.annotations.readOnlyHint === true && x.annotations.destructiveHint === false && x.inputSchema.type === "object"));
});
Deno.test("outils : avec ECLUSE_USB_MCP_ALLOW_EJECT=1, usb_eject apparaît, annoté DESTRUCTIF, empreinte et confirmation requises par son schéma", async () => {
  const t = (await session([rpc(1, "tools/list")], { eject: true })).reponses[0].result.tools.find((x) => x.name === "usb_eject");
  assertEquals([t.annotations.destructiveHint, t.annotations.readOnlyHint, t.inputSchema.required], [true, false, ["disk", "fingerprint", "confirm"]]); assertEquals(outils(false).length, 5);
});
Deno.test("lecture : usb_list, usb_plan (avec empreinte, rien d'exécuté), usb_why_busy (processus nommés), usb_journal, usb_doctor", async () => {
  const { reponses, io } = await session([appel(1, "usb_list", {}), appel(2, "usb_plan", { disk: "sdb" }), appel(3, "usb_why_busy", { disk: "sdb" }), appel(4, "usb_journal", { limit: 5 }), appel(5, "usb_plan", { disk: "sdc" })], { lsof: "p7\ncvlc\nu1000\n" });
  const [l, p, w, j, ref] = reponses.map((r) => r.result);
  assertEquals(l.structuredContent.disks.map((d) => [d.name, d.eligible]), [["sdb", true], ["sdc", false]]);
  assertMatch0(p.structuredContent.fingerprint, /^[0-9a-f]{8}$/); assertEquals(p.structuredContent.steps.at(-1).step, "power_off");
  assertEquals(w.structuredContent.mounts[0].users[0].command, "vlc"); assertEquals(j.structuredContent.entries, []);
  assertEquals(ref.structuredContent.eligible, false); assert(!io.journal.some((x) => x.includes("unmount")), "la lecture n'exécute aucune écriture");
  assert(l.content[0].type === "text" && JSON.parse(l.content[0].text).schema === 1);
});
function assertMatch0(s, re) { assert(re.test(s), `${s} ne correspond pas à ${re}`); }
Deno.test("écriture VERROUILLÉE : sans l'autorisation du serveur, usb_eject est refusé (isError) et RIEN n'est exécuté, même avec de bons arguments", async () => {
  const { reponses, io } = await session([appel(1, "usb_eject", { disk: "sdb", fingerprint: "00000000", confirm: true, dry_run: false })]);
  assertEquals(reponses[0].result.isError, true); assertEquals(reponses[0].result.structuredContent.error, "eject_disabled"); assert(!io.journal.some((x) => x.includes("udisksctl")));
});
Deno.test("écriture : arguments invalides (disque douteux, empreinte absente, confirmation manquante) → isError, rien d'exécuté", async () => {
  const { reponses, io } = await session([appel(1, "usb_eject", { disk: "sdb; rm -rf /", fingerprint: "00000000", confirm: true }), appel(2, "usb_eject", { disk: "sdb", confirm: true }), appel(3, "usb_eject", { disk: "sdb", fingerprint: "00000000", confirm: false }), appel(4, "usb_why_busy", { disk: "../etc" })], { eject: true });
  assert(reponses.every((r) => r.result.isError === true)); assert(!io.journal.some((x) => x.includes("udisksctl")));
});
Deno.test("écriture : empreinte périmée → refus ; empreinte juste + dry_run par défaut → à BLANC (rien d'exécuté) ; dry_run:false explicite → exécuté pour de vrai", async () => {
  const io = ioDemo({ pause: 0 }); io.blocs.splice(0, 2, usb("sdb", [part("sdb1", "/media/u/A")]));
  const deps = { io, executer: (a, d) => io.executer(a, d), env: {}, journalTexte: async () => "" }, o = { ejection: true, ioReel: io };
  const plan = await appelerOutil("usb_plan", { disk: "sdb" }, deps, o), f = plan.structure.fingerprint;
  const sansConfirmation = await appelerOutil("usb_eject", { disk: "sdb", fingerprint: f, confirm: false, dry_run: false }, deps, o);
  assertEquals([sansConfirmation.erreur, sansConfirmation.structure.error], [true, "invalid_arguments"]); assert(!io.journal.some((x) => x.includes("udisksctl")), "sans confirmation : rien d'exécuté même avec la bonne empreinte");
  const perimee = await appelerOutil("usb_eject", { disk: "sdb", fingerprint: "deadbeef", confirm: true }, deps, o); assertEquals(perimee.erreur, true); assertEquals(perimee.structure.result.reason, "stale_fingerprint");
  assert(!io.journal.some((x) => x.includes("udisksctl")));
  const blanc = await appelerOutil("usb_eject", { disk: "sdb", fingerprint: f, confirm: true }, deps, o);
  assertEquals([blanc.erreur, blanc.structure.dry_run, blanc.structure.result.state], [false, true, "safe_to_unplug"]); assert(!io.journal.some((x) => x.includes("udisksctl")), "à blanc : rien d'exécuté sur le disque");
  const vrai = await appelerOutil("usb_eject", { disk: "sdb", fingerprint: f, confirm: true, dry_run: false }, deps, o);
  assertEquals([vrai.structure.dry_run, vrai.structure.result.state], [false, "safe_to_unplug"]); assert(io.journal.some((x) => x.includes("udisksctl power-off -b /dev/sdb")));
});
Deno.test("écriture : un disque protégé reste refusé même avec dry_run:false et la bonne empreinte (la garde du cœur ne se négocie pas)", async () => {
  const io = ioDemo({ pause: 0 }); io.blocs.splice(0, 2, usb("sdc", [part("sdc1", "/home")]));
  const deps = { io, executer: (a, d) => io.executer(a, d), env: {}, journalTexte: async () => "" };
  const r = await appelerOutil("usb_eject", { disk: "sdc", fingerprint: "00000000", confirm: true, dry_run: false }, deps, { ejection: true, ioReel: io });
  assertEquals(r.structure.result.state, "refused"); assert(!io.journal.some((x) => x.includes("udisksctl")));
});
Deno.test("STDOUT pur : tout ce que le serveur écrit est une ligne JSON-RPC 2.0, sans exception ; sous-processus réel : initialize puis tools/list, sortie propre à la fermeture de stdin", async () => {
  const { brut } = await session([rpc(1, "initialize", {}), rpc(2, "tools/list"), "n'importe quoi", appel(3, "usb_list", {})]);
  for (const s of brut) { assert(s.endsWith("\n")); const m = JSON.parse(s); assertEquals(m.jsonrpc, "2.0"); }
  const cli = new URL("./cli.mjs", import.meta.url).pathname;
  const p = new Deno.Command(Deno.execPath(), { args: ["run", "--allow-read", "--allow-env", "--allow-run=lsblk,findmnt,lsof,gdbus,pkcheck,systemctl,notify-send,udisksctl,gnome-terminal,konsole,xterm", cli, "mcp"], env: { PATH: Deno.env.get("PATH") ?? "/usr/bin", DENO_DIR: Deno.env.get("DENO_DIR") ?? `${Deno.env.get("HOME")}/.cache/deno`, LANG: "C" }, stdin: "piped", stdout: "piped", stderr: "piped" }).spawn();
  const w = p.stdin.getWriter(); await w.write(new TextEncoder().encode(JSON.stringify(rpc(1, "initialize", { protocolVersion: "2024-11-05" })) + "\n" + JSON.stringify(rpc(2, "tools/list")) + "\n")); await w.close();
  const sortie = await p.output(); const lignes = new TextDecoder().decode(sortie.stdout).trim().split("\n");
  assertEquals([sortie.code, lignes.length], [0, 2]); assertEquals(JSON.parse(lignes[1]).result.tools.length, 5); assert(lignes.every((l) => JSON.parse(l).jsonrpc === "2.0"));
});
