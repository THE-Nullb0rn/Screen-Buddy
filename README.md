# Screen Buddy

Screen Buddy is a desktop cat companion built with Electron that sits on your desktop and shows self-care reminders while you work.

## Downloads

Prebuilt installers and packages are on the [GitHub Releases](https://github.com/THE-Nullb0rn/Screen-Buddy/releases) page:

- **Windows**: NSIS installer (`Screen-Buddy-Setup-<version>.exe`, per-user install; unsigned, so SmartScreen may prompt).
- **Linux AppImage (recommended)**: `Screen-Buddy-x64.AppImage` — supports in-app self-updates (`chmod +x` to run; FUSE2 may be needed on some distros).
- **Linux `.deb` / `.rpm`**: `Screen-Buddy-<version>-amd64.deb` / `Screen-Buddy-<version>-x86_64.rpm` — updates are checked in-app and downloaded manually from Releases.

## Features and Defaults

- **Reminders (on by default)**: Drink water every 45 min, Rest your eyes every 20 min, Movement break every 60 min, plus custom reminders.
- **Hunger and thirst (off by default)**: Optional need cards and alerts (`Hunger`, `Thirst`, and shared ignored-need alerts in Settings -> Behavior).
- **Activity reactions (off by default)**: System-wide typing detection, mouse reaction, eye cursor tracking, application focus reaction, and media playback reaction.
- **Gemini AI chat (chat enabled by default; API key required)**: Enter your own Gemini API key in Settings -> Chat & AI or set `GEMINI_API_KEY`.
- **Stay put**: Keeps the cat in place and disables autonomous roaming while still allowing click/drag interactions.
- **Fullscreen and screen lock hiding**: Hides the cat and pauses timers while a non-Screen-Buddy window is fullscreen or when the OS screen is locked.

## Linux / Hyprland Notes

- **Dependencies**: Install `playerctl` for media playback monitoring, and add your user to the `input` group (`sudo usermod -aG input $USER`, then log out and back in) for `/dev/input` typing detection.
- **Autostart on bare Hyprland**: If your session lacks an XDG autostart runner, add `exec-once = /path/to/Screen-Buddy` to `hyprland.conf`.
- **Overlay window rules**: Screen Buddy opens `screen-buddy-overlay` and `screen-buddy-bubbles`; add `float`, `pin`, `noblur`, `noshadow`, `noborder`, `rounding 0`, `noanim`, and `opacity 1.0 override` rules (plus `noinitialfocus` on `screen-buddy-bubbles`) in `hyprland.conf`.
- **Hyprland control files**: Global shortcuts watch `$XDG_RUNTIME_DIR/screen-buddy-call` (Call cat), `$XDG_RUNTIME_DIR/screen-buddy-toggle` (Stay put), and `$XDG_RUNTIME_DIR/screen-buddy-chat` (AI chat). Example call-cat bind:
  ```hyprlang
  bind = CTRL ALT, C, exec, touch "$XDG_RUNTIME_DIR/screen-buddy-call"
  ```
- **Other Linux desktops**: Non-Hyprland Wayland compositors and X11 lack Hyprland IPC pinning, focus-class events, and fullscreen/z-order integration.

## Default Shortcuts

| Action | Windows | Linux / Hyprland |
|---|---|---|
| Call cat | `Ctrl+Alt+Shift+C` | `Ctrl+Alt+C` (or `$XDG_RUNTIME_DIR/screen-buddy-call`) |
| Stay put | `Ctrl+Alt+P` | `Ctrl+Alt+P` via `$XDG_RUNTIME_DIR/screen-buddy-toggle` |
| Open AI chat | `Ctrl+Alt+C` | `Ctrl+Super+C` via `$XDG_RUNTIME_DIR/screen-buddy-chat` |

## Quitting

- Tray icon menu -> **Quit**, Settings -> **General -> Quit Screen Buddy**, or run `screen-buddy --quit` (for an AppImage, `"<path-to-AppImage>" --quit`).

## Update Behavior

- When automatic checks are enabled, Screen Buddy checks 30 s after startup and then every 6 hours.
- Automatic checks that fail due to network errors retry after 1 min, 3 min, 10 min, and 30 min before returning to the 6-hour schedule, poll connectivity every 15 s while offline to re-check on reconnect, and re-check on wake/unlock or opening Settings if the last network error is older than 60 s.
- Downloads start only when clicked, and updates install on restart or quit (Windows NSIS and Linux AppImage); `.deb`, `.rpm`, and dev builds link to GitHub Releases.

## Building from Source

```bash
npm install
npm run dev           # Vite dev server
npm run electron:dev  # Run Electron in dev mode
npm run build         # Build renderer and main bundles
npm run dist          # Package for the current platform via electron-builder
npm run dist:linux    # Package Linux targets (AppImage, rpm, deb)
npm run dist:win      # Package Windows NSIS installer
```

## Credits & License

- Pixel cat sprite artwork is based on [pixelpaws](https://github.com/jordansbc/pixelpaws) by `jordansbc` (MIT).
- Licensed under the [MIT License](LICENSE).

## Feedback

- Questions and ideas: [GitHub Discussions](https://github.com/THE-Nullb0rn/Screen-Buddy/discussions)
- Bug reports and feature requests: [GitHub Issues](https://github.com/THE-Nullb0rn/Screen-Buddy/issues)
