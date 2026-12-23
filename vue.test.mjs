// Preuves de la vue et du modèle d'ECLUSE-USB. Pures : aucun terminal, aucun système.
import { fixerLangue } from "./i18n.mjs";
fixerLangue("fr");   // la suite d'origine vérifie les messages français ; i18n.test.mjs vérifie l'anglais et la parité des catalogues
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@^1";
import { chargerPeau, largeurVisible } from "./vendor/scene-terminal/mod.mjs";
import { inventaire } from "./coeur.mjs";
import { carte, etatEtape, evenement, fermerAlerte, majInventaire, modeleVide, purger, remplacer, touche } from "./modele.mjs";
import { LOGO, LOGO_LARGEUR, banniere, coupe, ecran, glyphe, libelle, phases, taille } from "./vue.mjs";

const peau = await chargerPeau("basalte");
const ctx = (cols = 100, couleur = "true", vivant = true) => ({ couleur, cols, peau, vivant });
const brut = (cols = 100) => ctx(cols, "none", false);
const ANSI = /\x1b\[[0-9;?]*[a-zA-Z]/;
const usb = (nom = "sdb", enfants = [], extra = {}) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size: 123000000000, mountpoints: [null], children: enfants, ...extra });
const part = (nom, mp, fstype = "ntfs") => ({ name: nom, type: "part", fstype, ro: false, size: 60000000000, mountpoints: mp ? [mp] : [null] });
const nvme = () => ({ name: "nvme0n1", type: "disk", tran: "nvme", rm: false, size: 1024209543168, mountpoints: [null], children: [part("nvme0n1p2", "/", "ext4")] });
const disque = (b) => inventaire([b])[0];
const verdict = (etat, extra = {}) => ({ t: "verdict", etat, raison: "raison de test", ...extra });
const texte = (L) => L.map((l) => l.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")).join("\n");

// ---------------------------------------------------------------- marque
Deno.test("logo : dessin original — cinq lignes de même largeur, faites de blocs et d'espaces seulement", () => {
  assertEquals(LOGO.length, 5); assert(LOGO.every((l) => /^[█ ]+$/.test(l))); assertEquals(Math.max(...LOGO.map((l) => [...l].length)), LOGO_LARGEUR); assert(LOGO.every((l) => [...l].length === LOGO_LARGEUR));
});
Deno.test("marque : le nom du produit est affiché", () => {
  const m = { ...modeleVide(), cartes: [carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")])))] };
  assert(texte(ecran(ctx(100), m, 3, 40)).includes("ECLUSE-USB"));
});

// ---------------------------------------------------------------- dégradation et largeur
Deno.test("dégradation : sans couleur, AUCUN code ANSI, aucune animation (deux images identiques)", () => {
  const m = { ...modeleVide(), cartes: [evenementiel()] };
  const a = ecran(brut(80), m, 0, 40), b = ecran(brut(80), m, 7, 40);
  assert(!a.some((l) => ANSI.test(l))); assertEquals(a, b);
});
Deno.test("largeur : aucune ligne plus large que le terminal (72, 80, 120), en couleur comme en brut", () => {
  const m = { ...modeleVide(), cartes: [evenementiel(), carte(disque(nvme()))], alertes: [{ id: "a", sens: "bad", titre: "RETRAIT BRUTAL : « sdc » a disparu alors qu'il était monté", lignes: ["Une ligne d'alerte très longue qui doit être repliée proprement sans jamais dépasser la largeur du terminal de l'utilisateur."] }] };
  for (const cols of [72, 80, 120]) for (const c of [ctx(cols), brut(cols)]) for (const l of ecran(c, m, 5, 60)) assert(largeurVisible(l) <= cols, `${cols} : ${l}`);
});
Deno.test("largeur : un toast démesuré est coupé au terminal (dernier filet de sécurité de l'écran)", () => {
  const m = { ...modeleVide(), toasts: [{ sens: "info", texte: "x".repeat(300), a: 0 }] };
  for (const c of [ctx(72), brut(80)]) for (const l of ecran(c, m, 0, 40)) assert(largeurVisible(l) <= c.cols, l.slice(0, 40));
});
Deno.test("hauteur : l'écran ne dépasse jamais les lignes du terminal (le logo cède la place)", () => {
  const m = { ...modeleVide(), cartes: [evenementiel()] };
  for (const rows of [24, 30, 50]) assert(ecran(ctx(100), m, 0, rows).length <= rows);
});
Deno.test("coupe : n'écrit jamais une séquence ANSI tronquée", () => {
  const s = "\x1b[38;2;1;2;3mabcdef\x1b[0m"; assertEquals(largeurVisible(coupe(s, 3)), 3); assert(!/\x1b\[[0-9;]*$/.test(coupe(s, 3)));
});

// ---------------------------------------------------------------- la phrase qui compte
function carteAvecVerdict(etat, extra = {}) {
  let c = carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")])));
  c = evenement(c, { t: "etape", etape: "eteindre", cible: "/dev/sdb", etat: "ok" });
  return evenement(c, verdict(etat, extra));
}
function evenementiel() { return evenement(carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")]))), { t: "etape", etape: "occupation", cible: "/media/user/CLE", etat: "en-cours" }); }

Deno.test("bannière : « VOUS POUVEZ DÉBRANCHER » SEULEMENT sur le verdict « debranchable »", () => {
  assert(texte(banniere(ctx(), carteAvecVerdict("debranchable"), 0)).includes("VOUS POUVEZ DÉBRANCHER"));
  for (const etat of ["demonte-non-eteint", "refuse", "echec"]) assert(!texte(banniere(ctx(), carteAvecVerdict(etat), 0)).includes("POUVEZ DÉBRANCHER"), etat);
  assert(!texte(banniere(ctx(), carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")]))), 0)).includes("POUVEZ DÉBRANCHER"), "repos");
  assert(!texte(banniere(ctx(), evenementiel(), 0)).includes("POUVEZ DÉBRANCHER"), "rangement");
});
Deno.test("bannière : « NE PAS DÉBRANCHER » pendant tout rangement, et après un échec", () => {
  assert(texte(banniere(ctx(), evenementiel(), 0)).includes("NE PAS DÉBRANCHER"));
  assert(texte(banniere(ctx(), carteAvecVerdict("echec"), 0)).includes("NE PAS DÉBRANCHER"));
});
Deno.test("bannière : « ATTENDEZ » quand le disque reste visible après l'extinction ; « démonté proprement » sinon", () => {
  assert(texte(banniere(ctx(), carteAvecVerdict("demonte-non-eteint", { alerte: true }), 0)).includes("ATTENDEZ"));
  assert(texte(banniere(ctx(), carteAvecVerdict("demonte-non-eteint"), 0)).includes("DÉMONTÉ PROPREMENT"));
});
Deno.test("glyphes : un état = un signe ; en brut le spinner devient « … »", () => {
  const g = (e, c = ctx()) => texte([glyphe(c, e, 0)]);
  assertEquals([g("ok"), g("refus"), g("echec"), g("attente")], ["✔", "⚠", "✘", "·"]); assertEquals(g("en-cours", brut()), "…"); assert(g("en-cours") !== "…");
});
Deno.test("carte : un disque refusé dit POURQUOI ; un disque système n'offre aucune étape", () => {
  const t = texte(ecran(ctx(120), { ...modeleVide(), cartes: [carte(disque({ ...usb("sdb", [part("sdb1", "/home")]) }))] }, 0, 50));
  assert(t.includes("REFUSÉ") && t.includes("/home") && !t.includes("Éteindre le disque"));
});
Deno.test("carte : drapeau probable affiché, partitions montées/non montées dites", () => {
  const c = { ...carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE"), part("sdb2", null, "ext4")]))), drapeau: true };
  const t = texte(ecran(ctx(120), { ...modeleVide(), cartes: [c] }, 0, 50));
  assert(t.includes("LECTURE SEULE") && t.includes("monté") && t.includes("non monté"));
});
Deno.test("carte : un disque à plusieurs partitions montées le dit ; partition sans système de fichiers « réservée » ; étape en cours nommée par sa PARTITION, jamais par « wwn-… »", () => {
  const b = usb("sda", [{ ...part("sda1", null, null), size: 1048576 }, part("sda2", "/media/user/DATA-A"), part("sda6", "/media/user/wwn-0x5000c500d3f053ff-part6")]);
  const repos = texte(ecran(ctx(120), { ...modeleVide(), cartes: [carte(disque(b))] }, 0, 60));
  assert(repos.includes("démonte 2 partitions") && repos.includes("réservée"));
  const c = evenement(carte(disque(b)), { t: "etape", etape: "synchroniser", cible: "/media/user/wwn-0x5000c500d3f053ff-part6", etat: "en-cours" }, 1);
  const t = texte(ecran(ctx(120), { ...modeleVide(), cartes: [c] }, 0, 60));
  assert(t.includes("Écrire ce qui attend (sync) — sda6") && !t.includes("sync) — wwn"));
  assert(!texte(ecran(ctx(120), { ...modeleVide(), cartes: [carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")])))] }, 0, 60)).includes("démonte"));
});
Deno.test("mise en page : un cadre arrondi par disque, de largeur EXACTE ; plan en ligne de phases avec compteurs ; capuchons de touches au pied", () => {
  const c = carte(disque(usb("sda", [part("sda2", "/media/user/A"), part("sda3", "/media/user/B")])));
  const L = ecran(brut(100), { ...modeleVide(), cartes: [c] }, 0, 50).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
  const cadre = L.filter((l) => /^  [╭│╰]/.test(l)); assert(cadre.length >= 6); assert(cadre.every((l) => [...l].length === 2 + 96), "largeur exacte du cadre");
  assert(L.some((l) => l.includes("Occupants") && l.includes("Écriture") && l.includes("Démontage") && l.includes("Extinction")));
  assert(L.some((l) => l.includes("↑↓") && l.includes("⏎") && l.includes("peau") && l.includes("quitter")));
  const p = phases(evenement(evenement(c, { t: "etape", etape: "demonter", cible: "/dev/sda2", etat: "ok" }, 1), { t: "etape", etape: "demonter", cible: "/dev/sda3", etat: "en-cours" }, 1));
  assertEquals(p.find((x) => x.etape === "demonter"), { etape: "demonter", nom: "Démontage", fait: 1, total: 2, etat: "en-cours" });
});
Deno.test("repli ASCII : sans UTF-8, cadres et glyphes en ASCII, jamais un caractère de cadre Unicode", () => {
  const c = evenement(carte(disque(usb("sdb", [part("sdb1", "/media/user/CLE")]))), { t: "etape", etape: "occupation", cible: "/media/user/CLE", etat: "ok" }, 1);
  const L = ecran({ ...brut(100), utf8: false }, { ...modeleVide(), cartes: [c] }, 0, 50).join("\n");
  assert(!/[╭╮╰╯│●○▶◼]/.test(L), "pas de cadre ni de glyphe Unicode de mise en page"); assert(L.includes("+-") && L.includes("|"));
});
Deno.test("peaux : « p » demande de changer de peau ; chaque skin rend un écran sans dépasser la largeur", async () => {
  const m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele; assertEquals(touche(m, "p"), { action: "peau" });
  const { PEAUX } = await import("./vendor/scene-terminal/mod.mjs");
  for (const n of PEAUX) { const pe = await chargerPeau(n); for (const l of ecran({ couleur: "true", cols: 100, peau: pe, vivant: true, peauNom: n }, m, 3, 50)) assert(largeurVisible(l) <= 100, `${n} : ${l}`); }
  const a = ecran({ couleur: "true", cols: 100, peau: await chargerPeau("basalte"), vivant: true, peauNom: "basalte" }, m, 3, 50).join(""), b = ecran({ couleur: "true", cols: 100, peau: await chargerPeau("riso"), vivant: true, peauNom: "riso" }, m, 3, 50).join("");
  assert(a !== b, "deux peaux donnent deux rendus");
});
Deno.test("en-tête : « 1 disque USB » au singulier, « 2 disques USB » au pluriel (jamais « disque(s) »)", () => {
  const un = { ...modeleVide(), cartes: [carte(disque(usb("sdb", [part("sdb1", null)])))] }, deux = { ...un, cartes: [...un.cartes, carte(disque(usb("sdc", [part("sdc1", null)])))] };
  assert(texte(ecran(brut(100), un, 0, 40)).includes("1 disque USB") && texte(ecran(brut(100), deux, 0, 40)).includes("2 disques USB")); assert(!texte(ecran(brut(100), deux, 0, 40)).includes("disque(s)"));
});
Deno.test("libellés et tailles lisibles", () => {
  assertEquals(taille(123000000000), "114,6 Go"); assertEquals(taille(5242880), "5 Mo");
  assertEquals(libelle({ etape: "demonter", cible: "/dev/sdb1" }), "Démonter — sdb1");
});

// ---------------------------------------------------------------- modèle
Deno.test("modèle : un disque USB qui arrive devient une carte + notification (cloche, bulle) ; le disque système jamais", () => {
  const { modele, notifications } = majInventaire(modeleVide(), [nvme(), usb("sdb", [part("sdb1", "/media/user/CLE")])]);
  assertEquals(modele.cartes.map((c) => c.disque.nom), ["sdb"]); assertEquals(notifications.length, 1); assert(notifications[0].cloche && notifications[0].bulle);
});
Deno.test("modèle : retrait BRUTAL (monté) → alerte rouge + notification ; retrait d'un disque démonté → aucune alerte", () => {
  const a = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  const b = majInventaire(a, []);
  assertEquals(b.modele.alertes.map((x) => x.id), ["brutal:sdb"]); assertEquals(b.notifications[0].sens, "bad"); assertEquals(b.modele.cartes, []);
  const c = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", null)])]).modele;
  assertEquals(majInventaire(c, []).modele.alertes, []);
});
Deno.test("modèle : le disque que NOUS rangeons disparaît (dernier inventaire encore « monté ») — jamais une alerte de retrait brutal", () => {
  const a = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  const rangement = remplacer(a, evenement(a.cartes[0], { t: "etape", etape: "eteindre", cible: "/dev/sdb", etat: "en-cours" }));
  const r = majInventaire(rangement, []);
  assertEquals(r.modele.alertes, []); assertEquals(r.notifications, []); assertEquals(r.modele.cartes.length, 1, "la carte reste affichée");
});
Deno.test("modèle : un disque rangé puis rebranché repart d'une carte neuve ; les cartes finies se purgent après 60 s si le disque est absent", () => {
  let m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  m = remplacer(m, evenement(m.cartes[0], verdict("debranchable"), 1000)); m = majInventaire(m, []).modele;
  assertEquals(purger(m, 30000).cartes.length, 1); assertEquals(purger(m, 62000).cartes.length, 0);
  const b = majInventaire(m, [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  assertEquals(b.cartes[0].phase, "repos"); assertEquals(b.cartes[0].verdict, null);
});
Deno.test("modèle : un toast expire après 8 s ; le mode (à blanc, démonstration) est affiché", () => {
  const m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", null)])], {}, 1000).modele;
  assertEquals(purger(m, 5000).toasts.length, 1); assertEquals(purger(m, 9500).toasts.length, 0);
  for (const [mode, mot] of [["blanc", "MODE À BLANC"], ["demo", "DÉMONSTRATION"]]) assert(texte(ecran(ctx(100), { ...modeleVide(mode) }, 0, 40)).includes(mot));
  assert(!texte(ecran(ctx(100), modeleVide(), 0, 40)).match(/À BLANC|DÉMONSTRATION/));
});
Deno.test("modèle : un disque dont un AUTRE processus a annoncé le démontage complet disparaît → aucune alerte brutale, notification « retiré proprement »", () => {
  const a = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  const r = majInventaire(a, [], {}, 5, new Set(["sdb"])); assertEquals(r.modele.alertes, []); assertEquals(r.notifications.map((n) => n.type), ["retire-propre"]);
  assertEquals(majInventaire(a, [], {}, 5, new Set()).modele.alertes.length, 1, "sans marqueur : toujours une alerte brutale");
});
Deno.test("modèle : une alerte se ferme (x) ; deux retraits brutaux = deux alertes", () => {
  let m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/A")]), usb("sdc", [part("sdc1", "/media/user/B")])]).modele;
  m = majInventaire(m, []).modele; assertEquals(m.alertes.length, 2); assertEquals(fermerAlerte(m, "brutal:sdb").alertes.length, 1);
});
Deno.test("modèle : drapeau probable détecté sur NTFS monté en lecture seule, notifié une seule fois", () => {
  const blocs = [usb("sdb", [part("sdb1", "/media/user/CLE")])];
  const a = majInventaire(modeleVide(), blocs, { sdb1: "ro,nosuid" });
  assert(a.modele.cartes[0].drapeau); assert(a.notifications.some((n) => n.titre.includes("drapeau")));
  assert(!majInventaire(a.modele, blocs, { sdb1: "ro,nosuid" }).notifications.some((n) => n.titre.includes("drapeau")));
});
Deno.test("modèle : une carte en rangement garde son plan et ses événements quand l'inventaire se rafraîchit", () => {
  let m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  m = remplacer(m, evenement(m.cartes[0], { t: "etape", etape: "occupation", cible: "/media/user/CLE", etat: "ok" }));
  const n = majInventaire(m, [usb("sdb", [part("sdb1", null)])]).modele;
  assertEquals(etatEtape(n.cartes[0], n.cartes[0].prevu[0]), "ok"); assertEquals(n.cartes[0].phase, "rangement");
});
Deno.test("touches : Entrée range le disque choisi ; refusée en rangement, pour un disque refusé, ou déjà rangé ; q refusé en rangement", () => {
  const m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/media/user/CLE")])]).modele;
  assertEquals(touche(m, "entree"), { action: "ranger", disque: "sdb" }); assertEquals(touche(m, "q"), { action: "quitter" });
  const r = remplacer(m, evenement(m.cartes[0], { t: "etape", etape: "occupation", cible: "x", etat: "en-cours" }));
  assertEquals(touche(r, "entree").action, "refus"); assertEquals(touche(r, "q").action, "refus");
  const ref = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", "/home")])]).modele; assertMatch(touche(ref, "entree").raison, /système|service/);
  assertEquals(touche(remplacer(m, evenement(m.cartes[0], verdict("debranchable"))), "entree").action, "refus");
  assertEquals(touche(modeleVide(), "entree"), null);
});
Deno.test("touches : ↑↓ circulent entre les cartes", () => {
  const m = majInventaire(modeleVide(), [usb("sdb", [part("sdb1", null)]), usb("sdc", [part("sdc1", null)])]).modele;
  assertEquals(touche(m, "bas"), { action: "deplacer", selection: 1 }); assertEquals(touche(m, "haut"), { action: "deplacer", selection: 1 });
});
