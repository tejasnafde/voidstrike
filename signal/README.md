# Voidstrike signaling

A Cloudflare Worker that introduces the players of a room to each other. It
relays WebRTC offers, answers and ICE candidates; the match itself runs directly
between the players. One Durable Object per room code, asleep between messages.

- `npm install`, then `npm run dev`: the Worker on `ws://localhost:8787`, where
  the game looks by default.
- `npm test`: runs the real Worker locally and talks to it. No Cloudflare
  account needed.
- The game finds a deployed Worker through `VITE_SIGNAL_URL`, set when the game
  is built, for example `wss://signal.example.com`.

- `npm run deploy` puts it on Cloudflare. Only with the owner's word.

Limits: each peer may send a burst of 200 messages and then 10 a second, also
across reconnects. One network may open 10 rooms and miss 20 codes a minute.
Those two are counted in the memory of one Worker isolate: Cloudflare may run
several and restarts them at will, so they slow a single visitor down and do not
stop a distributed attack. Refused requests still count toward the 100,000 a day
of the free plan. The host can remove a player before the start; the network of
that player may then not join the same room again, unless it is also the host's.

A room takes 10 peers, closes after 6 hours, and is forgotten 2 minutes after
the last peer left. Once the host starts the match, only players who were
already in the room can come back.
