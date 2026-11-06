#!/usr/bin/env bash
# Phase S-1: copy BitKorra's contracts (contracts/, Foundry) and programs
# (solana/, Anchor) into a separate folder, ready to become the public
# "bitkorra-contracts" repository.
#
#   bash scripts/export-contracts.sh                     -> ~/Desktop/bitkorra-contracts
#   bash scripts/export-contracts.sh /path/to/folder
#
# Only files git tracks are copied (git ls-files, read-only), so nothing
# ignored can come along: no .env files, keypairs, build output, installed
# libraries or broadcast logs. Then a scan refuses to finish if anything in
# the copy looks like a private key, a keypair or a recovery phrase.
# No app code is copied. The script never runs a git write: it doesn't init,
# add or commit. The owner does that (docs/DEPLOY.md, "The public contracts repo").
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${1:-$HOME/Desktop/bitkorra-contracts}"

if [ -e "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null | grep -v '^\.git$' || true)" ]; then
  echo "$DEST already has files in it. Empty it (keep .git if you like) or pick another folder." >&2
  exit 1
fi
mkdir -p "$DEST"

cd "$REPO"
count=0
while IFS= read -r file; do
  case "$file" in
    *.env|*.env.*|*-keypair.json|*.json.key) echo "Refusing to copy $file" >&2; exit 1 ;;
    # Local tool settings never go to the public repo, even if one was tracked by mistake.
    CLAUDE.md|*/CLAUDE.md|AGENTS.md|*/AGENTS.md|GEMINI.md|*/GEMINI.md|.cursorrules|*/.cursorrules|.windsurfrules|*/.windsurfrules) echo "Skipping local tool file $file"; continue ;;
    .claude/*|*/.claude/*|.cursor/*|*/.cursor/*|.windsurf/*|*/.windsurf/*|.continue/*|*/.continue/*|.codex/*|*/.codex/*|.aider*|*/.aider*) echo "Skipping local tool file $file"; continue ;;
    .github/copilot*|*/.github/copilot*|.github/instructions/*|*/.github/instructions/*) echo "Skipping local tool file $file"; continue ;;
  esac
  mkdir -p "$DEST/$(dirname "$file")"
  cp "$file" "$DEST/$file"
  count=$((count + 1))
done < <(git ls-files -- contracts solana)

# A last check on the copy itself: no local tool settings in the public repo.
tool_files="$(find "$DEST" -path "$DEST/.git" -prune -o \( -iname "CLAUDE.md" -o -iname "AGENTS.md" -o -iname "GEMINI.md" -o -name ".claude" -o -name ".cursor" -o -name ".cursorrules" -o -name ".windsurf*" -o -name ".continue" -o -name ".codex" -o -name ".aider*" -o -name "copilot*" \) -print)"
if [ -n "$tool_files" ]; then
  echo "Local tool settings ended up in the copy; nothing is ready to push:" >&2
  echo "$tool_files" >&2
  exit 1
fi

cp docs/public-contracts/README.md "$DEST/README.md"
cp docs/public-contracts/gitignore "$DEST/.gitignore"
cp docs/public-contracts/LICENSE "$DEST/LICENSE"
mkdir -p "$DEST/docs"
{
  echo "# Deployments, tests and live runs"
  echo
  echo "This is the full engineering log, copied from the BitKorra app's repository (where it is \`docs/contracts.md\`)."
  echo "Paths outside \`contracts/\` and \`solana/\` (\`lib/\`, \`server/\`, \`scripts/\`, \`.env.local\`) point into that app, which isn't in this repository."
  echo "Names like Beryl and Beryva are the project's earlier code names; the product is BitKorra."
  echo
  cat docs/contracts.md
} > "$DEST/docs/deployments.md"

# The scan. Hex strings of 64 characters are also transaction hashes, so the
# Markdown files (which list them) are only checked for keypair arrays and phrases.
problems=0
scan() {
  local pattern="$1" label="$2" include="$3"
  local hits rc=0
  hits="$(grep -rIlE --include="$include" --exclude-dir=.git -e "$pattern" "$DEST")" || rc=$?
  # 1 = no match. Anything else is an error, and an error fails the scan.
  if [ "$rc" -gt 1 ]; then
    echo "The scan for $label couldn't run." >&2
    problems=1
  elif [ -n "$hits" ]; then
    echo "Possible $label in:" >&2
    echo "$hits" | sed "s|$DEST/|  |" >&2
    problems=1
  fi
}
for ext in '*.sol' '*.rs' '*.toml' '*.sh' '*.json' '*.lock' '*.ts'; do
  scan '(PRIVATE_KEY|SECRET|MNEMONIC)[A-Z_]*[[:space:]]*=[[:space:]]*["'"'"']?[0-9a-zA-Z]{20,}' "assigned secret" "$ext"
  scan '0x[0-9a-fA-F]{64}([^0-9a-fA-F]|$)' "64-hex private key" "$ext"
done
scan '\[[[:space:]]*([0-9]{1,3}[[:space:]]*,[[:space:]]*){63}[0-9]{1,3}[[:space:]]*\]' "Solana keypair array" '*'
scan '-----BEGIN [A-Z ]*PRIVATE KEY-----' "PEM private key" '*'

if [ "$problems" -ne 0 ]; then
  echo >&2
  echo "Stopped: check the files above before publishing. Nothing was removed; fix the source and run again on an empty folder." >&2
  exit 1
fi

echo "Copied $count tracked files from contracts/ and solana/ to $DEST"
echo "Added README.md, LICENSE (MIT), .gitignore and docs/deployments.md. The secret scan found nothing."
echo "Next: docs/DEPLOY.md, \"The public contracts repo\"."
