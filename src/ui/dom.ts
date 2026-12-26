type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** `h('div.row.tall', { onclick }, ...children)`. Attributes with a dash go through setAttribute. */
export function h<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, props?: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag as K);
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined) continue;
    if (k === 'style') el.setAttribute('style', String(v));
    else if (k.includes('-')) el.setAttribute(k, String(v));
    else (el as unknown as Props)[k] = v;
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return el;
}

export function svg(viewBox: string, body: string, cls = ''): SVGSVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  if (cls) el.setAttribute('class', cls);
  el.innerHTML = body;
  return el;
}

/** Write text only when it changed, so an idle screen costs no layout. */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
