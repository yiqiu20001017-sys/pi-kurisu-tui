#!/usr/bin/env python3
"""Install the "Kurisu Frosted" Terminal.app profile (macOS).

The frosted-glass look of pi-kurisu-tui is not a Pi feature: it comes from a
macOS Terminal window profile with a translucent background and background
blur. This script merges such a profile into your Terminal preferences,
without touching your other profiles, and (optionally) makes it the default
profile for new windows.

Usage (run it from Terminal, then fully quit and reopen Terminal):

    python3 macos/apply-frosted.py                # alpha 0.72, set as default
    python3 macos/apply-frosted.py --alpha 0.62   # more see-through
    python3 macos/apply-frosted.py --no-default   # only add the profile
    python3 macos/apply-frosted.py --unset-default  # point defaults back to Basic

The script backs up your Terminal preferences to
~/Library/Application Support/pi-kurisu-tui/ before changing anything.
"""

from __future__ import annotations

import argparse
import copy
import datetime as _dt
import os
import plistlib
import subprocess
import sys
import tempfile

DOMAIN = "com.apple.Terminal"
PROFILE = "Kurisu Frosted"
# #1E1826, the plum background the pack was tuned against (matches the
# christina theme's plum-black family, lightened so the blur shows through).
BASE_RGB = "0.1176470588 0.0941176471 0.1490196078"


def run(cmd: list[str]) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(cmd, capture_output=True, check=True)


def make_color(alpha: float) -> bytes:
    """Build the NSKeyedArchiver blob Terminal uses for a colour with alpha."""
    arc = {
        "$version": 100000,
        "$archiver": "NSKeyedArchiver",
        "$top": {"root": plistlib.UID(1)},
        "$objects": [
            "$null",
            {
                "$class": plistlib.UID(2),
                "NSColorSpace": 1,
                "NSRGB": f"{BASE_RGB} {alpha:.6g}".encode("ascii") + b"\x00",
            },
            {"$classes": ["NSColor", "NSObject"], "$classname": "NSColor"},
        ],
    }
    return plistlib.dumps(arc, fmt=plistlib.FMT_BINARY)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument(
        "--alpha",
        type=float,
        default=0.72,
        help="background opacity, 0.3 = very transparent, 1.0 = solid (default: 0.72)",
    )
    parser.add_argument(
        "--blur",
        type=float,
        default=1.0,
        help="background blur strength (default: 1.0)",
    )
    parser.add_argument(
        "--no-default",
        action="store_true",
        help="only add the profile; leave Terminal's default/startup profile alone",
    )
    parser.add_argument(
        "--unset-default",
        action="store_true",
        help="set Terminal's default/startup profile back to Basic and exit",
    )
    args = parser.parse_args()

    if sys.platform != "darwin":
        print("apply-frosted.py only works on macOS (Terminal.app).", file=sys.stderr)
        return 1
    if not 0.05 <= args.alpha <= 1.0:
        print("--alpha must be between 0.05 and 1.0", file=sys.stderr)
        return 1

    exported = run(["defaults", "export", DOMAIN, "-"]).stdout
    prefs = plistlib.loads(exported)
    windows = prefs.setdefault("Window Settings", {})

    backup_dir = os.path.expanduser("~/Library/Application Support/pi-kurisu-tui")
    os.makedirs(backup_dir, exist_ok=True)
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = os.path.join(backup_dir, f"terminal-backup-{stamp}.plist")
    with open(backup, "wb") as fh:
        fh.write(exported)

    if args.unset_default:
        prefs["Default Window Settings"] = "Basic"
        prefs["Startup Window Settings"] = "Basic"
    else:
        # Clone a profile that has the full ANSI palette, so the frosted
        # profile keeps coloured output. Clear Dark is the best donor on
        # stock macOS; otherwise fall back to the current default or Basic.
        source = None
        for candidate in (
            PROFILE,
            "Clear Dark",
            prefs.get("Default Window Settings"),
            "Basic",
        ):
            if isinstance(candidate, str) and candidate in windows:
                source = windows[candidate]
                break
        if source is None:
            source = windows[next(iter(windows))]

        profile = copy.deepcopy(source)
        profile["name"] = PROFILE
        profile["type"] = "Window Settings"
        profile["BackgroundBlur"] = args.blur
        profile["BackgroundBlurInactive"] = args.blur
        profile["BackgroundSettingsForInactiveWindows"] = True
        profile["BackgroundColor"] = make_color(args.alpha)
        windows[PROFILE] = profile

        if not args.no_default:
            prefs["Default Window Settings"] = PROFILE
            prefs["Startup Window Settings"] = PROFILE

    with tempfile.NamedTemporaryFile(suffix=".plist", delete=False) as tmp:
        tmp.write(plistlib.dumps(prefs, fmt=plistlib.FMT_BINARY))
        tmp_path = tmp.name
    try:
        run(["defaults", "import", DOMAIN, tmp_path])
    finally:
        os.unlink(tmp_path)

    current = plistlib.loads(run(["defaults", "export", DOMAIN, "-"]).stdout)
    ok = PROFILE in current.get("Window Settings", {})
    print(f"backup: {backup}")
    if args.unset_default:
        print("default profile -> Basic. Quit Terminal (Cmd+Q) and reopen.")
        return 0
    if not ok:
        print("could not verify the profile import; try the .terminal file instead.", file=sys.stderr)
        return 1
    print(f'profile "{PROFILE}" installed (alpha {args.alpha}, blur {args.blur}).')
    print("default/startup profile: " + str(current.get("Default Window Settings")))
    print("Now fully quit Terminal (Cmd+Q, every window) and reopen it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
