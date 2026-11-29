#!/bin/bash
# Usage: startRalph.sh [iterations] [project_dir] [model]
#   iterations   default 20
#   project_dir  default "." (the directory you run this from)
#   model        default "opus" (passed to claude --model)
#
# Examples:
#   ./startRalph.sh              # 20 iterations, current dir, opus
#   ./startRalph.sh 5 . sonnet   # 5 iterations, current dir, sonnet

ITERATIONS="${1:-20}"
PROJECT_DIR="${2:-.}"
MODEL="${3:-opus}"

RESOLVED_DIR="$(cd "$PROJECT_DIR" && pwd)" || { echo "Error: '$PROJECT_DIR' is not a directory" >&2; exit 1; }
echo "Ralph: ${ITERATIONS} iterations * model ${MODEL}"
echo "Ralph: project dir = ${RESOLVED_DIR}"

exec /home/user1/Dropbox/projects/NewApps/Mini/ClaudeInBrowser/ralph/afk-bwrap.sh "$ITERATIONS" "$RESOLVED_DIR" "$MODEL"
