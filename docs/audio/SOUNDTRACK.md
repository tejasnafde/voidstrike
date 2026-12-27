# Soundtrack

All music is synthesized in code when the game starts. There are no audio files.

- **Key:** D minor, with the raised sixth of the Dorian mode (B natural) as its colour.
- **Tempo:** 104 bpm everywhere. The menu feels like 52, because nothing in it
  moves faster than a half note.
- **Form:** 32 bars, about 74 seconds. A chord lasts two bars. Eight chords make
  the "call" section and eight the "answer" (`CALL` and `ANSWER` in `score.ts`).
- **Theme:** a call that falls (E D A) and an answer that rises to hang on B (A C B).

Menu, cruise and combat are one piece of music on one clock. They share chords,
theme and bar count, and only the players change. That is why a change of state
cannot jump in tempo or key.

## Who plays when

| Layer | Instrument | Menu | Cruise | Low | Medium | High |
|---|---|---|---|---|---|---|
| Wide detuned pads | `pad` | yes | quieter | yes | yes | yes |
| Deep sub drone | `drone` | yes | quieter | yes | yes | yes |
| Shimmer | `air` | yes | quieter | yes | yes | no |
| Theme, hollow synth | `lead` | yes | call only on the first pass | same | no, brass has it | no |
| Distant beacon | `ping` | yes | yes | yes | no | no |
| Sixteenth arpeggio | `arp` | no | dark | opening | plus an octave | bright |
| Gritty bass pulse | `pulse` | no | no | offbeats | sixteenths | sixteenths |
| Booms, kick, toms | `boom` `kick` `tom` | no | no | heartbeat | driving | no gaps |
| Noise hits and ticks | `crack` `tick` `impact` | no | no | phrase starts | backbeat | dense |
| Brass-like swells | `brass` | no | no | one breath every four bars | swells and theme | plus the octave and stabs |

## How intensity picks the layers

`intensity.ts` gives a number from 0 to 1. Quiet flight in a match is about 0.1.
A combat note carries `from: LOW`, `MEDIUM` or `HIGH` (0.20, 0.42, 0.68 in
`score.ts`). It is silent below that value and reaches full level 0.12 above it.
The player asks for the current intensity as each sixteenth comes due, so layers
fade and nothing switches. Three filters follow it too: `pad`, `arp` and `pulse`
get brighter as the fight heats up, and brass notes open further.

Going up a level also plays a reverse swell that ends in a hit on the next half
bar, at most once every eight seconds. Going down is silent: layers thin out.

## How to change it

| To change | Edit |
|---|---|
| Level, reverb, echo, brightness of one layer | its line in `DESK`, `player.ts` |
| How long pads and brass take to rise and fall | `attack` and `release` in `DESK` |
| When a combat level starts | `LOW`, `MEDIUM`, `HIGH` in `score.ts` |
| Tempo | `TEMPO` in `score.ts` |
| Chords and theme | `CALL` and `ANSWER` in `score.ts` |
| Rhythm of the drums, arpeggio or brass | `drums`, `machine`, `horns` in `score.ts` |
| The sound of an instrument | its recipe in `instruments.ts` |
| Music against effects overall | the `1.9` in `setVolumes`, `mixer.ts` |

## How to judge it

Run `npx vite` and open `/dev/audio.html`: one button per state, an intensity
slider, a music volume slider, and a switch that plays effects on top.

To print the levels of every state without a browser (about a minute):
`AUDIO_LEVELS=1 npm test -- tests/audio/player.test.ts`

@@LEVELS@@
