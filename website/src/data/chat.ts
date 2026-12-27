/** What the chat assistant knows. Answers come from the site's own content; nothing is generated. */
import { site, lines, proof } from './site';
import { coverage } from './coverage';
import { plans } from './plans';
import { companies, groupName } from './companies';

export interface Entry { t: string; k?: string; a: string; h?: string; l?: string }
export interface Step { q: string; o: { label: string; add?: string[] }[] }
export interface Flow { label: string; href: string; steps: Step[]; quote: boolean }

const href = (s: string) => lines.find((l) => l.slug === s)!.href;

const general: Entry[] = [
  { t: 'Phone and hours', k: 'phone number call contact speak talk human person agent open hours time', a: `Call ${site.phone}. Our claims line is open ${site.claimsHours}.`, h: '/contact', l: 'Contact us' },
  { t: 'Office address', k: 'address office location where visit directions map houston', a: `${site.street}, ${site.city}.`, h: site.mapHref, l: 'Open in maps' },
  { t: 'Email', k: 'email mail write message', a: `Write to ${site.email}, or use the contact form.`, h: '/contact', l: 'Contact form' },
  { t: 'Get a quote', k: 'quote price cost how much rate estimate premium cheap cheaper cheapest expensive car auto home house health life business', a: 'Prices depend on your details, so I cannot give you one here. Fill in the quote form and an agent will compare companies and contact you.', h: '/quote', l: 'Get a quote' },
  { t: 'How many clients we have', k: 'clients customers trust many experience reputation legit reliable', a: `${proof.clients} clients have trusted us with their coverage. ${proof.note}`, h: '/', l: 'About us' },
  { t: 'Book a call', k: 'book appointment schedule meeting calendar', a: 'Pick a time for a 30-minute call with an agent.', h: site.bookingHref, l: 'Book a call' },
  { t: 'File a claim', k: 'claim report damage storm broken stolen', a: `Call us at ${site.phone}, ${site.claimsHours}. After hours, do not wait for us: call the claims number on your policy or ID card, then call us and we will follow up.`, h: '/file-a-claim', l: 'Claim steps' },
  { t: 'After a car accident', k: 'accident crash wreck collision hit car', a: 'If anyone is hurt, call 911 first. Move out of traffic if it is safe, exchange information, take photos, and do not argue about fault. Then report it.', h: '/file-a-claim', l: 'All the steps' },
  { t: 'Home damage', k: 'fire leak burst pipe water roof hail storm damage house', a: 'Get everyone safe. Stop more damage if you can, such as turning off the water. Take photos, keep damaged items, and save receipts. Then report it.', h: '/file-a-claim', l: 'All the steps' },
  { t: 'Privacy in this chat', k: 'privacy data store save social security ssn personal information', a: 'This chat runs in your browser. What you type is not sent to us or saved. Please do not type Social Security, bank or card numbers.' },
];

const slugKeys: Record<string, string> = {
  'homeowners-insurance': 'home house homeowner property', 'auto-insurance': 'auto car vehicle truck driver',
  'health-insurances': 'health medical doctor', 'life-insurances': 'life death family', 'tax-advantage-solutions': 'retirement college tax planning savings', 'business-insurance': 'business commercial company shop contractor',
};
const fromPages: Entry[] = lines.flatMap(({ slug, name }) => {
  const c = coverage[slug], k = slugKeys[slug], h = href(slug), l = `More on ${name.toLowerCase()}`;
  return [
    ...c.coverages.map((x) => ({ t: x.name, k, a: [x.pays, x.ask].filter(Boolean).join(' '), h, l })),
    ...c.faqs.map((f) => ({ t: f.q, k, a: f.a, h, l })),
    { t: `What to have ready: ${name.toLowerCase()}`, k: `${k} need ready documents prepare information bring`, a: `${c.readyTitle}: ${c.ready.join('; ')}.`, h: c.bookingOnly ? site.bookingHref : '/quote', l: c.bookingOnly ? 'Book a call' : 'Get a quote' },
  ];
});

export const flows: Record<string, Flow> = {
  home: { label: 'My home', href: href('homeowners-insurance'), quote: true, steps: [
    { q: 'Do you have a mortgage on the home?', o: [{ label: 'Yes', add: ['Homeowners cover that meets your lender\'s requirements'] }, { label: 'No', add: ['Homeowners cover based on what it costs to rebuild'] }] },
    { q: 'How old is the roof?', o: [{ label: 'Under 10 years', add: ['Your wind and hail deductible, in dollars'] }, { label: '10 years or more', add: ['Your wind and hail deductible, in dollars', 'Whether an older roof is paid at replacement cost or depreciated value'] }, { label: 'Not sure', add: ['Your wind and hail deductible, in dollars', 'The year your roof was last replaced'] }] },
    { q: 'Do you have flood insurance now?', o: [{ label: 'Yes', add: ['Whether your flood limits still fit your home'] }, { label: 'No', add: ['A separate flood policy. New ones usually start after a 30-day wait'] }, { label: 'Not sure', add: ['Check for flood: a home policy usually does not include it'] }] },
    { q: 'Do you have a pool, a teen driver, or savings to protect?', o: [{ label: 'Yes', add: ['Umbrella liability on top of your home and auto limits', 'Cover for slab leaks and sewer backups'] }, { label: 'No', add: ['Cover for slab leaks and sewer backups'] }] },
  ] },
  auto: { label: 'My car', href: href('auto-insurance'), quote: true, steps: [
    { q: 'Is the car financed or leased?', o: [{ label: 'Yes', add: ['Collision and comprehensive. Lenders usually require both'] }, { label: 'No, it is paid off', add: ['Liability, and whether collision and comprehensive are worth it for the car\'s value'] }] },
    { q: 'If you caused a serious crash, do you have savings or a home to protect?', o: [{ label: 'Yes', add: ['Liability limits above the Texas minimum of 30/60/25'] }, { label: 'No', add: ['The price of the Texas minimum next to higher limits'] }] },
    { q: 'Do you have health insurance?', o: [{ label: 'Yes', add: ['Uninsured and underinsured driver coverage', 'Personal injury protection. Texas policies include it unless you reject it in writing, and it also pays part of lost income'] }, { label: 'No', add: ['Uninsured and underinsured driver coverage', 'Personal injury protection. Texas policies include it unless you reject it in writing, and it pays medical bills whoever caused the crash'] }] },
  ] },
  health: { label: 'Health coverage', href: href('health-insurances'), quote: true, steps: [
    { q: 'Who needs coverage?', o: [{ label: 'Me or my family, under 65', add: ['ACA marketplace plans, and whether your income qualifies for help with premiums'] }, { label: 'Someone 65 or older', add: ['Medicare supplement, and the six-month window after Part B starts'] }, { label: 'Both', add: ['ACA marketplace plans, and whether your income qualifies for help with premiums', 'Medicare supplement, and the six-month window after Part B starts'] }] },
    { q: 'Did you recently lose coverage, move, marry or have a baby?', o: [{ label: 'Yes', add: ['Special enrollment. You usually have 60 days, so call soon'] }, { label: 'No', add: ['Open enrollment, which for 2027 plans runs through January 15. Outside it you need a life event'] }] },
    { q: 'Do you have doctors or prescriptions you need to keep?', o: [{ label: 'Yes', add: ['A check that your doctors and prescriptions are on the plan'] }, { label: 'No', add: ['The monthly price next to the deductible and yearly maximum'] }] },
  ] },
  life: { label: 'Protecting my family', href: href('life-insurances'), quote: true, steps: [
    { q: 'Who depends on your income?', o: [{ label: 'Children at home', add: ['Term life that lasts until the children are grown'] }, { label: 'A spouse or partner', add: ['Term life that covers the years your partner would need'] }, { label: 'No one right now', add: ['A small policy for debts and final expenses, if you need one'] }] },
    { q: 'Do you have a mortgage?', o: [{ label: 'Yes', add: ['Enough coverage to pay off the home loan'] }, { label: 'No', add: ['Enough coverage for everyday bills and debts'] }] },
    { q: 'Do you want coverage that lasts your whole life?', o: [{ label: 'Yes', add: ['Permanent life, and how loans change the death benefit'] }, { label: 'No', add: ['What happens when the term ends, and whether you can convert it'] }, { label: 'Not sure', add: ['Term and permanent prices side by side'] }] },
  ] },
  biz: { label: 'My business', href: href('business-insurance'), quote: true, steps: [
    { q: 'Does a lease, client or lender require insurance?', o: [{ label: 'Yes', add: ['The exact limits in your contract, and a certificate of insurance'] }, { label: 'No', add: ['General liability as a starting point'] }] },
    { q: 'Do you have a shop, office, equipment or stock?', o: [{ label: 'Yes', add: ['A business owner\'s policy, which combines liability and property'] }, { label: 'No', add: ['Professional liability, if you sell advice or a service'] }] },
    { q: 'Do you or your staff drive for work?', o: [{ label: 'Yes', add: ['Commercial auto, including staff using their own cars'] }, { label: 'No' }] },
  ] },
  plan: { label: 'Retirement or college', href: href('tax-advantage-solutions'), quote: false, steps: [
    { q: 'What are you saving for?', o: [{ label: 'Retirement', add: ['Ways to turn savings into income later, including annuities'] }, { label: 'College', add: ['College funding, how each option is taxed, and financial aid'] }, { label: 'Both', add: ['Which goal needs the money first'] }] },
    { q: 'When will you need the money?', o: [{ label: 'Within 5 years', add: ['Surrender charges and early withdrawal costs'] }, { label: 'Later than that', add: ['What is guaranteed in writing and what is not'] }] },
  ] },
};

const fromPlans: Entry[] = lines.flatMap(({ slug, name }) => (plans[slug] ?? []).flatMap((t) => [
  { t: t.title, k: `${slugKeys[slug]} type difference compare option level package ${t.rows.map((r) => r[0]).join(' ')}`, a: `${t.intro} ${t.cols.length > 2 && t.rows.length < 5 ? t.rows.map((r) => `${r[0]}: ${r[1]}`).join(' ') : `The page compares ${t.rows.length} options side by side.`}`, h: `${href(slug)}#${t.id}`, l: 'See the comparison' },
  ...t.rows.map((r) => ({ t: r[0], k: `${slugKeys[slug]} ${t.title}`, a: r.slice(1).map((x, i) => (t.cols.length > 2 ? `${t.cols[i + 1]}: ${x}` : x)).join(' '), h: `${href(slug)}#${t.id}`, l: `Compare ${name.toLowerCase()}` })),
]));
const fromCompanies: Entry[] = [
  { t: 'Companies we work with', k: 'companies carriers insurers list which', a: `We work with ${companies.length} insurance companies and markets, including GEICO and Progressive for cars, SageSure and SafePoint for homes, and Blue Cross and Blue Shield of Texas and Ambetter for health.`, h: '/companies', l: 'See all companies' },
  ...companies.map((c) => ({ t: c.name, k: `company carrier ${c.also ?? ''}`, a: `Yes, we work with ${c.name} for ${c.lines.map((l) => groupName[l].toLowerCase()).join(' and ')}. ${c.text}`, h: `/companies#${c.id}`, l: 'About this company' })),
];
export const entries: Entry[] = [...general, ...fromPages, ...fromPlans, ...fromCompanies];
export const compare = lines.flatMap(({ slug }) => (plans[slug] ?? []).map((t) => t.title));
