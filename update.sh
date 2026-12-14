#!/bin/sh
# Updates zmd to the latest version: pulls the repository, then refreshes the
# installed app (Linux: app-grid entry, icon, command; macOS: rebuilds zmd.app).
# Run install.sh once first; after that, update.sh is all you need.
set -e
ZMD="$(cd "$(dirname "$0")" && pwd)"
cd "$ZMD"

version() { sed -n 's/^VERSION = "\(.*\)"/\1/p' zmd.py; }

if [ ! -d .git ]; then
  echo "! $ZMD is not a git clone: download it again with  git clone https://github.com/Z323323/zmd.git" >&2
  exit 1
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "! $ZMD has local changes: commit or stash them, then run update.sh again." >&2
  exit 1
fi

old="$(version)"
git pull --ff-only --quiet
new="$(version)"

case "$(uname -s)" in
  Darwin) sh macos/build.sh --install >/dev/null ;;
  *) sh install.sh >/dev/null ;;
esac

if [ "$old" = "$new" ]; then
  echo "✓ zmd is up to date (version $new)"
else
  echo "✓ zmd updated: $old → $new"
  echo "  Close every zmd window and open zmd again to use the new version."
fi
