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

A room takes 10 peers, closes after 6 hours, and is forgotten 2 minutes after
the last peer left. Once the host starts the match, only players who were
already in the room can come back.
