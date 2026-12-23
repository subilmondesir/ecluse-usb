// ECLUSE-USB — complétions du shell (bash, zsh, fish), GÉNÉRÉES depuis la liste des commandes et des options : une commande ajoutée apparaît partout. PUR.
import { COMMANDES } from "./commandes.mjs";

const OPTIONS = ["--json", "--lang", "--skin", "--dry-run", "--yes", "--select", "--auto", "--demo", "--interval", "--no-color", "--help", "--version"];
const SKINS = ["atelier", "basalte", "riso", "neo-brutal", "cinema"];
export const SHELLS = Object.freeze(["bash", "zsh", "fish"]);

/** @param {string} shell @returns {string|null} Le script de complétion, ou null si le shell est inconnu. */
export function completions(shell) {
  const cmds = COMMANDES.filter((c) => c !== "guard").join(" "), opts = OPTIONS.join(" ");
  if (shell === "bash") return `# bash completion for ecluse-usb — source it or place it in /etc/bash_completion.d/
_ecluse_usb() {
  local cur prev; cur="\${COMP_WORDS[COMP_CWORD]}"; prev="\${COMP_WORDS[COMP_CWORD-1]}"
  case "$prev" in
    --lang) COMPREPLY=( $(compgen -W "en fr" -- "$cur") ); return ;;
    --skin) COMPREPLY=( $(compgen -W "${SKINS.join(" ")}" -- "$cur") ); return ;;
    completions) COMPREPLY=( $(compgen -W "${SHELLS.join(" ")}" -- "$cur") ); return ;;
    plan|why|eject|--select) COMPREPLY=( $(compgen -W "$(lsblk -dn -o NAME,TRAN 2>/dev/null | awk '$2=="usb"{print $1}')" -- "$cur") ); return ;;
  esac
  if [[ "$cur" == -* ]]; then COMPREPLY=( $(compgen -W "${opts}" -- "$cur") ); else COMPREPLY=( $(compgen -W "${cmds}" -- "$cur") ); fi
}
complete -F _ecluse_usb ecluse-usb
`;
  if (shell === "zsh") return `#compdef ecluse-usb
_ecluse_usb() {
  local -a cmds; cmds=(${COMMANDES.filter((c) => c !== "guard").map((c) => `'${c}'`).join(" ")})
  case "$words[CURRENT-1]" in
    --lang) compadd en fr; return ;;
    --skin) compadd ${SKINS.join(" ")}; return ;;
    completions) compadd ${SHELLS.join(" ")}; return ;;
    plan|why|eject|--select) compadd \${(f)"$(lsblk -dn -o NAME,TRAN 2>/dev/null | awk '$2=="usb"{print $1}')"}; return ;;
  esac
  if [[ "$words[CURRENT]" == -* ]]; then compadd -- ${opts}; else compadd -a cmds; fi
}
_ecluse_usb "$@"
`;
  if (shell === "fish") return `# fish completion for ecluse-usb
complete -c ecluse-usb -f
${COMMANDES.filter((c) => c !== "guard").map((c) => `complete -c ecluse-usb -n '__fish_use_subcommand' -a ${c}`).join("\n")}
${OPTIONS.map((o) => `complete -c ecluse-usb -l ${o.slice(2)}`).join("\n")}
complete -c ecluse-usb -l lang -a 'en fr'
complete -c ecluse-usb -l skin -a '${SKINS.join(" ")}'
complete -c ecluse-usb -n '__fish_seen_subcommand_from completions' -a '${SHELLS.join(" ")}'
complete -c ecluse-usb -n '__fish_seen_subcommand_from plan why eject' -a '(lsblk -dn -o NAME,TRAN 2>/dev/null | awk \\'$2=="usb"{print $1}\\')'
`;
  return null;
}
