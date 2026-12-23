#!/usr/bin/env bash
# test.sh — preuves d'ECLUSE-USB (cœur, modèle, vue, boucle, contact système) : la suite Deno doit être VERTE, puis chaque MUTANT (une garde retirée ou une règle inversée) doit la rendre ROUGE.
# Usage : bash test.sh      Sortie : 0 vert (tous les mutants tués) · 1 échec
set -u
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; T="$(mktemp -d)"; trap 'find "$T" -delete 2>/dev/null' EXIT
FAIL=0
ok() { printf '  [✓] %s\n' "$1"; }
ko() { FAIL=1; printf '  [✗] %s\n' "$1"; }
command -v deno >/dev/null 2>&1 || { echo "deno absent : épreuve impossible"; exit 1; }
PERMS=(--allow-read --allow-run=deno,sleep,outil-inexistant --allow-env)
if (cd "$ICI" && deno test "${PERMS[@]}" >"$T/base.txt" 2>&1); then ok "suite verte sur le code réel ($(grep -oE '[0-9]+ passed' "$T/base.txt" | head -1))"; else ko "la suite est ROUGE sur le code réel"; tail -20 "$T/base.txt"; exit 1; fi
mutant() {   # mutant NOM MOTIF REMPLACEMENT [FICHIER] — le motif est un texte exact (python), il doit exister UNE fois dans le fichier (coeur.mjs par défaut)
  local nom="$1" motif="$2" rempl="$3" f="${4:-coeur.mjs}" D="$T/m"
  rm -rf "$D"; mkdir -p "$D"
  cp -r "$ICI"/*.mjs "$ICI/deno.json" "$ICI/vendor" "$D/"   # le produit est autonome : un dossier à plat suffit
  if ! python3 - "$D/$f" "$motif" "$rempl" <<'PY'
import sys
p, motif, rempl = sys.argv[1:4]
s = open(p, encoding="utf-8").read()
if s.count(motif) != 1: sys.exit(1)
open(p, "w", encoding="utf-8").write(s.replace(motif, rempl))
PY
  then ko "mutant « $nom » : ancre absente ou ambiguë (périmée)"; return; fi
  if (cd "$D" && deno test "${PERMS[@]}" >"$T/m.txt" 2>&1); then ko "mutant « $nom » SURVIT"; else ok "mutant « $nom » tué"; fi
}
echo "── mutants ──"
mutant "disque non USB accepté"                'if (!d.usb) r.push' 'if (false) r.push'
mutant "montage protégé ignoré"                'if (estProtege(m)) r.push' 'if (false) r.push'
mutant "préfixe sans frontière (/homework)"    'mp.startsWith(p + "/")' 'mp.startsWith(p)'
mutant "nom de périphérique non contrôlé"      'if (!NOM_SUR.test(d.nom)) r.push' 'if (false) r.push'
mutant "plan d'un disque refusé non vide"      'if (refus(d).length > 0) return [];' ''
mutant "refus ignoré par la séquence"          'if (r.length > 0) { yield' 'if (false) { yield'
mutant "synchronisation sautée"                'for (const mp of n.montages) e.push({ etape: "synchroniser", cible: mp });' ''
mutant "occupation non vérifiée"               'if (o.length > 0) {' 'if (false) {'
mutant "échec d'étape ignoré"                  '} else if (res.code !== 0) {' '} else if (false) {'
mutant "identité du disque non revérifiée"     'empreinte(dN) !== identite ||' ''
mutant "partition remontée non revérifiée"     'if (montes(dN).length > 0) {' 'if (false) {'
mutant "extinction refusée non distinguée"     'if (e.etape === "eteindre" && tousDemontes) {' 'if (false) {'
mutant "disparition non constatée"             'if (!(await lire())) {' 'if (true) {'
mutant "volume chiffré non verrouillé"         'if (n.type === "crypt") {' 'if (false) {'
mutant "démontage forcé"                       '["udisksctl", "unmount", "-b", e.cible]' '["udisksctl", "unmount", "-f", "-b", e.cible]'
mutant "délai de démontage supprimé"           'demonter: 60' 'demonter: 0'
mutant "retrait propre pris pour brutal"       'retraits.filter((d) => montes(d).length > 0)' 'retraits'
mutant "disque non USB signalé au retrait"     '!b.has(d.nom) && d.usb)' '!b.has(d.nom))'
mutant "drapeau sans garde de lecture seule"   '!disqueEnLectureSeule &&' ''
mutant "empreinte sensible au montage"         '${n.fstype ?? "-"}:${n.taille}' '${n.fstype ?? "-"}:${n.taille}:${n.montages.length}'
mutant "« débrancher » affiché pour tout verdict"  'if (v.etat === "debranchable") return sceau' 'if (true) return sceau' vue.mjs
mutant "« ne pas débrancher » absent du rangement" 'if (c.phase === "rangement") {' 'if (false) {' vue.mjs
mutant "« attendez » jamais dit"                  'v.alerte ? t("ban.wait")' 'false ? t("ban.wait")' vue.mjs
mutant "ligne plus large que le terminal"         '(largeurVisible(l) > ctx.cols ? coupe(l, ctx.cols) : l)' '(l)' vue.mjs
mutant "refus de disque non affiché"              'if (c.refus.length > 0) L.push(' 'if (false) L.push(' vue.mjs
mutant "animation en texte brut"                  'vif(ctx) ? ROUE[image % ROUE.length] : "…"' 'ROUE[image % ROUE.length]' vue.mjs
mutant "retrait brutal pris pour un rangement"    '!m.cartes.some((c) => c.disque.nom === d.nom && c.phase !== "repos")' 'true' modele.mjs
mutant "disque système mis en carte"              'usb = tous.filter((d) => d.usb)' 'usb = tous' modele.mjs
mutant "carte engagée perdue avec le disque"      'c.phase !== "repos" || usb.some' 'false || usb.some' modele.mjs
mutant "disque rebranché garde l'ancien verdict"  'i < 0 || reapparu' 'i < 0' modele.mjs
mutant "drapeau notifié sans cesse"               'if (sale && !c.drapeau)' 'if (sale)' modele.mjs
mutant "toast éternel"                            't.a + DUREE_TOAST_MS >= maintenant' 'true' modele.mjs
mutant "second rangement accepté"                 'if (m.cartes.some((x) => x.phase === "rangement")) return { action: "refus", raison: t("key.busy_run")' 'if (false) return { action: "refus", raison: t("key.busy_run")' modele.mjs
mutant "disque refusé rangeable par Entrée"       'if (c.refus.length > 0) return { action: "refus", raison: c.refus[0].message };' '' modele.mjs
mutant "disque déjà rangé re-rangeable"           'if (c.phase === "fini") return { action: "refus"' 'if (false) return { action: "refus"' modele.mjs
mutant "quitter pendant un rangement"             'm.cartes.some((x) => x.phase === "rangement") ? { action: "refus", raison: t("key.quit_busy")' 'false ? { action: "refus", raison: t("key.quit_busy")' modele.mjs
mutant "fermeture auto sans disque vu"            'avuDisque && m.cartes.length === 0' 'm.cartes.length === 0' tui.mjs
mutant "à blanc : tout exécuté pour de vrai"      'if (argv[0] === "lsof") return reel.executer(argv, delai);' 'return reel.executer(argv, delai);' systeme.mjs
mutant "délai non rendu en code 124"              'if (garde.aborted) return' 'if (false) return' systeme.mjs
mutant "bulle rouge qui expire"                   'n.sens === "bad" ? "0" : "8000"' '"8000"' systeme.mjs
mutant "gardien : ouvre pour les disques déjà présents" 'let vus = inventaire(await o.io.inventaire()),' 'let vus = [],' gardien.mjs
mutant "gardien : deux fenêtres"                  'if (await o.fenetreOuverte()) {' 'if (false) {' gardien.mjs
mutant "gardien : pas de repos entre ouvertures"  'if (now() - dernierOuvert < repos) {' 'if (false) {' gardien.mjs
mutant "gardien : rafale de signaux non regroupée" 'if (sale && now() - dernierSignal >= silence) {' 'if (sale) {' gardien.mjs
mutant "gardien : droits refusés tus"             'if (!essai.ok) await o.notifier(' 'if (false) await o.notifier(' gardien.mjs
mutant "gardien : disque non USB ouvre la fenêtre" '!a.has(d.nom) && d.usb)' '!a.has(d.nom))' coeur.mjs
mutant "gardien : fenêtre sans mode auto"         '"--auto", ...(o.selection' '...(o.selection' gardien.mjs
mutant "gardien : pid 1 pris pour une interface"  'pid > 1 &&' 'pid > -1 &&' gardien.mjs
mutant "gardien : signaux de tâches pris pour des disques" '(block_devices|drives)' '(block_devices|drives|jobs)' gardien.mjs
mutant "journal : étiquette de volume écrite"      'return aPlat(c.disque.enfants).find((n) => n.montages.includes(e.cible))?.nom ?? "?";' 'return e.cible;' journal.mjs
mutant "journal : durée mesurée depuis zéro"       'c.debutA === undefined ? undefined : Math.max(0, o.maintenant - c.debutA)' 'o.maintenant' journal.mjs
mutant "journal : ligne tronquée fait tout échouer" '} catch { /* ligne tronquée */ }' '} catch (e) { throw e; }' journal.mjs
mutant "journal : zéro entrée rend tout"           '(n <= 0 ? [] : entrees.slice(-n))' 'entrees.slice(-n)' journal.mjs
mutant "journal : rangement non journalisé"        'if (fini) await jrn(entreeRangement' 'if (false) await jrn(entreeRangement' tui.mjs
mutant "journal : un échec d'écriture casse l'interface" 'try { await o.journaliser?.(e); } catch { /* journal indisponible : sans gravité pour le rangement */ }' 'await o.journaliser?.(e);' tui.mjs
mutant "sélection : le disque arrivé n'est pas choisi" 'if (i >= 0) m = { ...m, selection: i };' '' tui.mjs
mutant "sélection : nom douteux transmis"          'o.selection && /^[A-Za-z0-9_-]{2,32}$/.test(o.selection)' 'o.selection' gardien.mjs
mutant "gardien : ouvre sans dire quel disque"     'o.ouvrir(arrivees.map((d) => d.nom))' 'o.ouvrir([])' gardien.mjs
mutant "why : lsof en échec pris pour « libre »"     'if (res.code > 1) { verifie = false;' 'if (false) { verifie = false;' commandes.mjs
mutant "eject : confirmation ignorée"                 'if (o.confirmer && !(await o.confirmer(x)))' 'if (false)' commandes.mjs
mutant "eject : confirmation sans le disque"          'o.confirmer(x)' 'o.confirmer()' commandes.mjs
mutant "eject : empreinte périmée acceptée"           'if (o.empreinte !== undefined && o.empreinte !==' 'if (false && o.empreinte !==' commandes.mjs
mutant "watch : retrait brutal pris pour propre"      'delta.brutaux.includes(x) && !excuses.has(x.nom) ? "retrait-brutal" : "retire-propre"' '"retire-propre"' commandes.mjs
mutant "doctor : udisksctl non essentiel"             '["udisksctl", true]' '["udisksctl", false]' commandes.mjs
mutant "args : option inconnue acceptée"              'else throw new UsageError(t("cli.err.unknown_flag", { flag: a }));' 'else flags[nom] = true;' commandes.mjs
mutant "install : la simulation écrit"                'if (!o.oui) {' 'if (false) {' installer.mjs
mutant "install : réécriture à chaque fois"           'if (etat !== "up_to_date") { await o.fichiers.ecrire' 'if (true) { await o.fichiers.ecrire' installer.mjs
mutant "install : permissions sans nom"               '"--allow-run=gdbus,lsblk,pkcheck,notify-send,gnome-terminal,konsole,xterm"' '"--allow-" + "all"' installer.mjs
mutant "schéma : identifiant interne qui fuit"        '"en-cours": "running"' '"en-cours": "en-cours"' schema.mjs
mutant "schéma : refus a code de succès"              'etat === "refuse" ? EXIT.REFUSED' 'etat === "refuse" ? EXIT.OK' schema.mjs
mutant "langue : toujours le français"                'return loc.startsWith("fr") ? "fr" : "en";' 'return "fr";' i18n.mjs
mutant "cli : eject sans confirmation ni terminal"    'if (!blanc && !oui && !tty) {' 'if (false) {' cli.mjs
mutant "mcp : l'outil d'écriture toujours annoncé"    'if (ejection) liste.push(' 'if (true) liste.push(' mcp.mjs
mutant "mcp : écriture permise sans autorisation"     'if (nom === "usb_eject" && !o.ejection)' 'if (false)' mcp.mjs
mutant "mcp : confirmation non exigée"                'if (a.confirm !== true)' 'if (false)' mcp.mjs
mutant "mcp : empreinte non transmise"                'empreinte: args.fingerprint,' 'empreinte: undefined,' mcp.mjs
mutant "mcp : le vrai rangement par défaut"           'const blanc = args.dry_run !== false' 'const blanc = args.dry_run === true' mcp.mjs
mutant "mcp : écriture annoncée comme inoffensive"    'annotations: { readOnlyHint: false, destructiveHint: true' 'annotations: { readOnlyHint: false, destructiveHint: false' mcp.mjs
mutant "mcp : JSON invalide mal signalé"              'erreur(null, -32700, "Parse error")' 'erreur(null, -32600, "Parse error")' mcp.mjs
mutant "mcp : nom de disque non contrôlé"             '!(typeof a.disk === "string" && /^[A-Za-z0-9_-]{2,32}$/.test(a.disk))' '!(typeof a.disk === "string")' mcp.mjs
mutant "watch : marqueurs ignorés (faux retrait brutal)"   'delta.brutaux.includes(x) && !excuses.has(x.nom) ? "retrait-brutal"' 'delta.brutaux.includes(x) ? "retrait-brutal"' commandes.mjs
mutant "watch : pas de délai de grâce"                      'if (delta.brutaux.some((x) => !excuses.has(x.nom)) && d.propres) {' 'if (false) {' commandes.mjs
mutant "modèle : marqueurs ignorés"                         '!propres.has(d.nom) && !m.cartes.some' '!m.cartes.some' modele.mjs
mutant "interface : marqueur jamais posé"                   'await o.marquer?.(nom);' 'void nom;' tui.mjs
mutant "marqueur éternel"                                   'if (now - t <= DUREE_MARQUEUR_MS && now - t >= -5000) s.add(nom);' 'if (true) s.add(nom);' marqueurs.mjs
mutant "marqueurs jamais purgés"                            'else if (now - t > PURGE_MARQUEUR_MS)' 'else if (false)' marqueurs.mjs
mutant "marqueur à nom douteux accepté"                     '|| !/^[A-Za-z0-9_-]{2,32}$/.test(nom)) return false;' ') return false;' marqueurs.mjs
echo
if [ "$FAIL" = 0 ]; then echo "ECLUSE-USB : VERT"; exit 0; else echo "ECLUSE-USB : ROUGE"; exit 1; fi
