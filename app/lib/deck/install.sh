#!/usr/bin/env bash
#
# Puts ROMSTHO on a Steam Deck, or any Linux PC with Steam and Flatpak.
# Nothing here needs sudo. To remove it all again:
#
#   curl -fsSL __SERVER__/deck/install.sh | bash -s -- --uninstall
#
set -euo pipefail

SERVER='__SERVER__'
CHROME=com.google.Chrome
LAUNCHER="$HOME/.local/bin/romstho"
SHORTCUT="$HOME/.local/share/applications/romstho.desktop"
ICON="$HOME/.local/share/icons/romstho.png"
# Apart from your own Chrome: its own sign-in, its own offline games
PROFILE="$HOME/.var/app/$CHROME/romstho"

say() { printf '\n%s\n' "$*"; }

install_chrome() {
  if flatpak info "$CHROME" >/dev/null 2>&1; then
    say "Chrome is already here."
  else
    say "Installing Chrome. This takes a minute."
    flatpak remote-add --user --if-not-exists flathub \
      https://dl.flathub.org/repo/flathub.flatpakrepo
    flatpak install --user --noninteractive flathub "$CHROME"
  fi
  # Chrome finds controllers through udev, which Flatpak hides from it
  flatpak override --user --filesystem=/run/udev:ro "$CHROME"
}

write_launcher() {
  mkdir -p "$(dirname "$LAUNCHER")" "$(dirname "$SHORTCUT")" "$(dirname "$ICON")"
  curl -fsSL "$SERVER/icons/icon-512x512.png" -o "$ICON"

  cat >"$LAUNCHER" <<LAUNCHER_END
#!/usr/bin/env bash
# /pair goes straight through once this device is signed in
exec flatpak run $CHROME \\
  --user-data-dir="$PROFILE" \\
  --kiosk \\
  --no-first-run \\
  --no-default-browser-check \\
  --password-store=basic \\
  --autoplay-policy=no-user-gesture-required \\
  "$SERVER/pair?device=Steam%20Deck&redirectTo=%2Fcouch"
LAUNCHER_END
  chmod +x "$LAUNCHER"

  cat >"$SHORTCUT" <<SHORTCUT_END
[Desktop Entry]
Type=Application
Name=ROMSTHO
Comment=Your household's game collection
Exec=$LAUNCHER
Icon=$ICON
Categories=Game;
Terminal=false
SHORTCUT_END
  chmod +x "$SHORTCUT"
}

add_to_steam() {
  if command -v steamos-add-to-steam >/dev/null 2>&1; then
    steamos-add-to-steam "$SHORTCUT"
    say "Added to Steam. Go back to Gaming Mode: it's under Library, Non-Steam."
  else
    say "Last step, by hand: in Steam choose Games, Add a Non-Steam Game, ROMSTHO."
  fi
}

uninstall() {
  rm -f "$LAUNCHER" "$SHORTCUT" "$ICON"
  say "Removed. Saves that were uploaded are still on the server."
  say "Offline games and this device's sign-in are still in $PROFILE"
  say "Delete that folder too if you're done with them."
}

main() {
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as yourself, without sudo." >&2
    exit 1
  fi
  if [ "${1:-}" = "--uninstall" ]; then
    uninstall
    return
  fi
  if ! command -v flatpak >/dev/null 2>&1; then
    echo "This needs Flatpak, which every Steam Deck has." >&2
    exit 1
  fi
  if ! curl -fsS -o /dev/null "$SERVER/manifest.json"; then
    echo "Can't reach $SERVER from here. Is Tailscale on?" >&2
    exit 1
  fi
  install_chrome
  write_launcher
  add_to_steam
}

# On the last line, so a download cut short does nothing at all
main "$@"
