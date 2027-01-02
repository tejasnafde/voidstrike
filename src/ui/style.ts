import { FALLBACK, HULL, STRONG, TEXT } from './font';

// Art direction: the menus are painted hull plate. Your side's livery covers the
// screen (pale ceramic and gold for Helios, dark oxide and crimson for Umbra),
// lettered like a hull number, and everything is cut at one angle: 14 degrees.
//
// 1rem is a hundredth of the design width of 1440 by 900, so screens scale whole.
// SLANT is tan(14 deg): how far an edge moves sideways per unit of height.

export const SLANT = 0.249;

export const CSS = /* css */ `
html { font-size: max(6px, min(calc(100vh / 90), calc(100vw / 144))); }
#vs {
  --slant: ${SLANT};
  --text: "${TEXT}", ${FALLBACK};
  --strong: "${STRONG}", ${FALLBACK};
  --hull: "${HULL}", ${FALLBACK};
  --go: cubic-bezier(.16, .84, .24, 1);
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
  font: 1.7rem/1.35 var(--text); color: #eceee8; user-select: none; -webkit-user-select: none;
}
#vs *, #vs *::before, #vs *::after { box-sizing: border-box; }
#vs button { all: unset; box-sizing: border-box; cursor: pointer; }
#vs h1, #vs h2, #vs ol, #vs p { margin: 0; padding: 0; font: inherit; list-style: none; }
#vs b { font-weight: normal; font-family: var(--strong); }

#vs, #vs [data-team="0"] {
  --plate: #d9dcd5; --well: #c7cbc3; --ink: #14191c; --dim: #515a5e; --line: rgba(20, 25, 28, .2); --sig: #f0ad18; --sigink: #14191c;
}
#vs[data-livery="1"], #vs [data-team="1"] {
  --plate: #1d1819; --well: #2c2425; --ink: #efe8e2; --dim: #a99b95; --line: rgba(239, 232, 226, .17); --sig: #cf1f2b; --sigink: #fff4ee;
}

/* ---- the plate */
#vs .plate {
  position: absolute; top: 0; left: 0; width: 200rem; height: 100%;
  transform: translateX(calc(var(--reach) * 1rem - 200rem));
  visibility: visible;
  transition: transform .42s var(--go), visibility 0s;
}
#vs .plate i { position: absolute; inset: 0; clip-path: polygon(0 0, 100% 0, calc(100% - 100vh * var(--slant)) 100%, 0 100%); transition: background-color .3s; }
#vs .plate .trim { background: var(--sig); transform: translateX(2.1rem); }
#vs .plate .gap { background: #07090a; transform: translateX(1.1rem); }
#vs .plate .face { background: var(--plate); }
#vs.closed .plate { transform: translateX(-206rem); visibility: hidden; transition: transform .42s var(--go), visibility 0s linear .42s; }

/* ---- screens */
#vs .screen { position: absolute; inset: 0; padding: 0 0 0 8rem; color: var(--ink); visibility: hidden; contain: layout style; }
#vs .screen.show { visibility: visible; }
#vs .screen > *, #vs .board .slab { pointer-events: none; }
#vs .screen.show .live, #vs .screen.show button, #vs .screen.show .row { pointer-events: auto; }
#vs h1 { position: absolute; top: 6.4rem; left: 7.8rem; font: 7.2rem/.8 var(--hull); text-transform: uppercase; }
#vs h1.big { top: 7.4rem; left: 7.4rem; font-size: 17rem; }
#vs .screen.show .in { animation: vs-in .34s var(--go) backwards; animation-delay: calc(var(--n, 0) * 26ms); }
@keyframes vs-in { from { opacity: 0; transform: translateX(-2.4rem); } }

#vs .list { position: absolute; left: 0; width: 100%; }
#vs .act { display: block; position: relative; width: max-content; padding: 0 5.4rem 0 8rem; color: var(--ink); font: 4rem/6rem var(--hull); text-transform: uppercase; }
#vs .act span { position: relative; display: block; transition: transform .16s var(--go); }
#vs .act::before {
  content: ""; position: absolute; inset: 0; background: var(--sig);
  clip-path: polygon(0 0, 100% 0, calc(100% - 6rem * var(--slant)) 100%, 0 100%);
  transform: translateX(-101%); transition: transform .16s var(--go);
}
#vs .act.sel { color: var(--sigink); }
#vs .act.sel::before { transform: none; }
#vs .act.sel span { transform: translateX(.8rem); }
#vs .act.off { color: var(--dim); }
#vs .act.small { font: 2.4rem/4.6rem var(--hull); }
#vs .act.small::before { clip-path: polygon(0 0, 100% 0, calc(100% - 4.6rem * var(--slant)) 100%, 0 100%); }
#vs .act.news { position: absolute; top: -4.4rem; padding-right: 2.4rem; font: 1.7rem/3.6rem var(--strong); text-transform: none; }
#vs .act.news::before { clip-path: polygon(0 0, 100% 0, calc(100% - 3.6rem * var(--slant)) 100%, 0 100%); }

#vs .form { position: absolute; left: 8rem; width: var(--w, 58rem); }
#vs .row { position: relative; display: flex; align-items: center; min-height: 5rem; border-top: 1px solid var(--line); }
#vs .row .lab { flex: 0 0 11.4rem; color: var(--dim); transition: color .12s; }
#vs .row.sel .lab { color: var(--ink); font-family: var(--strong); }
#vs .row::before {
  content: ""; position: absolute; left: -8rem; width: 6.6rem; top: 0; bottom: 0; background: var(--sig);
  clip-path: polygon(0 0, 100% 0, calc(100% - 5rem * var(--slant)) 100%, 0 100%);
  transform: translateX(-101%); transition: transform .16s var(--go);
}
#vs .row.sel::before { transform: none; }
#vs .tight .row { min-height: 4.2rem; }
#vs .tight .row::before { clip-path: polygon(0 0, 100% 0, calc(100% - 4.2rem * var(--slant)) 100%, 0 100%); }
#vs .bound { margin-left: 3.6rem; }
#vs .opts { display: flex; gap: .4rem; margin-left: -1.2rem; }
#vs .opt { padding: 0 1.2rem; font: 1.8rem/3.4rem var(--text); color: var(--dim); }
#vs .opt:hover { color: var(--ink); }
#vs .opt.on { font-family: var(--strong); color: var(--plate); background: var(--ink); }
#vs .row.sel .opt.on { color: var(--sigink); background: var(--sig); }

#vs .track { position: relative; flex: 1; max-width: 27rem; height: 3.4rem; cursor: pointer; touch-action: none; }
#vs .track::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: .2rem; margin-top: -.1rem; background: var(--dim); opacity: .5; }
#vs .track .fill { position: absolute; left: 0; right: 0; top: 50%; height: .6rem; margin-top: -.3rem; background: var(--ink); transform-origin: 0 50%; transform: scaleX(var(--v)); }
#vs .track .knob { position: absolute; inset: 0; transform: translateX(calc(var(--v) * 100%)); }
#vs .track .knob::before { content: ""; position: absolute; left: -.3rem; top: .6rem; bottom: .6rem; width: .6rem; background: var(--ink); }
#vs .row.sel .track .fill, #vs .row.sel .track .knob::before { background: var(--ink); }
#vs .num { width: 7rem; padding-left: 2rem; font: 1.8rem var(--strong); }

#vs .row.ships { align-items: stretch; min-height: 0; }
#vs .row.ships .lab { padding-top: 1.3rem; }
#vs .hangar { flex: 1; display: grid; grid-template-columns: repeat(3, 1fr); margin-left: -1.2rem; }
#vs .ship { position: relative; padding: .8rem 1.2rem .9rem; color: var(--dim); font: 1.8rem/2.4rem var(--text); }
#vs .ship .art { height: 9.6rem; margin: 0 -.6rem .2rem; }
#vs .art svg { width: 100%; height: 100%; display: block; fill: currentColor; stroke: var(--plate); stroke-width: .28; stroke-linejoin: bevel; opacity: .62; }
#vs .ship:hover { color: var(--ink); }
#vs .ship::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: .5rem; background: var(--ink); transform: scaleX(0); transform-origin: 0 50%; transition: transform .18s var(--go); }
#vs .ship.on { color: var(--ink); font-family: var(--strong); }
#vs .ship.on svg { opacity: 1; }
#vs .ship.on::after { transform: none; }
#vs .row.sel .ship.on::after { background: var(--sig); }

#vs .stats { display: grid; grid-template-columns: 1fr 1fr; gap: .9rem 3.6rem; padding: 1.4rem 0 1.6rem 11.4rem; font-size: 1.5rem; line-height: 2rem; }
#vs .stat { display: grid; grid-template-columns: 1fr auto; color: var(--dim); }
#vs .stat b { color: var(--ink); }
#vs .scale { grid-column: 1 / 3; position: relative; height: .5rem; margin-top: .2rem; background: var(--well); }
#vs .scale .fill { position: absolute; inset: 0; background: var(--ink); transform-origin: 0 0; transform: scaleX(var(--v)); transition: transform .26s var(--go); }
#vs .scale .tick { position: absolute; top: -.25rem; bottom: -.25rem; width: .2rem; margin-left: -.2rem; background: var(--dim); }

#vs .help { position: absolute; left: 8rem; top: 76.8rem; width: 46rem; color: var(--ink); font-size: 1.6rem; }
#vs .hints { position: absolute; left: 8rem; bottom: 3.6rem; display: flex; gap: 2.4rem; font-size: 1.5rem; line-height: 2.4rem; color: var(--dim); }
#vs .hint { display: flex; align-items: center; gap: .8rem; }
#vs .cap { display: inline-flex; align-items: center; justify-content: center; height: 2.4rem; min-width: 2.4rem; font: 1.3rem/1 var(--strong); color: var(--ink); border: .16rem solid currentColor; }
#vs .cap.key { padding: 0 .7rem; }
#vs .cap.round { border-radius: 50%; }
#vs .cap.trigger { padding: 0 .8rem; border-radius: .9rem .9rem .3rem .3rem; }
#vs .cap svg { width: 2.4rem; height: 2.4rem; margin: -.16rem; fill: none; stroke: currentColor; stroke-width: 1.7; }

/* ---- lettering that crosses the plate edge and turns with it */
#vs .cross { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
#vs .cross > div { position: absolute; inset: 0; }
#vs .cross .under { color: #eceee8; }
#vs .cross .over { color: var(--ink); clip-path: polygon(0 0, calc(var(--edge) * 1rem) 0, calc(var(--edge) * 1rem - 100vh * var(--slant)) 100%, 0 100%); }
#vs .cross span { position: absolute; left: 7.4rem; top: 7.6rem; font: 24.6rem/.8 var(--hull); text-transform: uppercase; white-space: nowrap; }
#vs .cross span i { display: inline-block; width: 7rem; }

/* ---- the two sides */
#vs .board { position: absolute; right: 5rem; bottom: 9rem; display: flex; --sw: 44.5rem; --sh: 36rem; color: var(--ink); }
#vs .slab { position: relative; width: var(--sw); height: var(--sh); color: var(--ink); background: var(--plate); clip-path: polygon(calc(var(--sh) * var(--slant)) 0, 100% 0, calc(100% - var(--sh) * var(--slant)) 100%, 0 100%); }
#vs .slab + .slab { margin-left: calc(var(--sh) * var(--slant) * -1 + 1rem); }
#vs .slab header { display: flex; align-items: center; height: 7rem; padding: .6rem calc(2.4rem + 7rem * var(--slant)) 0 calc(var(--sh) * var(--slant) + .8rem); }
#vs .slab header::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: .7rem; background: var(--sig); }
#vs .slab h2 { flex: 1; font: 2rem/1 var(--hull); text-transform: uppercase; white-space: nowrap; }
#vs .slab .total { font: 2.6rem/1 var(--hull); }
#vs .slab .heads { display: flex; margin-left: .4rem; font-size: 1.4rem; color: var(--dim); }
#vs .slab .heads span { width: 4.2rem; text-align: right; }
#vs .roster .heads { display: none; }
#vs .slab li {
  display: grid; grid-template-columns: 5rem 1fr auto 4.4rem 4.4rem; align-items: center; height: 5.4rem;
  margin-left: calc((var(--sh) - 7rem - (var(--i) + 1) * 5.4rem) * var(--slant)); margin-right: calc((7rem + (var(--i) + 1) * 5.4rem) * var(--slant));
  padding: 0 2rem 0 1.8rem; border-top: 1px solid var(--line);
}
#vs .slab li .art { width: 4rem; height: 3.4rem; }
#vs .slab li b { font-size: 1.9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#vs .slab li small { font-size: 1.4rem; color: var(--dim); }
#vs .slab li.won { align-content: center; row-gap: .2rem; }
#vs .slab li.won .art, #vs .slab li.won .c { grid-row: 1 / 3; }
#vs .slab li.won b { grid-area: 1 / 2 / 2 / 4; }
#vs .slab li.won small { grid-area: 2 / 2 / 3 / 4; white-space: nowrap; }
#vs .slab li .c { text-align: right; font: 1.9rem var(--strong); }
#vs .slab li.dim { color: var(--dim); }
#vs .slab li.dim b { font-family: var(--text); }
#vs .slab li.self { background: var(--ink); color: var(--plate); clip-path: polygon(calc(5.4rem * var(--slant)) 0, 100% 0, calc(100% - 5.4rem * var(--slant)) 100%, 0 100%); }
#vs .slab li.self small { color: inherit; }
#vs .slab li.self svg { stroke: var(--ink); }
#vs .roster .slab li { grid-template-columns: 5rem 1fr 0 0 7rem; }
#vs .roster .slab li small { display: none; }
#vs .roster .slab li .c { font: 1.5rem var(--text); }
#vs .roster .slab .total { font: 1.8rem var(--strong); }
#vs .show .slab, #vs .held .slab { animation: vs-slab .4s var(--go) backwards; }
#vs .show .slab + .slab, #vs .held .slab + .slab { animation-delay: 60ms; }
@keyframes vs-slab { from { opacity: 0; transform: translate(calc(5rem * var(--slant)), -5rem); } }
#vs .held { position: absolute; inset: 0; visibility: hidden; }
#vs .held.show { visibility: visible; }
#vs .held .board { right: auto; left: 50%; bottom: 27rem; margin-left: -41rem; }

/* ---- room code and letters */
#vs .plaque { position: absolute; right: 5rem; top: 6.4rem; padding: 2rem 5rem 1.5rem 6rem; background: var(--sig); color: var(--sigink); clip-path: polygon(calc(14.6rem * var(--slant)) 0, 100% 0, calc(100% - 14.6rem * var(--slant)) 100%, 0 100%); height: 14.6rem; }
#vs .plaque span { display: block; font-size: 1.7rem; line-height: 2rem; }
#vs .plaque b { display: block; margin: 1.5rem 0 0 -1.6rem; font: 9.6rem/.75 var(--hull); }
#vs .sub { position: absolute; left: 8rem; color: var(--dim); }
#vs .slots { position: absolute; left: 8rem; top: 19rem; display: flex; gap: .8rem; }
#vs .slot { width: 7.4rem; height: 9.6rem; background: var(--well); font: 7.2rem/9.8rem var(--hull); text-align: center; }
#vs .slot.now { box-shadow: inset 0 -.8rem 0 var(--sig); }
#vs .slot:nth-child(4) { margin-left: 2.4rem; }
#vs .entry { position: absolute; left: 7.8rem; top: 19rem; height: 9.6rem; font: 6.4rem/9.8rem var(--strong); border-bottom: .8rem solid var(--sig); min-width: 50rem; text-transform: none; }
#vs .grid { position: absolute; left: 8rem; top: 33rem; display: grid; grid-template-columns: repeat(var(--cols), 5.6rem); gap: .4rem; }
#vs .k { height: 5.6rem; font: 2.6rem/5.8rem var(--strong); text-align: center; background: var(--well); }
#vs .k:last-child:not(:only-child) { font-size: 2.6rem; }
#vs .grid.sel .k.on { background: var(--sig); color: var(--sigink); }
#vs .k.space { grid-column: span 2; font-size: 1.7rem; }

#vs .say { position: absolute; left: 8rem; width: 44rem; font: 2.2rem/1.4 var(--text); }

/* ---- controls card */
#vs .card { position: absolute; right: 5rem; bottom: 9rem; --sw: 56rem; --sh: 55rem; }
#vs .card li { display: flex; justify-content: space-between; height: 4rem; padding: 0 1.4rem 0 2.2rem; margin-left: calc((var(--sh) - 7rem - (var(--i) + 1) * 4rem) * var(--slant)); margin-right: calc((7rem + (var(--i) + 1) * 4rem) * var(--slant)); }
#vs .card li .cap { border: 0; min-width: 0; padding: 0; height: auto; font-size: 1.7rem; }
#vs .card li .cap.round:has(svg) { width: 2.4rem; }

/* ---- over the match */
#vs canvas.hud { position: absolute; inset: 0; width: 100%; height: 100%; transition: opacity .2s; contain: strict; }
#vs.menu canvas.hud { opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  #vs *, #vs *::before, #vs *::after { animation: none !important; transition: none !important; }
}
`;

export function installStyle(): HTMLStyleElement {
  const el = document.createElement('style');
  el.textContent = CSS;
  document.head.append(el);
  return el;
}
