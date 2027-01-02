import { FALLBACK, HULL, STRONG, TEXT } from './font';

// Art direction: the deck is dark, and light means something. A lit white lamp is chosen or
// ready. A solid block in the side's colour (gold for Helios, red for Umbra) is where you are.
// Everything is cut at one angle, 14 degrees: on the title it is the slash in the name.
//
// 1rem is a 72nd of the height or a 128th of the width of the window, whichever is less, so
// screens scale whole. SLANT is tan(14 deg): how far an edge moves sideways per unit of height.
//
// The menus lie over a live 3D picture, so nothing here blurs what is behind it, and only
// transform and opacity ever move.

export const SLANT = 0.249;
/** How long a screen takes to leave and the next to arrive, ms: the longest animation and its delay. */
export const MOVE_MS = 300;

export const CSS = /* css */ `
html { font-size: max(6px, min(calc(100vh / 72), calc(100vw / 128))); }
#vs {
  --k: ${SLANT}; --go: cubic-bezier(.16, .84, .24, 1);
  --text: "${TEXT}", ${FALLBACK};
  --strong: "${STRONG}", ${FALLBACK};
  --hull: "${HULL}", ${FALLBACK};
  --void: #060507; --panel: #0b090a; --ink: #f6eee8; --dim: #b9aaa2; --line: #2b2122; --lamp: #fff1dd; --late: #ffb27d; --you: #f6eee8; --youink: #17100f;
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
  font: 1.8rem/1.3 var(--text); color: var(--ink); user-select: none; -webkit-user-select: none;
}
#vs, #vs [data-team="0"] { --sig: #f5b52e; --sigink: #140d0a; --bright: #f5b52e; --glow: #ff9a1e; }
#vs[data-livery="1"], #vs [data-team="1"] { --sig: #cc1f2b; --sigink: #fff; --bright: #ff5a52; --glow: #ff2f1a; }
#vs *, #vs *::before, #vs *::after { box-sizing: border-box; }
#vs button { all: unset; box-sizing: border-box; cursor: pointer; }
#vs h1, #vs h2, #vs ol, #vs p { margin: 0; padding: 0; font: inherit; list-style: none; }
#vs b { font-weight: normal; font-family: var(--strong); }
#vs em { font-style: normal; }
#vs [hidden] { display: none !important; }

#vs {
  /* ---- screens */
  .screen { position: absolute; inset: 0; visibility: hidden; contain: layout style; }
  .screen.show, &.moving .screen.leaving { visibility: visible; }
  .screen.show :is(.live, button, .row, .card, .grid) { pointer-events: auto; }
  /* Keeps lamps and light walls of the picture behind a screen from fighting its words. */
  .shade { position: absolute; inset: 0; background: linear-gradient(#060507c8, #06050700 28rem), linear-gradient(#06050700 52rem, #060507a0); }
  &[data-screen="lobby"] .shade { background: var(--void); }
  &:is([data-screen="pause"], [data-screen="end"], [data-screen="lost"]) .shade { background: #060507d0; }
  &.closed .shade { display: none; }

  h1 { position: absolute; font-family: var(--hull); text-transform: uppercase; white-space: nowrap; }
  h1.small { left: 4.8rem; top: 1.9rem; font-size: 3.4rem; line-height: 3.4rem; }
  h1.verdict { left: 4.4rem; top: 5.2rem; font-size: 9.4rem; line-height: 8rem; color: #fff; text-shadow: 0 .3rem 2rem #000; }

  /* ---- the slab on the left: everything you can choose is in it, and its edge cuts the bars */
  .edge, .slab { position: absolute; left: 0; top: var(--top, 0rem); width: calc(var(--reach) * 1rem); height: calc(100% - var(--top, 0rem)); clip-path: polygon(0 0, 100% 0, calc(100% - (100vh - var(--top, 0rem)) * var(--k)) 100%, 0 100%); }
  .slab { background: var(--panel); }
  .edge { width: calc(var(--reach) * 1rem + 1.1rem); background: linear-gradient(var(--bright), var(--sig)); }
  .edge::before { content: ""; position: absolute; inset: 0 .5rem 0 0; background: var(--void); clip-path: inherit; }
  .slab > * { z-index: 1; }

  .list, .rows, .go { position: absolute; left: 0; right: 0; }
  .act { display: block; position: relative; width: 100%; height: 5.6rem; padding-left: 4.8rem; font: 3.4rem/5.8rem var(--hull); text-transform: uppercase; white-space: nowrap; color: var(--ink); }
  .act span { display: block; transition: transform .12s var(--go); }
  .act.sel, .row.sel { color: var(--sigink); background: var(--sig); }
  .act.sel span { transform: translateX(1rem); }
  .act.off { color: #8f817a; }
  .act.big { height: 7.2rem; font-size: 4.6rem; line-height: 7.4rem; }
  .act.big:not(.sel, .off) { color: var(--bright); }
  .act.small { height: 4.4rem; font-size: 2.4rem; line-height: 4.6rem; }
  .act.news { height: 3.8rem; font: 1.6rem/3.8rem var(--strong); text-transform: none; }
  .act.news span::before { content: ""; display: inline-block; width: 1.8rem; height: .6rem; margin-right: 1rem; vertical-align: .2rem; background: var(--lamp); box-shadow: 0 0 .5rem #ffb587, 0 0 1.4rem var(--glow); }

  .row { position: relative; display: flex; align-items: center; height: var(--rowh, 4.4rem); padding-left: 4.8rem; white-space: nowrap; cursor: pointer; }
  .row .lab { flex: 0 0 var(--lab, 9rem); color: var(--dim); }
  .row.sel .lab { color: var(--sigink); font-family: var(--strong); }
  .row b { font-size: 1.9rem; }
  .row.fixed { cursor: default; }
  .row.fixed b { padding-left: 2rem; }
  .opts { display: flex; gap: .4rem; }
  .opt { position: relative; padding: 0 1rem; line-height: 3.2rem; color: var(--dim); }
  .opt:hover { color: var(--ink); }
  .opt.on { color: var(--ink); font-family: var(--strong); }
  .opt.on::after { content: ""; position: absolute; left: 1rem; right: 1rem; bottom: -.1rem; height: .3rem; background: var(--lamp); box-shadow: 0 0 .9rem var(--glow); }
  .row.sel .opt { color: var(--sigink); }
  .row.sel .opt.on { background: var(--panel); color: var(--ink); }
  .row.sel .opt.on::after { display: none; }
  .arrow { visibility: hidden; width: 2rem; height: 3.6rem; display: flex; align-items: center; }
  .arrow::before { content: ""; width: 1.1rem; height: 1.6rem; background: currentColor; clip-path: polygon(0 50%, 100% 0, 100% 100%); }
  .arrow.next { transform: scaleX(-1); }
  .screen.show .row.sel .arrow { visibility: visible; }

  .track { position: relative; width: 24rem; margin-left: 1rem; height: 3.2rem; touch-action: none; }
  .track::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: .5rem; margin-top: -.25rem; background: #3a2e2e; }
  .track .fill { position: absolute; left: 0; right: 0; top: 50%; height: .5rem; margin-top: -.25rem; background: var(--lamp); transform-origin: 0 50%; transform: scaleX(var(--v)); }
  .track .knob { position: absolute; inset: 0; transform: translateX(calc(var(--v) * 100%)); }
  .track .knob::before { content: ""; position: absolute; left: -.3rem; top: .7rem; bottom: .7rem; width: .6rem; background: var(--lamp); }
  .row.sel .track::before { background: var(--sigink); opacity: .35; }
  .row.sel .track :is(.fill, .knob::before) { background: var(--sigink); }
  .row.sel .track .knob::before { background: var(--sigink); }
  .num { padding-left: 2rem; font: 1.8rem var(--strong); }

  .help { position: absolute; left: 4.8rem; bottom: 5.6rem; width: 42rem; font-size: 1.6rem; line-height: 2.1rem; color: var(--ink); }
  .hints { position: absolute; left: 4.8rem; bottom: 2rem; display: flex; gap: 2.2rem; font-size: 1.6rem; line-height: 2.6rem; white-space: nowrap; color: var(--dim); z-index: 1; }
  .hint { display: flex; align-items: center; gap: .8rem; }
  .cap { display: inline-flex; align-items: center; justify-content: center; height: 2.5rem; min-width: 2.5rem; font: 1.3rem/1 var(--strong); color: var(--ink); border: .15rem solid currentColor; }
  .cap.key { padding: 0 .7rem; }
  .cap.round { border-radius: 50%; }
  .cap.trigger { padding: 0 .8rem; border-radius: .9rem .9rem .3rem .3rem; }
  .cap svg { width: 2.5rem; height: 2.5rem; margin: -.15rem; fill: none; stroke: currentColor; stroke-width: 1.7; }
  .row.sel .cap { color: inherit; }

  /* ---- title. --u is the scale of the opening screen in index.html: its picture goes on here. */
  .title .slab::before {
    --u: min(max(100vw / 128, 100vh / 72), 1.12 * 100vw / 128, 1.12 * 100vh / 72);
    content: ""; position: absolute; inset: 0; z-index: 0;
    background: linear-gradient(#06050780, #06050740 19rem, #0b090a00 23rem, #0b090ae6 37rem, #0b090a 44rem),
      var(--launch) calc(50vw - 64 * var(--u) - 41rem) calc(50vh - 36 * var(--u) - 3.6rem) / calc(128 * var(--u)) auto no-repeat;
  }
  .title.more .slab::after { content: ""; position: absolute; inset: 0; z-index: 0; background: linear-gradient(#0b090a00 21rem, #0b090ae0 31rem); }
  h1.word { left: 4.4rem; top: 4.6rem; font-size: 18.4rem; line-height: 1; color: #fff5e9; text-shadow: 0 .3rem 2rem #0e0307c0; }
  h1.word span { position: absolute; left: 0; top: 0; }
  h1.word span + span { left: 43.6rem; }
  .title .list { bottom: 7.2rem; }

  /* ---- fly solo */
  .solo { --top: 28.6rem; --rowh: 5.2rem; font-size: 1.9rem; }
  .solo .head { position: absolute; left: 0; right: 0; top: 0; height: 36rem; background: linear-gradient(var(--void) 80%, #06050700); }
  .solo .rows { top: 1.6rem; }
  .solo .go { bottom: 6.2rem; }
  .cards { position: absolute; left: 0; right: 0; top: 6.6rem; height: 21.4rem; --cut: 5.33rem; }
  .card { position: absolute; top: 0; bottom: 0; left: calc(var(--i) * 100% / var(--n)); width: calc(100% / var(--n) + var(--cut) - .7rem); clip-path: var(--shape); --shape: polygon(var(--cut) 0, 100% 0, calc(100% - var(--cut)) 100%, 0 100%); background: #1b1415; cursor: pointer; }
  .card:first-child { --shape: polygon(0 0, 100% 0, calc(100% - var(--cut)) 100%, 0 100%); }
  .card:last-child { width: calc(100% / var(--n)); --shape: polygon(var(--cut) 0, 100% 0, 100% 100%, 0 100%); }
  .card .pic { position: absolute; inset: 0 0 6.6rem; background: center/cover no-repeat; }
  .card .pic::after { content: ""; position: absolute; inset: 0; background: var(--void); opacity: .62; }
  .card:hover .pic::after { opacity: .4; }
  .card .lampbar { position: absolute; left: 0; right: 0; top: 0; height: .7rem; background: #4a1b1e; }
  .card .cap-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 6.6rem; padding: .8rem 0 0 3.4rem; background: #110d0e; color: var(--dim); font-size: 1.6rem; line-height: 2.2rem; white-space: nowrap; }
  .card:first-child .cap-bar { padding-left: 4.8rem; }
  .card b { display: block; font: 2.5rem/2.8rem var(--hull); text-transform: uppercase; color: #d8cbc4; }
  .card.on .pic::after { opacity: 0; }
  .card.on .lampbar { background: var(--lamp); box-shadow: 0 0 1rem #ffb587, 0 .2rem 2.4rem .4rem var(--glow); }
  .card.on .cap-bar { background: #2a1a1b; color: var(--ink); }
  .card.on b { color: #fff; }
  .cards.sel .card.on { background: var(--sig); }
  .cards.sel .card.on .cap-bar { background: var(--sig); color: var(--sigink); }
  .cards.sel .card.on b { color: var(--sigink); }
  .cards.sel .card.on .lampbar { height: 1rem; }

  /* ---- plates on the right: the ship's numbers, and the controls in the settings */
  .stats, .keys { position: absolute; right: 0; top: 31.6rem; width: 33rem; --h: 36.4rem; height: var(--h); padding: 2rem 3.2rem 0 0; background: #0b090aeb; clip-path: polygon(calc(var(--h) * var(--k)) 0, 100% 0, 100% 100%, 0 100%); }
  .stats h2, .keys h2 { text-align: right; font: 3.4rem/3.4rem var(--hull); text-transform: uppercase; white-space: nowrap; }
  .stat { position: relative; display: flex; justify-content: space-between; height: 4.6rem; padding-top: 1.1rem; margin-left: calc(9.6rem - var(--i) * 4.6rem * var(--k)); font-size: 1.6rem; line-height: 2rem; white-space: nowrap; color: var(--dim); }
  .stat b { color: var(--ink); font-size: 1.8rem; }
  .stat::before, .stat::after { content: ""; position: absolute; left: 0; right: 0; bottom: .3rem; height: .5rem; background: #3a2e2e; }
  .stat::after { background: var(--lamp); transform-origin: 0 0; transform: scaleX(var(--v)); transition: transform .2s var(--go); }
  .keys { top: 8rem; width: 50rem; --h: calc(8.4rem + var(--n) * 3.8rem); }
  .keys h2 { font-size: 2.6rem; }
  .keys li { display: flex; align-items: center; justify-content: space-between; height: 3.8rem; margin-left: calc((var(--h) - 6.4rem - var(--i) * 3.8rem) * var(--k) + 2rem); border-top: 1px solid var(--line); color: var(--dim); }
  .keys ol { margin-top: .8rem; }
  .keys .cap { border: 0; min-width: 0; padding: 0; height: auto; font-size: 1.7rem; }
  .keys .cap.round:has(svg) { width: 2.5rem; height: 2.5rem; }

  /* ---- lobby, scoreboard, end: a leaning block of two decks beside the slab, or alone */
  .board { --base: 48rem; --out: .3rem; }
  .wing { --y: 2rem; --h: calc(50vh - 3.4rem); --body: calc(var(--h) - 3.7rem); position: absolute; top: var(--y); height: var(--h); left: calc(var(--base) - (var(--y) + var(--h)) * var(--k)); right: calc(var(--out) + var(--y) * var(--k)); }
  .wing.low { --y: calc(50vh + 1rem); }
  .wing header { position: absolute; left: calc(var(--body) * var(--k) + 1.6rem); right: 2.4rem; top: 0; height: 3rem; display: flex; align-items: center; gap: 1.2rem; white-space: nowrap; color: var(--bright); }
  .wing header svg { display: block; width: 2.8rem; fill: currentColor; }
  .wing header h2 { font: 2.2rem/3rem var(--hull); text-transform: uppercase; }
  .wing header b { font-size: 2.4rem; line-height: 3rem; color: #fff; }
  .wing header > span:last-child { margin-left: auto; color: var(--ink); font: 2rem/3rem var(--strong); }
  .wing ol { position: absolute; left: 0; right: 0; top: 3.7rem; bottom: 0; }

  .seat { --cut: calc(var(--body) * var(--k)); --w: calc((100% - var(--cut)) / 5); position: absolute; top: 0; bottom: 0; left: calc(var(--i) * var(--w)); width: calc(var(--w) + var(--cut) - .7rem); clip-path: polygon(var(--cut) 0, 100% 0, calc(100% - var(--cut)) 100%, 0 100%); background: #0d0a0a; }
  .seat .sky { position: absolute; inset: 0 0 6.6rem; background: calc(var(--i) * 25%) 0 / auto 100% no-repeat; }
  .seat .ship { position: absolute; left: 11%; top: 22%; width: 82%; max-height: 50%; object-fit: contain; }
  .seat.wait :is(.ship, .sky) { opacity: .45; }
  .seat .lampbar { position: absolute; left: 0; right: 0; top: 0; height: .7rem; background: #5a2023; }
  .seat.lit .lampbar { background: var(--lamp); box-shadow: 0 .1rem 1.6rem .2rem var(--glow); }
  .seat .who { position: absolute; left: 0; right: 0; bottom: 0; height: 6.6rem; padding: .9rem 0 0 1.7rem; background: #151011; white-space: nowrap; }
  .seat .who b { display: block; line-height: 2.4rem; height: 2.4rem; }
  .seat .who small { display: flex; justify-content: space-between; width: calc(100% - var(--cut)); font-size: 1.6rem; line-height: 2.2rem; color: var(--dim); }
  .seat em { color: var(--ink); }
  .seat.wait em { color: var(--late); }
  .seat.bot b { color: var(--dim); }
  .seat.bot .lampbar { background: #2a1d1e; }
  .seat.bot .sky { opacity: .3; }
  .seat.you .who { background: var(--you); }
  .seat.you .who * { color: var(--youink); }

  .heads, .line { display: grid; grid-template-columns: 8.4rem 18.6rem 1fr 6.4rem 6.4rem 9rem; align-items: center; white-space: nowrap; }
  .heads { position: absolute; top: 0; right: 2.4rem; left: 0; height: 3rem; font-size: 1.6rem; color: var(--ink); text-align: right; }
  .line { --p: calc(var(--body) / 5); --lh: calc(var(--p) - .48rem); position: absolute; left: calc((4 - var(--i)) * var(--p) * var(--k)); right: calc(var(--i) * var(--p) * var(--k)); top: calc(var(--i) * var(--p)); height: var(--lh); padding: 0 3.2rem 0 1.6rem; background: #0f0b0ceb; clip-path: polygon(calc(var(--lh) * var(--k)) 0, 100% 0, calc(100% - var(--lh) * var(--k)) 100%, 0 100%); }
  .line img { width: 7.6rem; height: 4.6rem; object-fit: contain; }
  .line .award { color: var(--bright); font: 1.7rem var(--strong); }
  .line .award:not(:empty)::before { content: ""; display: inline-block; width: 1.6rem; height: .5rem; margin-right: .9rem; vertical-align: .25rem; background: var(--lamp); box-shadow: 0 0 1rem var(--glow); }
  .line .n { text-align: right; font: 2.1rem var(--strong); }
  .line.down > * { color: var(--dim); }
  .line.down img { opacity: .4; }
  .line.you { background: var(--you); }
  .line.you > * { color: var(--youink); }
  .line.you .award::before { background: var(--sig); box-shadow: none; }

  /* The scoreboard held over a flight: the same decks, in the middle. */
  .held { position: absolute; inset: 0; visibility: hidden; }
  .held.show { visibility: visible; }
  .held .board { --out: calc(50vw - 52rem); --base: calc(var(--out) + 72rem * var(--k)); }
  .held .line { background: #0f0b0cd8; }
  .held .line.you { background: var(--you); }

  /* ---- lobby */
  .code { position: absolute; left: 4.8rem; top: 3rem; }
  .code span { display: block; line-height: 2.2rem; color: var(--dim); }
  .code b { display: block; margin: .9rem 0 0 -.3rem; font: 8.2rem/6.8rem var(--hull); letter-spacing: .02em; white-space: nowrap; color: #fff; }
  .lobby .rows { top: 16.4rem; }
  .lobby .rule { height: 1px; margin: .9rem 0; background: var(--line); }
  .lobby .foot { position: absolute; left: 0; right: 0; bottom: 6.4rem; }
  .note { width: 33rem; padding: 0 0 .8rem 4.8rem; line-height: 2.4rem; color: var(--late); }
  .note:empty { display: none; }

  /* ---- end, link, lost: one word over the sunrise, a reason, and what to do */
  .sky-wide { position: absolute; left: 0; right: 0; top: 7.4rem; height: 30rem; background: center/cover no-repeat; }
  .sky-wide::after { content: ""; position: absolute; inset: 0; background: linear-gradient(var(--panel), #0b090a00 22%, #0b090a00 62%, var(--panel) 96%); }
  .why { position: absolute; left: 4.8rem; top: 32rem; width: 32.4rem; font-size: 2rem; }
  .told .list { top: 44rem; }
  .told .why { width: 34rem; }
  .end .list { top: 41rem; }
  .pause .list { top: 24rem; }
  .pause .help { width: 24rem; }

  /* ---- letters to pick */
  .slots, .entry { position: absolute; left: 4.8rem; top: 9rem; }
  .slots { display: flex; gap: .8rem; }
  .slot { width: 7rem; height: 9rem; background: #1b1415; font: 6.8rem/9.2rem var(--hull); text-align: center; color: #fff; }
  .slot.now { box-shadow: inset 0 -.7rem 0 var(--lamp); }
  .slot:nth-child(4) { margin-left: 2rem; }
  .entry { height: 9rem; width: 52rem; line-height: 8.4rem; font-family: var(--strong); white-space: nowrap; border-bottom: .7rem solid var(--lamp); color: #fff; }
  .grid { position: absolute; left: 4.8rem; top: 22.4rem; display: grid; grid-template-columns: repeat(var(--cols), 5.2rem); gap: .4rem; }
  .k { height: 5.2rem; font: 2.5rem/5.4rem var(--strong); text-align: center; background: #1b1415; color: var(--dim); }
  .grid.sel .k.on { background: var(--sig); color: var(--sigink); }
  .k.space { grid-column: span 2; font-size: 1.7rem; }
  .letters .help { bottom: auto; top: 46.4rem; }
  .letters .list { bottom: 6.2rem; }

  /* ---- settings: as many rows as there are share the height */
  .settings { --lab: 16rem; --rowh: min(4.4rem, calc((100vh - 18.2rem) / var(--count))); }
  .settings .rows { top: 6.6rem; }
  .settings .cap { height: 2.3rem; }
  .settings .bound { margin-left: 1rem; }
  .settings .row > b { padding-left: 1rem; }

  /* ---- from one screen to the next, along the 14 degree cut */
  &.moving .show :is(.slab, .edge) { animation: vs-left .24s var(--go) backwards; }
  &.moving .leaving :is(.slab, .edge) { animation: vs-left .16s ease-in reverse forwards; }
  &.moving .show .card { animation: vs-top .22s var(--go) backwards; animation-delay: calc(var(--i) * 20ms); }
  &.moving .leaving .card { animation: vs-top .16s ease-in reverse forwards; }
  &.moving .show :is(.stats, .keys, .wing) { animation: vs-right .24s var(--go) backwards; animation-delay: 40ms; }
  &.moving .leaving :is(.stats, .keys, .wing) { animation: vs-right .16s ease-in reverse forwards; }
  &.moving .show :is(.word, .head, .hints, h1) { animation: vs-fade .2s linear backwards; animation-delay: 60ms; }
  &.moving .leaving :is(.word, .head, .hints, h1) { animation: vs-fade .1s linear reverse forwards; }

  &.moving .leaving.load { animation: vs-fade .2s linear reverse forwards; }

  /* ---- over the match */
  canvas.hud { position: absolute; inset: 0; width: 100%; height: 100%; transition: opacity .2s; contain: strict; }
  &.menu canvas.hud { opacity: 0; }
}
@keyframes vs-left { from { transform: translateX(-104%); } }
@keyframes vs-right { from { transform: translateX(104%); } }
@keyframes vs-top { from { transform: translate(7rem, -28.1rem); } }
@keyframes vs-fade { from { opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  #vs, #vs *, #vs *::before, #vs *::after { animation: none !important; transition: none !important; }
}
`;

export function installStyle(): HTMLStyleElement {
  const el = document.createElement('style');
  el.textContent = CSS;
  document.head.append(el);
  return el;
}
