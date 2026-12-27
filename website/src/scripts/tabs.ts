/**
 * Pick one, see one. Markup: [data-tabs] > .tabbar with <a href="#id">, and [data-panel] elements with those ids.
 * Links from other pages to a panel, or to anything inside one, open the right panel first.
 */
const show = (box: Element, id: string) => {
  box.querySelectorAll<HTMLAnchorElement>('.tabbar a').forEach((a) => {
    const on = a.hash === `#${id}`;
    a.setAttribute('aria-selected', String(on)); a.tabIndex = on ? 0 : -1;
    if (on && a.parentElement!.scrollWidth > a.parentElement!.clientWidth) a.parentElement!.scrollTo({ left: a.offsetLeft - 24 });
  });
  box.querySelectorAll<HTMLElement>('[data-panel]').forEach((p) => { p.hidden = p.id !== id; });
};
document.querySelectorAll('[data-tabs]').forEach((box) => {
  const bar = box.querySelector('.tabbar')!, tabs = [...bar.querySelectorAll('a')];
  bar.setAttribute('role', 'tablist');
  tabs.forEach((a, i) => {
    const id = a.hash.slice(1), panel = document.getElementById(id)!;
    a.id = `tab-${id}`; a.setAttribute('role', 'tab'); a.setAttribute('aria-controls', id);
    panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', a.id);
    a.addEventListener('click', (e) => { e.preventDefault(); box.classList.add('picked'); show(box, id); history.replaceState(null, '', a.hash); });
    a.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); const t = tabs[(to + tabs.length) % tabs.length]; t.click(); t.focus(); }
      else if (e.key === ' ') { e.preventDefault(); a.click(); }
    });
  });
  show(box, tabs[0].hash.slice(1));
});
const fromHash = () => {
  const el = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  const panel = el?.closest('[data-panel]'), box = panel?.closest('[data-tabs]');
  if (!el || !panel || !box) return;
  show(box, panel.id);
  (el === panel ? box : el).scrollIntoView({ block: el === panel ? 'start' : 'center' });
};
addEventListener('hashchange', fromHash);
fromHash();

/* On phones the comparison tables scroll sideways, so the keyboard must be able to reach them. */
const phone = matchMedia('(max-width: 720px)');
const reach = () => document.querySelectorAll<HTMLElement>('.pt tbody').forEach((b) => { if (phone.matches) b.tabIndex = 0; else b.removeAttribute('tabindex'); });
phone.addEventListener('change', reach);
reach();
