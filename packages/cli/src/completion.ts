import { UsageError } from "./args.js";

// Each script asks the CLI itself what can come next (`ca __complete ...`), so it knows operations added after it was installed.
const SCRIPTS: Record<string, string> = {
  bash: `# Click Ambassador CLI completion. Add to ~/.bashrc:  eval "$(ca completion bash)"
_clickambassador() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"
  COMPREPLY=($(compgen -W "$(clickambassador __complete "\${COMP_WORDS[@]:1:COMP_CWORD}" 2>/dev/null)" -- "$cur"))
}
complete -F _clickambassador clickambassador ca`,
  zsh: `#compdef clickambassador ca
# Click Ambassador CLI completion. Add to ~/.zshrc:  eval "$(ca completion zsh)"
_clickambassador() {
  local -a candidates
  candidates=(\${(f)"$(clickambassador __complete "\${(@)words[2,CURRENT]}" 2>/dev/null)"})
  compadd -a candidates
}
compdef _clickambassador clickambassador ca`,
  fish: `# Click Ambassador CLI completion. Save as ~/.config/fish/completions/clickambassador.fish
function __clickambassador_complete
  set -l words (commandline -opc) (commandline -ct)
  clickambassador __complete $words[2..-1] 2>/dev/null
end
complete -c clickambassador -f -a '(__clickambassador_complete)'
complete -c ca -f -a '(__clickambassador_complete)'`,
};

export function completionScript(shell: string | undefined): string {
  const script = shell && SCRIPTS[shell];
  if (!script) throw new UsageError("Usage: ca completion bash|zsh|fish");
  return script;
}
