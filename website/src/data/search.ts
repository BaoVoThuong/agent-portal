import type { Entry } from './chat';
/** Everyday words → the words the answers use. */
const same: Record<string, string> = {
  house: 'home', property: 'home', homeowner: 'home', truck: 'auto', car: 'auto', vehicle: 'auto', suv: 'auto', obamacare: 'aca', marketplace: 'aca',
  medigap: 'medicare', hurricane: 'wind', tornado: 'wind', storm: 'wind', flooding: 'flood', crash: 'accident', wreck: 'accident', price: 'cost', rate: 'cost', premium: 'cost', cheap: 'cost', cheapest: 'cost', cheaper: 'cost', much: 'cost',
  um: 'uninsured', uim: 'underinsured', pip: 'injury', kid: 'college', tuition: 'college', '401k': 'retirement', pension: 'retirement', teeth: 'dental', dentist: 'dental', glass: 'vision', eye: 'vision', carrier: 'company', companie: 'company', insurer: 'company', renter: 'renters', rent: 'renters', apartment: 'renters', tenant: 'landlord', shop: 'business', contractor: 'business', commercial: 'business', funeral: 'final',
};
const stop = new Set('a an and are as at be can do does for from have how i if in is it me my of on or our should so some that the them there they this to us was we what when which who why will with would you your about get need want tell please insurance policy coverage cover plan any sell offer work buy vs versus between'.split(' '));
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed|s)$/, '') : w.replace(/s$/, ''));
const words = (s: string) => (s.toLowerCase().replace(/['’]s\b/g, '').match(/[a-z0-9-]+/g) ?? []).filter((w) => w.length > 1 && !stop.has(w))
  .map((w) => same[w] ?? w).map(stem).map((w) => stem(same[w] ?? w));

export function search(all: Entry[], q: string): Entry[] {
  const plain = q.toLowerCase().trim();
  const exact = all.find((e) => e.t.toLowerCase() === plain);
  const want = [...new Set(words(q))];
  const docs = all.map((e) => ({ e, t: new Set(words(e.t)), k: new Set(words(e.k ?? '')), a: new Set(words(e.a)) }));
  const count = (w: string) => docs.filter((d) => d.t.has(w) || d.k.has(w) || d.a.has(w)).length;
  const rare = new Map(want.map((w) => [w, Math.log(1 + docs.length / (1 + count(w)))]));
  const unknown = want.some((w) => count(w) === 0);
  const scored = docs.map((d) => {
    let s = 0, strong = false;
    for (const w of want) {
      const m = d.t.has(w) ? 3 + 2 / d.t.size : d.k.has(w) ? 2 : d.a.has(w) ? 1 : 0;
      if (m > 1) strong = true;
      s += m * rare.get(w)!;
    }
    return { e: d.e, s: strong || !unknown ? s : 0 };
  }).filter((x) => x.s > 2.6).sort((a, b) => b.s - a.s).map((x) => x.e);
  const quote = /\b(how much (is|are|does|do|would|will)|price|cost of|cheap\w*|quote)\b/.test(plain) && !/deductible|rebuild/.test(plain) && all.find((e) => e.t === 'Get a quote');
  if (quote && !exact) return [quote, ...scored.filter((e) => e !== quote)];
  return exact ? [exact, ...scored.filter((e) => e !== exact)] : scored;
}
