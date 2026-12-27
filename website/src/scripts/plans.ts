/**
 * Plan table for src/components/Plans.astro.
 * Rows [data-row=<planId>] carry data-key (company), data-of (level), data-both, data-ded, data-max and data-p21, data-p30...
 * Each plan has a <dialog id=<planId> data-board>: on the page already (one company), or fetched from the company page
 * when a plan is opened (all companies). The open plan lives in location.hash, so the Back button closes it.
 */
interface Info { services: [string, string][]; groups: [string, [string, string][]][]; plans: Record<string, { name: string; company: string; about: string; extra: string; drugs: string; rows: Record<string, [string, string, number]> }> }
const root = document.querySelector<HTMLElement>('[data-plans]');
if (root) start(root);

function start(root: HTMLElement) {
  const one = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s);
  const all = <T extends HTMLElement = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
  const MAX = 3;
  const rows = all<HTMLTableRowElement>('[data-row]');
  const info: Info = JSON.parse(one('[data-info]')!.textContent!);
  const boards = () => all<HTMLDialogElement>('dialog[data-board]');
  /** A phone starts with a short list; the button under it shows the rest */
  const page = Number(root.dataset.show) || (matchMedia('(max-width: 760px)').matches ? 8 : Infinity);
  let limit = page;
  const body = one('[data-body]')!;
  const sort = one<HTMLSelectElement>('[data-sort]')!;
  const tray = one('[data-tray]')!;
  const cmp = one<HTMLDialogElement>('[data-cmp]')!;
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const state = { age: one('[data-age][aria-pressed=true]')?.dataset.age ?? '40', level: '', extra: one('[data-extra]') ? 'no' : '', cos: [] as string[], view: one('[data-view]') ? 'one' : 'all', net: '', hsa: false, free: false };
  /** Services in the table, oldest pick first. Mid-size screens have room for two. */
  let svc = all('[data-svc][aria-pressed=true]').map((b) => b.dataset.svc!);
  const mid = matchMedia('(min-width: 761px) and (max-width: 1100px)');
  const cap = () => (mid.matches ? 2 : 4);
  const shown = () => { const at = svc.slice(-cap()); return info.services.filter(([k]) => at.includes(k)); };
  const picked: string[] = [];
  const price = (r: HTMLElement) => Number(r.dataset[`p${state.age}`]);
  const value = (r: HTMLElement, k: string) => (k === 'price' ? price(r) : Number(r.dataset[k]));
  const press = (s: string, on: (b: HTMLElement) => boolean) => all(s).forEach((b) => b.setAttribute('aria-pressed', String(on(b))));

  /** Catastrophic plans are for people under 30: at older ages they show only when that level is picked */
  const under30 = (r: HTMLElement) => r.dataset.of === 'Catastrophic' && Number(state.age) >= 30 && rows.some((x) => x.dataset.of !== 'Catastrophic');

  const prices = (at: ParentNode) => {
    at.querySelectorAll<HTMLElement>('[data-price]').forEach((el) => { el.textContent = money.format(Number(el.dataset[`p${state.age}`])); });
    at.querySelectorAll<HTMLElement>('[data-age-text]').forEach((el) => { el.textContent = state.age; });
  };

  const draw = () => {
    press('[data-age]', (b) => b.dataset.age === state.age);
    press('button[data-level]', (b) => b.dataset.level === state.level);
    press('[data-extra]', (b) => b.dataset.extra === state.extra);
    press('[data-co]', (b) => (b.dataset.co ? state.cos.includes(b.dataset.co) : !state.cos.length));
    press('[data-view]', (b) => b.dataset.view === state.view);
    press('[data-net-pick]', (b) => b.dataset.netPick === state.net);
    const use = shown();
    press('[data-svc]', (b) => use.some(([k]) => k === b.dataset.svc));
    const capped = one('[data-cap]');
    if (capped) capped.textContent = `Pick up to ${cap()}`;
    drawServices(use);
    prices(root);

    let list = rows.filter((r) => (state.level ? r.dataset.of === state.level : !under30(r)) && (!state.extra || r.dataset.both === state.extra)
      && (!state.cos.length || state.cos.includes(r.dataset.key!)) && (!state.net || r.dataset.network === state.net) && (!state.hsa || r.dataset.saver === 'yes')
      && (!state.free || use.every(([k]) => { const v = info.plans[r.dataset.row!].rows[k]; return v && !v[2]; })));
    list.sort((a, b) => value(a, sort.value) - value(b, sort.value) || price(a) - price(b));
    if (state.view === 'one') list = list.filter((r, i) => list.findIndex((x) => x.dataset.key === r.dataset.key) === i);
    body.append(...list);
    one('[data-none]')!.hidden = list.length > 0;
    rows.forEach((r) => { r.hidden = true; });
    list.slice(0, limit).forEach((r) => { r.hidden = false; });
    const more = one('[data-more]')!;
    more.hidden = list.length <= limit;
    more.textContent = `Show all ${list.length} plans`;

    const used = [state.level, state.extra === 'yes', state.net, state.hsa, state.free].filter(Boolean).length;
    one('[data-filters-text]')!.textContent = used ? `Filters (${used})` : 'Filters';

    const low = Math.min(...list.map(price));
    list.forEach((r) => {
      const d = r.querySelector<HTMLElement>('[data-diff]')!;
      const gap = price(r) - low;
      d.textContent = gap < 0.005 ? 'Lowest price' : `+${money.format(gap)}`;
      d.classList.toggle('low', gap < 0.005);
      r.querySelectorAll<HTMLElement>('[data-best]').forEach((el) => {
        const k = el.dataset.best!;
        const best = value(r, k) === Math.min(...list.map((x) => value(x, k)));
        el.textContent = best ? 'Lowest' : '';
        el.classList.toggle('low', best);
      });
    });
    one('[data-count]')!.textContent = `${list.length} plan${list.length === 1 ? '' : 's'}`;
    const tip = one('[data-tip]');
    if (tip) tip.hidden = !list.some((r) => r.dataset.of === 'Silver');
    drawTray();
  };

  /** Put the picked services in the table's last columns */
  const drawServices = (use: [string, string][]) => {
    all('[data-x]').forEach((c) => {
      const s = use[Number(c.dataset.x)];
      c.hidden = !s;
      if (!s) return;
      if (c.tagName === 'TH') { c.textContent = s[1]; return; }
      const v = info.plans[c.closest<HTMLElement>('[data-row]')!.dataset.row!].rows[s[0]];
      const small = c.querySelector('small')!;
      c.dataset.l = s[1];
      c.querySelector('b')!.textContent = v?.[0] ?? 'Not listed';
      small.textContent = v?.[1] ?? '';
      small.classList.toggle('long', !!v?.[1] && v[1] !== 'after deductible');
    });
  };

  const drawTray = () => {
    rows.forEach((r) => {
      const on = picked.includes(r.dataset.row!);
      const box = r.querySelector<HTMLInputElement>('[data-tick]')!;
      box.checked = on;
      box.disabled = !on && picked.length >= MAX;
      r.classList.toggle('on', on);
    });
    tray.hidden = picked.length === 0;
    const list = el('ul');
    list.setAttribute('aria-label', 'Plans to compare');
    picked.forEach((id) => {
      const plan = info.plans[id], li = el('li');
      const img = rows.find((r) => r.dataset.row === id)?.querySelector<HTMLImageElement>('.lg img');
      if (img) {
        const tile = el('span', '', 'tl'), copy = img.cloneNode() as HTMLImageElement;
        copy.removeAttribute('style'); copy.alt = plan.company; copy.loading = 'eager';
        tile.append(copy); li.append(tile);
      }
      const name = el('span', plan.name, 'tn');
      name.title = plan.name;
      const x = el('button', '', 'tx') as HTMLButtonElement;
      x.type = 'button'; x.dataset.untick = id; x.setAttribute('aria-label', `Remove ${plan.name}`);
      x.append(cross());
      li.append(name, x);
      list.append(li);
    });
    const text = one('[data-tray-text]')!;
    text.replaceChildren(list);
    if (picked.length === 1) { const m = el('span', 'Tick one more', 'tm'); m.setAttribute('aria-hidden', 'true'); text.append(m); }
    one('[data-tray-short]')!.textContent = picked.length === 1 ? 'Tick one more' : `${picked.length} plans`;
    one<HTMLButtonElement>('[data-compare]')!.disabled = picked.length < 2;
  };

  const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
  /** The small x on the tray's remove buttons, drawn without innerHTML */
  const cross = () => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    Object.entries({ width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.25', 'stroke-linecap': 'round', 'aria-hidden': 'true' }).forEach(([k, v]) => svg.setAttribute(k, v));
    path.setAttribute('d', 'M18 6 6 18M6 6l12 12');
    svg.append(path);
    return svg;
  };

  /* Sort by: a listbox over the hidden select, which stays the one source of truth */
  const dd = one('[data-dd]'), ddBtn = one<HTMLButtonElement>('[data-dd-btn]'), ddList = one('[data-dd-list]');
  const opts = all('[data-dd-list] [role=option]');
  const ddOpen = () => !!ddList && !ddList.hidden;
  const mark = (o?: HTMLElement) => {
    opts.forEach((x) => x.classList.toggle('cur', x === o));
    if (o) ddList?.setAttribute('aria-activedescendant', o.id);
  };
  const showSort = () => {
    opts.forEach((o) => o.setAttribute('aria-selected', String(o.dataset.value === sort.value)));
    const l = one('[data-dd-label]');
    if (l) l.textContent = sort.selectedOptions[0]?.text ?? '';
  };
  const ddClose = (back = true) => {
    if (!ddOpen()) return;
    ddList!.hidden = true;
    ddBtn!.setAttribute('aria-expanded', 'false');
    ddList!.removeAttribute('aria-activedescendant');
    if (back) ddBtn!.focus();
  };
  const ddShow = (kb: boolean) => {
    if (!ddList || !ddBtn) return;
    ddList.hidden = false;
    ddList.classList.toggle('kb', kb);
    ddBtn.setAttribute('aria-expanded', 'true');
    /* Right edge on the button, but never past the screen */
    ddList.style.setProperty('--dd-x', '0px');
    const r = ddList.getBoundingClientRect(), w = document.documentElement.clientWidth, pad = 8;
    ddList.style.setProperty('--dd-x', `${Math.round(r.left < pad ? pad - r.left : Math.min(0, w - pad - r.right))}px`);
    mark(opts.find((o) => o.dataset.value === sort.value) ?? opts[0]);
    ddList.focus();
  };
  const pick = (o: HTMLElement) => {
    const v = o.dataset.value!;
    ddClose();
    if (sort.value !== v) { sort.value = v; sort.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  const steps: Record<string, (i: number) => number> = { ArrowDown: (i) => i + 1, ArrowUp: (i) => i - 1, Home: () => 0, End: () => opts.length - 1 };
  dd?.addEventListener('keydown', (e) => {
    if (e.target === ddBtn) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ddShow(true); }
      return;
    }
    if (!ddOpen()) return;
    const i = opts.findIndex((o) => o.classList.contains('cur'));
    const step = steps[e.key];
    if (step) { e.preventDefault(); ddList!.classList.add('kb'); mark(opts[Math.max(0, Math.min(opts.length - 1, step(i)))]); }
    else if (e.key === 'Enter') { e.preventDefault(); if (opts[i]) pick(opts[i]); }
    else if (e.key === ' ') e.preventDefault();
    else if (e.key === 'Escape') { e.preventDefault(); ddClose(); }
    else if (e.key === 'Tab') ddClose(false);
  });
  /* Space picks on keyup, so the key does not land on the button and open the list again */
  dd?.addEventListener('keyup', (e) => {
    if (e.key !== ' ' || e.target !== ddList || !ddOpen()) return;
    const o = opts.find((x) => x.classList.contains('cur'));
    if (o) pick(o);
  });
  dd?.addEventListener('focusout', (e) => { const to = e.relatedTarget as Node | null; if (to && !dd!.contains(to)) ddClose(false); });
  document.addEventListener('pointerdown', (e) => { if (ddOpen() && !dd!.contains(e.target as Node)) ddClose(false); });
  sort.addEventListener('change', () => { showSort(); draw(); });

  const compare = () => {
    const ps = picked.map((id) => ({ row: rows.find((r) => r.dataset.row === id)!, plan: info.plans[id] })).sort((a, b) => price(a.row) - price(b.row));
    const table = el('table'), head = el('thead'), tb = el('tbody'), hr = el('tr');
    hr.append(el('td'));
    ps.forEach(({ row, plan }) => {
      const th = el('th');
      th.setAttribute('scope', 'col');
      const img = row.querySelector<HTMLImageElement>('.lg img');
      if (img) { const box = el('span', '', 'cl'), copy = img.cloneNode() as HTMLImageElement; copy.loading = 'eager'; box.append(copy); th.append(box); }
      th.append(plan.name, el('small', plan.about));
      if (plan.extra) th.append(el('small', plan.extra));
      hr.append(th);
    });
    head.append(hr);
    /** nums: mark the lowest, but only when the plans differ */
    const line = (label: string, cells: [string, string?][], cls = '', nums?: number[]) => {
      const tr = el('tr', '', cls), th = el('th', label);
      th.setAttribute('scope', 'row');
      tr.append(th);
      const low = nums && new Set(nums).size > 1 ? Math.min(...nums) : NaN;
      cells.forEach(([v, sub], i) => {
        const td = el('td', v);
        if (sub) td.append(el('small', sub));
        if (nums && nums[i] === low) { td.classList.add('best'); td.append(el('small', 'Lowest')); }
        tr.append(td);
      });
      tb.append(tr);
    };
    const cents = (n: number) => Math.round(n * 100) / 100;
    const month = ps.map((p) => price(p.row)), ded = ps.map((p) => value(p.row, 'ded')), max = ps.map((p) => value(p.row, 'max'));
    const year = month.map((m) => cents(m * 12)), worst = year.map((y, i) => cents(y + max[i]));
    line(`Price a month, age ${state.age}`, month.map((n) => [money.format(n)]), 'big', month);
    line('Price for 12 months', year.map((n) => [whole.format(n)]), '', year);
    line('Deductible', ded.map((n, i) => [whole.format(n), ps[i].plan.drugs ? `+ ${ps[i].plan.drugs} for drugs` : undefined]), '', ded);
    line('Most you pay for care in a year', max.map((n) => [whole.format(n)]), '', max);
    line('Price for 12 months plus the most you pay for care', worst.map((n) => [whole.format(n)]), '', worst);
    info.groups.forEach(([title, items]) => {
      const tr = el('tr', '', 'gr'), th = el('th', title);
      th.setAttribute('scope', 'rowgroup');
      th.setAttribute('colspan', String(ps.length + 1));
      tr.append(th);
      tb.append(tr);
      items.forEach(([k, label]) => line(label, ps.map(({ plan }) => (plan.rows[k]?.slice(0, 2) as [string, string]) ?? ['Not listed'])));
    });
    table.style.setProperty('--n', String(ps.length));
    table.append(head, tb);
    one('[data-cmp-body]')!.replaceChildren(table);
    cmp.showModal();
  };

  /* One plan, kept in step with the address */
  let pushed = false;
  const onClose = (b: HTMLDialogElement) => b.addEventListener('close', () => {
    if (location.hash.slice(1) !== b.id) return;
    if (pushed) { pushed = false; history.back(); } else history.replaceState(null, '', location.pathname + location.search);
  });
  /** The plan's dialog, taken from its company page the first time it is opened */
  const fetched = async (id: string) => {
    const row = rows.find((r) => r.dataset.row === id);
    if (!row) return;
    const url = `/plans/${row.dataset.key}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const b = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById(id) as HTMLDialogElement;
      if (boards().some((x) => x.id === id)) return;
      root.append(document.adoptNode(b));
      prices(b);
      onClose(b);
      sync();
    } catch { location.href = `${url}#${id}`; }
  };
  const sync = () => {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* bad address: nothing to open */ }
    const list = boards();
    list.forEach((b) => { if (b.open && b.id !== id) b.close(); });
    const b = list.find((x) => x.id === id);
    if (b && !b.open) { b.showModal(); b.scrollTop = 0; }
    if (!b && id) void fetched(id);
  };
  const open = (id: string) => { history.pushState(null, '', `#${id}`); pushed = true; sync(); };
  boards().forEach(onClose);
  addEventListener('popstate', sync);
  addEventListener('hashchange', sync);

  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLDialogElement) { t.close(); return; }
    if (t.closest('[data-close]')) { t.closest('dialog')?.close(); return; }
    const o = t.closest<HTMLElement>('[data-dd-list] [role=option]');
    if (o) { pick(o); return; }
    if (t.closest('[data-dd-btn]')) { if (ddOpen()) ddClose(); else ddShow(e.detail === 0); return; }
    const b = t.closest<HTMLButtonElement>('button');
    if (b && 'more' in b.dataset) {
      const next = rows.filter((r) => !r.hidden).length;
      limit = Infinity; draw();
      body.querySelectorAll<HTMLElement>('[data-row]:not([hidden]) [data-open]')[next]?.focus({ preventScroll: true });
      return;
    }
    if (b?.dataset.age) { state.age = b.dataset.age; try { sessionStorage.setItem('plan-age', state.age); } catch { /* storage off */ } draw(); return; }
    if (b?.dataset.co === '') { state.cos = []; state.view = one('[data-view]') ? 'one' : 'all'; limit = page; draw(); return; }
    if (b?.dataset.view) { state.view = b.dataset.view; limit = page; draw(); return; }
    if (b?.dataset.netPick !== undefined) { state.net = b.dataset.netPick; limit = page; draw(); return; }
    if (b?.dataset.svc) {
      const k = b.dataset.svc, now = shown().map(([x]) => x);
      svc = svc.filter((x) => now.includes(x));
      if (!svc.includes(k)) svc.push(k); else if (svc.length > 1) svc = svc.filter((x) => x !== k);
      svc = svc.slice(-cap());
      limit = page; draw(); return;
    }
    if (b && 'filters' in b.dataset) { b.setAttribute('aria-expanded', String(one('.root')!.classList.toggle('filters'))); return; }
    if (b && 'reset' in b.dataset) {
      Object.assign(state, { level: '', cos: [], net: '', hsa: false, free: false, extra: one('[data-extra]') ? 'no' : '' });
      all<HTMLInputElement>('[data-free], [data-hsa]').forEach((x) => { x.checked = false; });
      limit = page; draw(); return;
    }
    if (b?.dataset.co) {
      const at = state.cos.indexOf(b.dataset.co);
      if (at >= 0) state.cos.splice(at, 1); else state.cos.push(b.dataset.co);
      /* Someone who picks a company wants to see its plans, not only the cheapest */
      state.view = state.cos.length || !one('[data-view]') ? 'all' : 'one';
      limit = page; draw(); return;
    }
    if (b?.dataset.level !== undefined) { state.level = b.dataset.level; limit = page; draw(); return; }
    if (b?.dataset.extra) { state.extra = b.dataset.extra; limit = page; draw(); return; }
    if (b && 'compare' in b.dataset) { compare(); return; }
    if (b && 'clear' in b.dataset) { picked.length = 0; drawTray(); return; }
    if (b?.dataset.untick) {
      const id = b.dataset.untick, at = picked.indexOf(id);
      if (at >= 0) picked.splice(at, 1);
      drawTray();
      const xs = tray.querySelectorAll<HTMLElement>('[data-untick]');
      (xs[Math.min(at, xs.length - 1)] ?? rows.find((r) => r.dataset.row === id)?.querySelector<HTMLElement>('[data-tick]'))?.focus();
      return;
    }
    if (t.closest('.cp')) return;
    if (t.closest('a') && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
    const r = t.closest<HTMLElement>('[data-row]');
    if (r) { e.preventDefault(); open(r.dataset.row!); }
  });
  root.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.matches('[data-free]')) { state.free = (t as HTMLInputElement).checked; limit = page; draw(); return; }
    if (t.matches('[data-hsa]')) { state.hsa = (t as HTMLInputElement).checked; limit = page; draw(); return; }
    if (!t.matches('[data-tick]')) return;
    const id = t.closest<HTMLElement>('[data-row]')!.dataset.row!;
    const at = picked.indexOf(id);
    if (at >= 0) picked.splice(at, 1); else if (picked.length < MAX) picked.push(id);
    drawTray();
  });

  let saved: string | null = null;
  try { saved = sessionStorage.getItem('plan-age'); } catch { /* storage off */ }
  if (saved && one(`[data-age="${CSS.escape(saved)}"]`)) state.age = saved;
  /* On a phone the logos are one sliding row: bring the current company into view */
  const sw = one('.sw'), here = one('.sw [aria-current]');
  if (sw && here) sw.scrollLeft = here.offsetLeft - (sw.clientWidth - here.offsetWidth) / 2;
  mid.addEventListener('change', draw);
  showSort();
  draw();
  sync();
}
