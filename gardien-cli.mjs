#!/usr/bin/env -S deno run
// ECLUSE-USB — le GARDIEN comme processus (service utilisateur systemd) : `ecluse-usb guard`, ou directement ce fichier. Journal sur la sortie standard (journald).
// Code 1 si le flux D-Bus se ferme : systemd le relance. Permissions Deno nominatives : voir `contrib/ecluse-usb.service` (jamais --allow-all).
import { TERMINAUX, choisirTerminal, commandeFenetre, estSignalDisque, fenetreOuverte, gardien, ligneJournal } from "./gardien.mjs";
import { detecterLangue, fixerLangue, t } from "./i18n.mjs";
import { dossier } from "./journal.mjs";
import { ioReel, lancerCommande, notifier } from "./systeme.mjs";

/** Le flux d'événements d'UDisks2 : `gdbus monitor` (lisible sans root). Se termine si gdbus meurt. */
async function* signaux() {
  const p = new Deno.Command("gdbus", { args: ["monitor", "--system", "--dest", "org.freedesktop.UDisks2", "--object-path", "/org/freedesktop/UDisks2"], stdout: "piped", stderr: "null", stdin: "null" }).spawn();
  const dec = new TextDecoder(); let reste = "";
  for await (const morceau of p.stdout) {
    reste += dec.decode(morceau, { stream: true });
    const lignes = reste.split("\n"); reste = lignes.pop() ?? "";
    for (const l of lignes) if (estSignalDisque(l)) yield l;
  }
}

/** Démarre le gardien (ne rend jamais : il sort en échec si le flux se ferme). */
export async function demarrerGardien() {
  fixerLangue(detecterLangue({ ECLUSE_USB_LANG: Deno.env.get("ECLUSE_USB_LANG"), LC_ALL: Deno.env.get("LC_ALL"), LC_MESSAGES: Deno.env.get("LC_MESSAGES"), LANG: Deno.env.get("LANG") }));
  const runtime = Deno.env.get("XDG_RUNTIME_DIR") ?? `/run/user/${Deno.uid()}`, etat = dossier({ XDG_STATE_HOME: Deno.env.get("XDG_STATE_HOME"), HOME: Deno.env.get("HOME") }) ?? undefined;
  const cli = new URL("./cli.mjs", import.meta.url).pathname, log = (/** @type {string} */ m) => console.log(`[ecluse-usb guard] ${m}`);
  const terminaux = [];
  for (const [nom] of TERMINAUX) { if ((await lancerCommande([nom, "--version"], 5)).code !== 127) terminaux.push(nom); }   // 127 = introuvable
  const terminal = choisirTerminal((n) => terminaux.includes(n)), exe = Deno.execPath();
  if (!terminal) log(ligneJournal("no_terminal", {}, t("guard.no_terminal")));

  const r = await gardien({
    io: ioReel(), signaux: signaux(), journal: log,
    ouvrir: async (arrivees) => {
      if (!terminal) { await notifier({ type: "arrivee", sens: "info", titre: t("note.arrival_title"), texte: t("guard.notify_text"), cloche: false, bulle: true }, () => {}); return; }
      const [cmd, ...args] = commandeFenetre({ terminal, deno: exe, cli, runtime, etat, selection: arrivees[0], compile: !/(^|\/)deno(\.exe)?$/.test(exe) });
      new Deno.Command(cmd, { args, stdin: "null", stdout: "null", stderr: "null" }).spawn().unref();
    },
    fenetreOuverte: async () => {
      try { return await fenetreOuverte(await Deno.readTextFile(`${runtime}/ecluse-usb.pid`), async (pid) => /(cli\.mjs|ecluse-usb)/.test(await Deno.readTextFile(`/proc/${pid}/cmdline`).catch(() => ""))); } catch { return false; }
    },
    notifier: (titre, texte, critique) => notifier({ type: "rangement", sens: critique ? "bad" : "warn", titre, texte, cloche: false, bulle: true }, () => {}),
    autoTest: async () => {
      const x = await lancerCommande(["pkcheck", "--action-id", "org.freedesktop.udisks2.power-off-drive", "--process", String(Deno.pid)], 15);
      return { ok: x.code === 0, detail: x.code === 0 ? t("guard.polkit_detail_ok") : t("guard.polkit_detail_ko", { code: x.code }) };
    },
  });
  log(`event=stopped | ${r.raison}`); Deno.exit(1);
}

if (import.meta.main) await demarrerGardien();
