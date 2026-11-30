#!/usr/bin/env bash
# Dev fixture — opened automatically by `pnpm tauri dev`.
# The unquoted $name below is deliberate: it should show a shellcheck finding.

set -euo pipefail

name=${1:-world}
name=${USER}

greet() {
  local who=$1
  echo "Hello, $who!"
}

for i in 1 2 3; do
  greet $name
done

if [[ -d "$HOME" ]]; then
  printf 'Home is %s\n' "$HOME"
fi
