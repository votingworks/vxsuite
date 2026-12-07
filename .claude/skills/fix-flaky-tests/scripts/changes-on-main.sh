#!/usr/bin/env bash
#
# For each failing test, lists what reached origin/main after the failing
# commit, to show whether the flake may already be fixed.
#
# Run from inside the vxsuite repo. Reads one failure per line on stdin:
#
#   <ci job name> <failing revision or YYYY-MM-DD> <test file>...
#
# for example:
#
#   test-apps-scan-backend 98124e977e src/app_export.test.ts src/app_polls.test.ts
#
# The job name gives the package (test-apps-scan-backend is apps/scan/backend)
# and the test files are relative to it, as CircleCI reports them in
# `classname`. Runs `git fetch origin main`, which updates only the
# remote-tracking ref.

set -euo pipefail

REPO="$(git rev-parse --show-toplevel)"
MAIN_REF="origin/main"

package_dir() {
  local name="${1#test-}"
  local root="${name%%-*}"
  local remaining="${name#*-}"
  local prefix=""
  if [ -d "$REPO/$root/$remaining" ]; then
    echo "$root/$remaining"
    return 0
  fi
  while [[ "$remaining" == *-* ]]; do
    prefix="${prefix:+$prefix-}${remaining%%-*}"
    remaining="${remaining#*-}"
    if [ -d "$REPO/$root/$prefix/$remaining" ]; then
      echo "$root/$prefix/$remaining"
      return 0
    fi
  done
}

print_list() {
  while IFS= read -r line; do
    echo "    $line"
  done <<< "$1"
}

if ! GIT_TERMINAL_PROMPT=0 timeout 30 git -C "$REPO" fetch --quiet origin main 2> /dev/null; then
  echo "(could not fetch; comparing against the local $MAIN_REF from $(git -C "$REPO" log -1 --format=%ad --date=short "$MAIN_REF"))"
  echo
fi

while read -r job_name since files_line; do
  [ -n "$job_name" ] || continue
  read -r -a classnames <<< "$files_line"
  echo "## $job_name @ $since: ${classnames[*]}"

  dir="$(package_dir "$job_name")"
  if [ -z "$dir" ]; then
    echo "  No package directory found for this job name."
    echo
    continue
  fi
  files=()
  for classname in "${classnames[@]}"; do
    files+=("$dir/$classname")
  done

  if [[ "$since" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
    range=("--since=$since" "$MAIN_REF")
    label="since $since"
  else
    if ! git -C "$REPO" cat-file -e "$since^{commit}" 2> /dev/null; then
      GIT_TERMINAL_PROMPT=0 timeout 30 git -C "$REPO" fetch --quiet origin "$since" 2> /dev/null || true
    fi
    if ! git -C "$REPO" cat-file -e "$since^{commit}" 2> /dev/null; then
      echo "  Commit $since is not available locally. Pass the failure date instead."
      echo
      continue
    fi
    base="$(git -C "$REPO" merge-base "$since" "$MAIN_REF")"
    range=("$base..$MAIN_REF")
    label="since the failing commit's base on main ($(git -C "$REPO" log -1 --format=%ad --date=short "$base"))"
  fi

  fixes="$(git -C "$REPO" log --format='%h %ad %s' --date=short -i -E \
    --grep='flak|time(d )?out|race|fake timer|keep-alive' "${range[@]}" \
    -- "$dir" | head -10)"
  changes="$(git -C "$REPO" log --format='%h %ad %s' --date=short \
    "${range[@]}" -- "${files[@]}" "$dir/test" \
    | grep -vxF -f <(echo "$fixes") | head -6 || true)"

  if [ -z "$fixes" ] && [ -z "$changes" ]; then
    echo "  Nothing on main $label touches these test files or $dir/test."
  fi
  if [ -n "$fixes" ]; then
    echo "  Possibly already fixed: flake-related commits in $dir on main $label:"
    print_list "$fixes"
  fi
  if [ -n "$changes" ]; then
    echo "  Other changes on main $label to these test files or $dir/test:"
    print_list "$changes"
  fi
  echo
done
