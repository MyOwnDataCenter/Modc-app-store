#!/usr/bin/env python3
# Tiller Reminder v0.1 (DRAFT - not yet tested against a live tiller)
#
# What it does (plain words): reads the tiller's public slot list and
# warns the owner before a slot expires, so they can set a phone
# reminder or just renew. READ-ONLY: it calls /list, nothing else.
# It holds no keys and cannot move money.
#
# Setup (on the box running the tiller):
#   python3 tiller_reminder.py                     # one check, desktop pop-up only
#   NTFY_TOPIC=my-secret-name python3 tiller_reminder.py
#                                                  # also pings the phone
# Phone push (optional, free): install the ntfy app, pick any topic name
# (make it hard to guess), set NTFY_TOPIC to that name. The topic name
# is the address - anyone who knows it can send you pings.
# Run it automatically (recommended for testing):
#   every 12h -> see SPEC.md for the cron/systemd timer line.
#
# Settings:
#   TILLER_URL  where the slot list lives (default http://127.0.0.1:12700/list)
#   WARN_DAYS   how many days ahead to warn (default 3)
#   NTFY_TOPIC  optional phone-push topic (leave empty = box only)

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime

TILLER_URL = os.environ.get("TILLER_URL", "http://127.0.0.1:12700/list").rstrip("/")
if not TILLER_URL.endswith("/list"):
    TILLER_URL += "/list"
NTFY_TOPIC = os.environ.get("NTFY_TOPIC", "").strip()
try:
    WARN_DAYS = float(os.environ.get("WARN_DAYS", "3"))
except ValueError:
    WARN_DAYS = 3.0
STATE_DIR = os.path.expanduser("~/.cache/tiller-reminder")
STATE_FILE = os.environ.get("TILLER_STATE_FILE", os.path.join(STATE_DIR, "state.json"))
TITLE = "Tiller slot expiring"


def post_ntfy(message):
    """One ping to the phone via the free ntfy service. Best effort."""
    if not NTFY_TOPIC:
        return
    try:
        req = urllib.request.Request(
            "https://ntfy.sh/" + NTFY_TOPIC,
            data=message.encode("utf-8"),
            headers={"Title": TITLE},
        )
        urllib.request.urlopen(req, timeout=15)
    except Exception as exc:  # push failing must never stop the check
        print("  (phone ping failed: %s)" % exc)


def say(slot_line, message):
    """Print + desktop pop-up + phone ping (once per slot per 24h)."""
    print(slot_line)
    try:
        subprocess.run(
            ["notify-send", "-a", "Tiller Reminder", TITLE, message],
            timeout=10,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        print("  desktop pop-up sent")
    except OSError:
        pass  # headless box (no desktop) is fine
    post_ntfy(message)


def load_state():
    try:
        with open(STATE_FILE) as fh:
            return json.load(fh)
    except Exception:
        return {}


def save_state(state):
    try:
        folder = os.path.dirname(STATE_FILE) or STATE_DIR
        os.makedirs(folder, exist_ok=True)
        with open(STATE_FILE, "w") as fh:
            json.dump(state, fh)
    except Exception:
        pass


def main():
    now = time.time()
    req = urllib.request.Request(TILLER_URL)  # /list is public - no auth
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print("Tiller Reminder could not read the slot list: %s" % exc)
        sys.exit(2)

    tillers = data.get("tillers") or []
    if not tillers:
        print("No active till slots. Nothing to remind about.")
        return

    state = load_state()
    warned = skipped = 0
    for slot in tillers:
        run_until = slot.get("run_until")
        if run_until is None:
            skipped += 1
            continue
        try:
            run_until = float(run_until)
        except (TypeError, ValueError):
            skipped += 1
            continue
        number = slot.get("number", "?")
        license = slot.get("license", "?")
        days_left = (run_until - now) / 86400.0
        expiry = datetime.fromtimestamp(run_until).astimezone().strftime("%a %b %d %H:%M %Z")
        slot_line = "Slot %s (license %s) expires %s (%.1f days left)" % (
            number, license, expiry, days_left)

        if days_left <= 0:
            message = ("Slot %s (license %s) EXPIRED on %s. "
                       "Renew with a topup in the tiller app." % (number, license, expiry))
        elif days_left <= WARN_DAYS:
            message = ("Slot %s (license %s) expires %s (%.1f days left). "
                       "Topup in the tiller app to keep it running."
                       % (number, license, expiry, days_left))
        else:
            continue

        key = "%s:%s" % (number, "expired" if days_left <= 0 else "warn")
        last = state.get(key, 0)
        if now - last < 86400:
            print(slot_line + "  [already reminded - staying quiet]")
            continue
        say(slot_line, message)
        state[key] = now
        save_state(state)
        warned += 1

    if skipped:
        print("%d slot(s) had no expiry field - skipped." % skipped)
    print("Check done: %d slot(s), %d reminder(s) sent." % (len(tillers), warned))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Tiller Reminder could not finish: %s" % exc)
        sys.exit(1)
