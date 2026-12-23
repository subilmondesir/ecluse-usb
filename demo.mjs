// ECLUSE-USB — IO de DÉMONSTRATION : deux disques fictifs, des pauses pour voir l'animation, un retrait brutal à la demande. Sert au mode `--demo` et aux tests de la boucle.
// Aucun contact avec le système.

/** @typedef {import("./coeur.mjs").IO} IO */

const part = (/** @type {string} */ nom, /** @type {string|null} */ mp, fstype = "ntfs", taille = 60000000000) => ({ name: nom, type: "part", fstype, ro: false, size: taille, mountpoints: [mp] });
const usb = (/** @type {string} */ nom, /** @type {any[]} */ enfants, size = 123000000000) => ({ name: nom, type: "disk", tran: "usb", rm: true, ro: false, size, mountpoints: [null], children: enfants });

/**
 * @param {{pause?:number}} [o] `pause` : millisecondes entre deux étapes (0 pour les tests).
 * @returns {IO & {blocs:any[], journal:string[], retraitBrutal:(nom:string)=>void}}
 */
export function ioDemo(o = {}) {
  const pause = o.pause ?? 700, journal = /** @type {string[]} */ ([]);
  const blocs = [usb("sdb", [part("sdb1", "/media/demo/CLE-OTG")]), usb("sdc", [part("sdc1", "/media/demo/DISQUE-1To", "ext4", 900000000000)], 1000000000000)];
  const dormir = (/** @type {number} */ ms) => new Promise((ok) => setTimeout(ok, ms));
  return {
    blocs, journal,
    retraitBrutal(nom) { const i = blocs.findIndex((b) => b.name === nom); if (i >= 0) blocs.splice(i, 1); },
    async inventaire() { return structuredClone(blocs); },
    async executer(argv) {
      journal.push(argv.join(" ")); await dormir(pause);
      const cible = String(argv.at(-1) ?? "");
      if (argv[0] === "udisksctl" && argv[1] === "unmount") for (const b of blocs) for (const p of b.children) if (`/dev/${p.name}` === cible) p.mountpoints = [null];
      if (argv[0] === "udisksctl" && argv[1] === "power-off") { const i = blocs.findIndex((b) => `/dev/${b.name}` === cible); if (i >= 0) blocs.splice(i, 1); }
      return { code: argv[0] === "lsof" ? 1 : 0, sortie: "" };
    },
    attendre: (ms) => dormir(Math.min(ms, pause)),
  };
}
