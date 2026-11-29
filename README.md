# 🟢 screen-buddy

A little desktop companion that lives on your screen and nudges you to take care of yourself while you work — drink water, fix your posture, rest your eyes, stretch — without ever getting in your way.

---

## Installation

Prebuilt installers and packages are available on the [GitHub Releases](https://github.com/THE-Nullb0rn/Screen-Buddy/releases) page.

### Windows
1. Download `Screen-Buddy-Setup-<version>.exe`.
2. Run the installer (per-user install, no administrator privileges required).
3. **SmartScreen notice**: As the installer is currently unsigned, Windows Defender SmartScreen may display a warning. Click **More info** → **Run anyway**.
4. The companion will start automatically after installation with desktop and start-menu shortcuts.

### Linux

- **AppImage**:
  ```bash
  chmod +x Screen-Buddy-<version>-x86_64.AppImage
  ./Screen-Buddy-<version>-x86_64.AppImage
  ```
  *Note*: Distributions without FUSE2 (like Fedora or recent Ubuntu) may require installing FUSE2 compatibility libraries (e.g. `sudo dnf install fuse-libs` or `sudo apt install libfuse2`), or launching with `--appimage-extract-and-run`.

- **RPM (Fedora / RHEL / openSUSE)**:
  ```bash
  sudo dnf install ./Screen-Buddy-<version>-x86_64.rpm
  ```

- **DEB (Ubuntu / Debian / Mint)**:
  ```bash
  sudo apt install ./Screen-Buddy-<version>-amd64.deb
  ```

---

## Platform Support

- **Windows**:
  - Full support: walking along window bounds, global hotkeys, typing detection (low-level hook), media detection (Windows Media Manager helper), fullscreen window suppression, autostart (via registry), and seamless in-app updates.
- **Linux on Hyprland**:
  - Full feature set: pinned transparent overlay, follower speech bubbles, z-order management (`hyprctl`), and workspace/fullscreen tracking via Hyprland's IPC socket2.
  - Compositor shortcuts via control files under `$XDG_RUNTIME_DIR` (`/run/user/<uid>/`):
    - `screen-buddy-toggle`: toggle Stay put state (keeps the cat in place and prevents autonomous walking)
    - `screen-buddy-chat`: open AI chat input
    - `screen-buddy-call`: summon the companion to cursor
  - External dependencies: requires `input` group membership to read `/dev/input/event*` devices for typing detection, and `playerctl` for MPRIS media playback monitoring.
  - *Tip for bare Hyprland setups*: If "Start with system" does not start the app on a bare Hyprland setup (where an XDG autostart daemon like `dex` or systemd user units are not running), add an `exec-once` line in your `hyprland.conf`:
    ```hyprlang
    exec-once = /path/to/Screen-Buddy
    ```
- **Linux on other Wayland compositors (GNOME, KDE) and X11**:
  - Features depending on Hyprland IPC (`hyprctl`, socket2 events) — such as compositor-level window pinning, z-order locking, and fullscreen detection — or the `/run/user/<uid>/` control files are limited or unavailable.
  - Non-Hyprland Linux desktop environments are currently **untested**.
- **Updates across platforms**:
  - Windows installer and Linux AppImage update in-app via electron-updater.
  - Linux `.rpm` and `.deb` packages check releases and provide a direct "View release" button to download updates.

---

## Why

Most "hydration reminder" apps are bloated or just an annoying popup. screen-buddy is meant to be:

- **Actually yours** — original mascot, not borrowed IP
- **Native to a tiling WM workflow** — respects Hyprland, doesn't fight your window rules
- **More than one nag** — water is just the first reminder type, not the whole app
- **Lightweight** — a companion, not a background hog

## Planned Features

- 💧 Hydration reminders (configurable work/rest cycles)
- 🪑 Posture check nudges
- 👀 Eye-rest reminders (20-20-20 style)
- 🧍 Stretch break prompts
- 💬 AI Chat — Talk to your companion using Gemini (Phase 2a)
- 🎭 Animated mascot with multiple entrance styles
- ⚙️ System tray / Waybar-friendly controls
- 🐧 Linux-native autostart (systemd user service / `.desktop` entry)
- 📊 Daily stats & streaks

*(Feature list will get locked in as we build — this is the working draft.)*

## Hyprland Setup

Because Screen-Buddy uses a transparent full-screen overlay, Hyprland will try to apply its default window decorations (like borders, shadows, and blur) to the transparent window, making it look like a large floating sheet of glass.

To make the overlay truly invisible (except for the cat and the cards) and prevent rendering glitches when switching workspaces, add these rules to your `hyprland.conf`:

```hyprlang
# Screen-Buddy Overlay Rules
windowrulev2 = float, title:^(screen-buddy-overlay)$
windowrulev2 = pin, title:^(screen-buddy-overlay)$
windowrulev2 = noblur, title:^(screen-buddy-overlay)$
windowrulev2 = noshadow, title:^(screen-buddy-overlay)$
windowrulev2 = noborder, title:^(screen-buddy-overlay)$
windowrulev2 = rounding 0, title:^(screen-buddy-overlay)$
windowrulev2 = noanim, title:^(screen-buddy-overlay)$
windowrulev2 = opacity 1.0 override 1.0 override, title:^(screen-buddy-overlay)$

# Screen-Buddy Bubbles Rules
windowrulev2 = float, title:^(screen-buddy-bubbles)$
windowrulev2 = pin, title:^(screen-buddy-bubbles)$
windowrulev2 = noblur, title:^(screen-buddy-bubbles)$
windowrulev2 = noshadow, title:^(screen-buddy-bubbles)$
windowrulev2 = noborder, title:^(screen-buddy-bubbles)$
windowrulev2 = rounding 0, title:^(screen-buddy-bubbles)$
windowrulev2 = noanim, title:^(screen-buddy-bubbles)$
windowrulev2 = opacity 1.0 override 1.0 override, title:^(screen-buddy-bubbles)$
windowrulev2 = noinitialfocus, title:^(screen-buddy-bubbles)$
```

> **Note on Focus**: We intentionally do *not* use the `nofocus` window rule here. While a true "click-through" overlay usually shouldn't steal focus, Screen-Buddy requires focus to allow you to drag the cat or click buttons on the reminder cards. The tradeoff is that when you click the cat, your active window will temporarily lose focus. When you're just working and not interacting with the cat, clicks pass right through to your desktop.

### Global Stay put hotkey on Hyprland

Screen-Buddy attempts to register `Ctrl+Alt+P` through Electron's Wayland portal
integration. Some Electron/portal/Hyprland combinations decline the request or
report a registration that does not receive keypresses. The app therefore always
provides a compositor-native fallback: it watches the per-user runtime file
`$XDG_RUNTIME_DIR/screen-buddy-toggle`.

Add this bind to `hyprland.conf` for a reliable global hotkey regardless of
Electron portal support:

```hyprlang
# Ctrl+Alt+P toggles Screen-Buddy's Stay put state.
bind = CTRL ALT, P, exec, sh -c 'date +%s%N > "$XDG_RUNTIME_DIR/screen-buddy-toggle"'
```

Reload Hyprland after saving (`hyprctl reload`). Start Screen-Buddy before using
the bind. The main-process log prints both the Electron registration result and
`Hyprland hotkey control file changed`, which makes it clear which route handled
the hotkey.

### AI Chat hotkey on Hyprland

Screen-Buddy includes a built-in chat powered by Gemini. By default, it requires you to provide an API key.
Add this bind to `hyprland.conf` to open the chat input (you can choose any keybind you like):

```hyprlang
# Ctrl+Super+C opens the AI chat input
bind = CTRL SUPER, C, exec, touch "$XDG_RUNTIME_DIR/screen-buddy-chat"
```

To use it, you must add your API key to `~/.config/screen-buddy/settings.json`:
```json
{
  "geminiApiKey": "AIzaSy..."
}
```
Or set the `GEMINI_API_KEY` environment variable.

*Note: The input box auto-closes after 8 seconds of no typing, and the reply bubble auto-dismisses after 12 seconds.*

### Opening settings

You can open the settings window in several ways:

- **System tray**: Click the tray icon and select **⚙️ Settings**.
- **Hyprland hotkey**: Bind a shortcut to touch the control file in `hyprland.conf`:
  ```hyprlang
  # Super+Shift+S opens settings (example keybind)
  bind = SUPER SHIFT, S, exec, touch "$XDG_RUNTIME_DIR/screen-buddy-settings"
  ```
- **CLI command**: Run `electron . --settings` from the project folder when the app is already running (the running instance opens the settings window).

### Fullscreen behavior

On Hyprland, Screen-Buddy listens to the compositor's `.socket2.sock` events and
rechecks `hyprctl activewindow -j` when a fullscreen/focus event occurs. The cat
hides and pauses while the active non-Screen-Buddy window is fullscreen, then
returns when fullscreen ends. If Stay put was active, the cat remains in place after
fullscreen is left; the two reasons are intentionally independent.

## Desktop Notification Daemon

screen-buddy can act as your system's notification daemon, displaying desktop notifications from other apps directly above the companion mascot — no separate daemon (Dunst, Mako, Sway NC, etc.) required.

When enabled, screen-buddy claims the `org.freedesktop.Notifications` D-Bus name on startup and implements the [freedesktop.org Notifications spec 1.2](https://specifications.freedesktop.org/notification-spec/latest/).

### Notification mode

Configured via `notificationMode` in `~/.config/screen-buddy/settings.json`:
- `"system"` (default): screen-buddy does not claim the desktop notification name, leaving notifications to your desktop environment or external notification daemon.
- `"cat"`: screen-buddy becomes the desktop's notification daemon on Linux; requires that no other notification daemon is running.

Windows and macOS always behave as `"system"`. Existing installs without `notificationMode` configured are migrated to `"cat"` automatically to preserve previous behavior.

### Settings (`~/.config/screen-buddy/settings.json`)

| Setting | Default | Description |
|---|---|---|
| `notificationMode` | `"system"` | Notification mode: `"system"` (default, screen-buddy does not claim the notification name) or `"cat"` (screen-buddy becomes desktop notification daemon on Linux). |
| `notificationsEnabled` | `true` | Set to `false` to disable the notification daemon entirely. screen-buddy will not claim the D-Bus name. |
| `notificationAppBlocklist` | `[]` | List of app names (case-insensitive) whose notifications should be silently dropped. e.g. `["discord", "slack"]` |

### ⚠️ Prerequisites

**You must disable any existing notification daemon before enabling this feature**, otherwise screen-buddy will fail to claim the name and will retry silently every 15 seconds.

Known daemons to disable:

- **Dunst:** `systemctl --user stop dunst && systemctl --user disable dunst`  
- **Mako:** `systemctl --user stop mako && systemctl --user mask mako`  
- **Sway NC / swaync:** `systemctl --user stop swaync && systemctl --user mask swaync`  
- **Quickshell:** Remove or stub the `org.freedesktop.Notifications` server from your Quickshell config.

### Notes

- Notifications are **not shown** while screen-buddy is not running or is paused.
- At most **one notification is visible at a time**; up to 5 are queued.
- Notifications are held while a reminder card or AI chat reply is visible, and shown once the mascot returns to idle.
- Notification text is rendered as **plain text only** — no HTML, images, or icons from notification data are loaded.

---


---

## Releasing

Screen Buddy uses `electron-updater` and GitHub Actions (`.github/workflows/release.yml`) to build and publish updates.

### Cut a new release

1. Bump `"version"` in `package.json` and `package-lock.json` (for example `npm version 0.1.1 --no-git-tag-version`).
2. Commit the changes on `main`.
3. Create and push the matching `v*` tag:
   ```bash
   git tag v0.1.1
   git push origin main --tags
   ```

### What CI does

- Verifies that the tag version (without `v`) matches `package.json` `version`.
- Runs `node scripts/lint-baseline.js` and `npm run build`.
- Creates a non-draft GitHub Release with auto-generated release notes.
- Packages and attaches:
  - **Windows:** NSIS installer (`*.exe`), blockmap (`*.blockmap`), and `latest.yml`.
  - **Linux:** `*.AppImage`, `latest-linux.yml`, `*.rpm`, and `*.deb`.
- Manual `workflow_dispatch` runs build and upload artifacts without publishing (`--publish never`).

### How updates reach users

- **Windows (installed NSIS app) & Linux (AppImage):** Checks on startup (after 30s) and every 6 hours when `autoCheckUpdates` is enabled, shows an available notice, downloads only when clicked, verifies against the `.yml` / `.blockmap` metadata, and applies on **"Restart to update"** or quit.
- **Linux `.deb` / `.rpm` & dev builds:** Check release metadata only and open the GitHub Release page via **"View release"** rather than self-updating in place.
- **Unsigned Windows builds:** Because no code-signing certificate / `publisherName` is configured, Windows SmartScreen may prompt on fresh downloads; `electron-updater` still downloads and installs unsigned updates verified by SHA-512 in `latest.yml`.

---

Concept loosely inspired by early hydration-reminder desktop apps — screen-buddy itself is an original build from scratch: own code, own mascot, own architecture.

---

Built by [nullborn](https://github.com/THE-Nullb0rn) — born from nothing, building everything.
