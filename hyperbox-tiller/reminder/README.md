# Tiller Reminder — the little warning helper (included in this app)

## What it does
- Once every 12 hours it checks the tiller's own slot list and,
  3 days before any slot expires, gets a warning out.
- It only ever reads the slot list. It holds no keys, has no
  wallet, and cannot move money.
- It has no settings page and never touches the engine.

## Out of the box
Nothing to do. Warnings land in the app's log. If you never
configure anything, that is the whole story.

## Phone pings (2 minutes, opt-in, free)
1. On your phone, install the free "ntfy" app (App Store /
   Play Store).
2. In ntfy, tap + and subscribe to a topic — make up a name
   only you know (like two random words plus a number). That
   name is the address; anyone who knows it can send to it.
3. Turn it on for the reminder — set TILLER_REMINDER_TOPIC to
   the exact topic name you picked:
   - If the store's app settings offer a custom env place, use it.
   - Otherwise open docker-compose.yml, find the line
     `NTFY_TOPIC=${TILLER_REMINDER_TOPIC:-}` in the
     tiller-reminder service, and change it to
     `NTFY_TOPIC=your-topic-name`.
4. Restart the app. Within 12 hours (or sooner) the first check
   runs; a matching expiry sends the ping with slot number and
   the expiry date.

## Tweaks
- Warn sooner or later: set TILLER_REMINDER_WARN_DAYS
  (default 3) the same way.

## Pop-ups on the machine instead of phone pings?
The bundled checker runs inside the app's container, so it
cannot draw desktop pop-ups. If you prefer pop-ups on the
machine's screen, run the same script on the host instead:
    python3 reminder/tiller_reminder.py
(it reads http://127.0.0.1:12700/list once per run, warns the
same way, and pops the desktop if the machine has one).

## Full settings list
| name                   | default   | meaning                        |
|------------------------|-----------|--------------------------------|
| TILLER_REMINDER_TOPIC  | (empty)   | ntfy topic; empty = log only   |
| TILLER_REMINDER_WARN_DAYS | 3      | warn this many days ahead      |
