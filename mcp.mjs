// ECLUSE-USB — serveur MCP (Model Context Protocol) sur stdio : JSON-RPC 2.0, un message par ligne. STDOUT est SACRÉ : rien d'autre que du JSON-RPC n'y est jamais écrit
// (la marque et les journaux vont sur stderr, seulement si c'est un terminal). Aucune dépendance : le protocole est court et ses sorties sont éprouvées par des tests.
//
// Outils de LECTURE (toujours disponibles) : usb_list · usb_plan (rend une EMPREINTE) · usb_why_busy · usb_journal · usb_doctor.
// Outil d'ÉCRITURE : usb_eject — ABSENT de la liste tant que ECLUSE_USB_MCP_ALLOW_EJECT=1 n'est pas posé ; même alors : empreinte du plan exigée (le disque n'a pas changé), `confirm: true`
// exigé, et `dry_run` vaut VRAI par défaut (le vrai rangement demande `dry_run: false` explicite). La garde du cœur (jamais le disque système, jamais un disque occupé) s'applique quoi que dise l'agent.
import { degrade, detecter } from "./vendor/scene-terminal/mod.mjs";
import { cmdDoctor, cmdEject, cmdJournal, cmdList, cmdPlan, cmdWhy } from "./commandes.mjs";
import { empreinte, inventaire } from "./coeur.mjs";
import { t } from "./i18n.mjs";
import { dossier } from "./journal.mjs";
import { EXIT, SCHEMA, evenementJson, empreintePublique } from "./schema.mjs";
import { dossierMarqueurs, fichiersReels, poser } from "./marqueurs.mjs";
import { ioABlanc, ioReel, lancerCommande } from "./systeme.mjs";

export const VERSION_MCP = "0.1.1";
const PROTOCOLES = ["2025-06-18", "2025-03-26", "2024-11-05"];
const NOM_DISQUE = { type: "string", pattern: "^[A-Za-z0-9_-]{2,32}$", description: "Disk name as shown by `usb_list` (for example sdb)." };

/** @param {boolean} ejection @returns {object[]} Les outils annoncés. */
export function outils(ejection) {
  const lecture = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const liste = [
    { name: "usb_list", description: "List the USB disks, their partitions, mount state and whether ECLUSE-USB would agree to eject them.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: lecture },
    { name: "usb_plan", description: "Show the exact eject plan and commands for a USB disk (nothing is run). Returns a `fingerprint` that `usb_eject` requires.", inputSchema: { type: "object", properties: { disk: NOM_DISQUE }, required: ["disk"], additionalProperties: false }, annotations: lecture },
    { name: "usb_why_busy", description: "Explain why a USB disk cannot be unmounted: which processes use it. Never kills anything.", inputSchema: { type: "object", properties: { disk: NOM_DISQUE }, required: ["disk"], additionalProperties: false }, annotations: lecture },
    { name: "usb_journal", description: "Recent entries of the eject journal (ejects, arrivals, abrupt removals).", inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 200, default: 20 } }, additionalProperties: false }, annotations: lecture },
    { name: "usb_doctor", description: "Check that everything ECLUSE-USB needs is present (UDisks2, polkit rights, tools, terminal, guard service).", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { ...lecture, openWorldHint: false } },
  ];
  if (ejection) liste.push({
    name: "usb_eject", description: "Eject a USB disk safely (flush, unmount, power off). DESTRUCTIVE if run for real: needs the fingerprint from `usb_plan` and `confirm: true`; `dry_run` defaults to true — pass `dry_run: false` only on the user's explicit request.",
    inputSchema: { type: "object", properties: { disk: NOM_DISQUE, fingerprint: { type: "string", pattern: "^[0-9a-f]{8}$" }, confirm: { type: "boolean" }, dry_run: { type: "boolean", default: true } }, required: ["disk", "fingerprint", "confirm"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  });
  return liste;
}

/** @param {string} nom @param {any} args @returns {string|null} Un message d'erreur d'arguments, ou null. */
function verifier(nom, args) {
  const a = args ?? {};
  if (["usb_plan", "usb_why_busy", "usb_eject"].includes(nom) && !(typeof a.disk === "string" && /^[A-Za-z0-9_-]{2,32}$/.test(a.disk))) return "`disk` must be a disk name such as sdb";
  if (nom === "usb_journal" && a.limit !== undefined && !(Number.isInteger(a.limit) && a.limit >= 1 && a.limit <= 200)) return "`limit` must be an integer between 1 and 200";
  if (nom === "usb_eject") {
    if (typeof a.fingerprint !== "string" || !/^[0-9a-f]{8}$/.test(a.fingerprint)) return "`fingerprint` is required (take it from usb_plan)";
    if (a.confirm !== true) return "`confirm: true` is required";
    if (a.dry_run !== undefined && typeof a.dry_run !== "boolean") return "`dry_run` must be a boolean";
  }
  return null;
}

/**
 * Exécute un outil. `deps` : comme pour le CLI (io, executer, env, journalTexte). Rend { texte, structure, erreur }.
 * @param {string} nom @param {any} args @param {any} deps @param {{ejection:boolean, ioReel:any}} o
 */
export async function appelerOutil(nom, args, deps, o) {
  if (nom === "usb_eject" && !o.ejection) return { erreur: true, structure: { schema: SCHEMA, error: "eject_disabled", hint: "set ECLUSE_USB_MCP_ALLOW_EJECT=1 in the server environment" }, texte: "usb_eject is disabled (set ECLUSE_USB_MCP_ALLOW_EJECT=1 in the MCP server environment)" };
  if (!outils(true).some((x) => /** @type {any} */ (x).name === nom)) return { erreur: true, structure: { schema: SCHEMA, error: "unknown_tool", tool: nom }, texte: `unknown tool: ${nom}` };
  const probleme = verifier(nom, args); if (probleme) return { erreur: true, structure: { schema: SCHEMA, error: "invalid_arguments", detail: probleme }, texte: probleme };
  /** @type {{code:number, json:any, lignes:string[]}} */ let r;
  switch (nom) {
    case "usb_list": r = await cmdList(deps); break;
    case "usb_plan": {
      r = await cmdPlan(args.disk, deps);
      if (!r.json.error) { const d = inventaire(await deps.io.inventaire()).find((x) => x.nom === args.disk.replace(/^\/dev\//, "")); if (d) r.json = { ...r.json, fingerprint: empreintePublique(d.nom, empreinte(d)) }; }
      break;
    }
    case "usb_why_busy": r = await cmdWhy(args.disk, deps); break;
    case "usb_journal": r = await cmdJournal(args.limit ?? 20, deps); break;
    case "usb_doctor": r = await cmdDoctor(deps); break;
    default: {   // usb_eject
      const blanc = args.dry_run !== false, evts = /** @type {any[]} */ ([]);
      const io = blanc ? ioABlanc(o.ioReel) : o.ioReel;
      const res = await cmdEject(args.disk, deps, { io, empreinte: args.fingerprint, sur: async (e, d) => { evts.push(evenementJson(e)); if (!blanc && e.t === "etape" && e.etape === "eteindre" && e.etat === "en-cours") await poser(d.nom, { dossier: dossierMarqueurs(deps.env ?? {}), fichiers: fichiersReels(), maintenant: Date.now }); } });
      r = { code: res.code, json: { schema: SCHEMA, dry_run: blanc, exit_code: res.code, events: evts, result: res.json }, lignes: res.lignes };
    }
  }
  return { erreur: nom === "usb_eject" && r.code !== EXIT.OK, structure: r.json, texte: JSON.stringify(r.json) };
}

/**
 * Le serveur : lit des lignes JSON-RPC, répond ligne par ligne.
 * @param {{env:Record<string,string|undefined>, lignes?:AsyncIterable<string>, ecrire?:(s:string)=>void, deps?:any, ioReel?:any}} o @returns {Promise<number>}
 */
export async function servirMcp(o) {
  const ecrire = o.ecrire ?? ((s) => { Deno.stdout.writeSync(new TextEncoder().encode(s)); });
  const ejection = o.env.ECLUSE_USB_MCP_ALLOW_EJECT === "1", reel = o.ioReel ?? ioReel(), dj = dossier(o.env);
  const deps = o.deps ?? { io: reel, executer: lancerCommande, env: o.env, journalTexte: async () => (dj ? await Deno.readTextFile(`${dj}/journal.jsonl`).catch(() => "") : "") };
  if (!o.lignes) { const k = detecter(); if (k.vivant) Deno.stderr.writeSync(new TextEncoder().encode(`  ${degrade(k.couleur, "E C L U S E - U S B", 5)}  MCP (stdio) — ${ejection ? t("cli.mcp_eject_on") : t("cli.mcp_read_only")}\n`)); }
  const repondre = (/** @type {any} */ id, /** @type {any} */ resultat) => ecrire(JSON.stringify({ jsonrpc: "2.0", id, result: resultat }) + "\n");
  const erreur = (/** @type {any} */ id, /** @type {number} */ code, /** @type {string} */ message) => ecrire(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }) + "\n");
  const lignes = o.lignes ?? (async function* () { const dec = new TextDecoder(); let reste = ""; for await (const m of Deno.stdin.readable) { reste += dec.decode(m, { stream: true }); const l = reste.split("\n"); reste = l.pop() ?? ""; for (const x of l) yield x; } if (reste.trim()) yield reste; })();
  for await (const brut of lignes) {
    if (!brut.trim()) continue;
    /** @type {any} */ let m; try { m = JSON.parse(brut); } catch { erreur(null, -32700, "Parse error"); continue; }
    if (typeof m !== "object" || m === null || m.jsonrpc !== "2.0" || typeof m.method !== "string") { erreur(m?.id, -32600, "Invalid Request"); continue; }
    const id = m.id, notification = id === undefined;
    try {
      switch (m.method) {
        case "initialize": { const v = m.params?.protocolVersion; repondre(id, { protocolVersion: PROTOCOLES.includes(v) ? v : PROTOCOLES[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "ecluse-usb", version: VERSION_MCP }, instructions: "Safe ejection of USB disks. Start with usb_list; use usb_why_busy to explain a refusal; usb_eject (if enabled) needs the fingerprint from usb_plan and the user's explicit request." }); break; }
        case "notifications/initialized": case "notifications/cancelled": break;
        case "ping": repondre(id, {}); break;
        case "tools/list": repondre(id, { tools: outils(ejection) }); break;
        case "tools/call": {
          const nom = m.params?.name; if (typeof nom !== "string") { erreur(id, -32602, "Invalid params: name"); break; }
          const r = await appelerOutil(nom, m.params?.arguments ?? {}, deps, { ejection, ioReel: reel });
          repondre(id, { content: [{ type: "text", text: r.texte }], structuredContent: r.structure, isError: r.erreur === true }); break;
        }
        default: if (!notification) erreur(id, -32601, `Method not found: ${m.method}`);
      }
    } catch (e) { if (!notification) erreur(id, -32603, `Internal error: ${e instanceof Error ? e.message : e}`); }
  }
  return EXIT.OK;
}
