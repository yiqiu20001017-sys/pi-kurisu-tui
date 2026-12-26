# Changelog

## [0.2.0] - 2026-12-26

- Removed the macOS frosted-glass Terminal.app profile and installer
  (`macos/`), along with the frosted-glass references in the README,
  package description, keywords and `files` list.
- Package is no longer macOS-specific: Kurisu header, christina theme and
  sidebar workbench only.

## [0.1.0] - 2026-12-26

Initial public release of pi-kurisu-tui.

- Added `extensions/kurisu-header.ts`: Makise Kurisu braille header
  (48x12, left-aligned, theme-token coloured, `◈ LAB MEMBER 004 ◈` caption).
- Added `themes/christina.json` and `themes/kurisu-cobalt.json`.
- Bundled a workbench fork of `@suemi994/pi-sidebar` 0.3.0 as the right
  sidebar (Sessions / Overview / Status / BTW, inline project expansion).
- Added `macos/apply-frosted.py` and `macos/Kurisu-Frosted.terminal` to
  install a frosted-glass Terminal.app profile (alpha 0.72, blur 1.0).
- Added `assets/preview.png` (full window) and `assets/header.png` (header
  close-up) as README examples, and set `pi.image` for the Pi package gallery.
- Forked the reference project `beautifulrem/pi-sakura-cyberdeck`.
