# HyperCycle Tiller

Two services:

- **tiller** - HyperCycle's published tiller engine (`hypercycle/hyperbox-tiller`,
  pinned to `0.2.38` and its digest). The engine serves its slot page on port 12700; My Own
  Data Center opens that port and puts its sign-in in front of it. Slots,
  payments and licensing are the engine's own defaults - this packaging adds
  nothing to them. The engine image was last published on 25 April 2025.
  HyperCycle does not state a software license for the image or its source.
- **tiller-reminder** - this packaging's small extra (MIT, source in
  `reminder/`): reads the engine's public slot list every 12 hours and warns
  3 days before a slot expires - a log note, or a free phone ping via ntfy
  if you set `TILLER_REMINDER_TOPIC`. It holds no keys and never sends money.

First start: until slots are added, the slot page simply shows an empty list.
