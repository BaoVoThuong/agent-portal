/** Insurance companies and markets EPS places policies with. Review this list when an appointment starts or ends. */
export type Group = 'home' | 'flood' | 'landlord' | 'auto' | 'health' | 'extras' | 'life' | 'business';
export const groupName: Record<Group, string> = {
  health: 'Health', home: 'Home', flood: 'Flood', landlord: 'Rental property', auto: 'Auto', extras: 'Dental and vision', life: 'Life', business: 'Business',
};
export interface Company { id: string; name: string; also?: string; /** File name in src/assets/carriers, without extension. No file: the name shows in type. */ logo?: string; lines: Group[]; text: string; plans?: string; site?: string }

export const companies: Company[] = [
  { id: 'geico', logo: 'geico', name: 'GEICO', lines: ['auto'], text: 'A national car insurer.', site: 'https://www.geico.com' },
  { id: 'progressive', logo: 'progressive', name: 'Progressive', lines: ['auto', 'business'], text: 'A national insurer for cars and work vehicles. We also place renters insurance with them.', site: 'https://www.progressive.com' },
  { id: 'national-general', logo: 'national-general', name: 'National General', lines: ['auto'], text: 'A car insurance brand owned by Allstate.', site: 'https://nationalgeneral.com' },
  { id: 'allstate', logo: 'allstate', name: 'Allstate', lines: ['auto', 'home'], text: 'A national insurer for cars and homes.', site: 'https://www.allstate.com' },
  { id: 'clearcover', logo: 'clearcover', name: 'Clearcover', lines: ['auto'], text: 'Car insurance managed mostly online.', site: 'https://clearcover.com' },
  { id: 'sagesure', logo: 'sagesure', name: 'SageSure', lines: ['home', 'landlord'], text: 'Manages home and rental property policies for several insurers. Your policy names the insurer that backs it.', site: 'https://sagesure.com' },
  { id: 'american-risk', logo: 'ari', name: 'American Risk', also: 'ARI', lines: ['home', 'landlord'], text: 'A Houston-based insurer for homes and rental property.', site: 'https://americanriskins.com' },
  { id: 'safepoint', logo: 'safepoint', name: 'SafePoint', lines: ['home', 'landlord'], text: 'A home insurer that focuses on coastal states.' },
  { id: 'orion180', logo: 'orion180', name: 'Orion180', lines: ['home'], text: 'Home policies that let you adjust deductibles and coverage. Its Texas home policy is surplus lines, so the state guaranty fund does not back it. Ask us what that means for you.', site: 'https://orion180.com' },
  { id: 'wellington', logo: 'wellington', name: 'Wellington', lines: ['home', 'landlord'], text: 'A Fort Worth agency that runs Texas home programs for partner insurers.', site: 'https://wellingtoninsgroup.com' },
  { id: 'homeowners-of-america', logo: 'homeowners-of-america', name: 'Homeowners of America', also: 'HOA', lines: ['home'], text: 'A Texas home insurer.' },
  { id: 'wright-flood', logo: 'wright-flood', name: 'Wright Flood', lines: ['flood'], text: 'Flood insurance, bought separately from your home policy.', site: 'https://wrightflood.com' },
  { id: 'steadily', logo: 'steadily', name: 'Steadily', lines: ['landlord'], text: 'Landlord insurance for houses and units you rent out. Flood is not included in its standard policies.', site: 'https://www.steadily.com' },
  { id: 'blue-cross', logo: 'bluecross-blueshield', name: 'Blue Cross and Blue Shield of Texas', also: 'BCBS BCBSTX', lines: ['health'], text: 'Marketplace plans for individuals and families.', plans: 'MyBlue Health, Blue Advantage HMO' },
  { id: 'ambetter', logo: 'ambetter', name: 'Ambetter', also: 'Superior', lines: ['health'], text: 'Marketplace plans, offered in Texas by Superior HealthPlan.', plans: 'Focused, Clarity, Standard, Elite, Everyday', site: 'https://www.ambetterhealth.com/en/tx/health-plans.html' },
  { id: 'community-health-choice', logo: 'community-health-choice', name: 'Community Health Choice', also: 'CHC', lines: ['health'], text: 'A Houston-based nonprofit health plan.', plans: 'Community Select, Community Premier, Community Ultra Select', site: 'https://www.communityhealthchoice.org' },
  { id: 'oscar', logo: 'oscar', name: 'Oscar', lines: ['health'], text: 'Marketplace plans for individuals and families.', plans: 'Bronze Classic, Bronze Elite, Silver Simple, Gold Classic', site: 'https://hioscar.com' },
  { id: 'unitedhealthcare', logo: 'unitedhealthcare', name: 'UnitedHealthcare', also: 'UHC United Healthcare', lines: ['health'], text: 'Marketplace plans, including some built around Kelsey-Seybold or Sanitas clinics.', plans: 'Standard, Copay Focus, Kelsey-Seybold, Sanitas' },
  { id: 'wellpoint', logo: 'wellpoint', name: 'Wellpoint', lines: ['health'], text: 'Marketplace plans from an affiliate of Elevance Health.', plans: 'Essential', site: 'https://www.wellpoint.com' },
  { id: 'harbor-health', logo: 'harbor-health', name: 'Harbor Health', lines: ['health'], text: 'Marketplace plans built around its own clinics. New to the Houston area for 2027.' },
  { id: 'imperial', logo: 'imperial', name: 'Imperial', lines: ['health'], text: 'Marketplace plans for individuals and families.' },
  { id: 'christus', logo: 'christus-health', name: 'CHRISTUS Health Plan', lines: ['health'], text: 'Marketplace plans in parts of Texas, from the CHRISTUS hospital system.', site: 'https://www.christushealth.org' },
  { id: 'ameritas', logo: 'ameritas', name: 'Ameritas', lines: ['extras'], text: 'Dental and vision plans you can buy without a health plan.', site: 'https://myplan.ameritas.com' },
  { id: 'manhattanlife', logo: 'manhattanlife', name: 'ManhattanLife', lines: ['extras'], text: 'Dental, vision and other supplemental plans.', site: 'https://manhattanlife.com' },
  { id: 'national-life', logo: 'national-life-group', name: 'National Life Group', lines: ['life'], text: 'Term and permanent life insurance.', site: 'https://www.nationallife.com' },
  { id: 'corebridge', logo: 'corebridge', name: 'Corebridge Financial', also: 'AIG', lines: ['life'], text: 'A Houston-based life insurer, formerly AIG Life & Retirement.', site: 'https://www.corebridgefinancial.com' },
  { id: 'the-hartford', logo: 'the-hartford', name: 'The Hartford', lines: ['business'], text: 'Liability, business owner\'s policies and workers\' compensation.', site: 'https://www.thehartford.com' },
  { id: 'hiscox', logo: 'hiscox', name: 'Hiscox', lines: ['business'], text: 'Liability coverage for small businesses.', site: 'https://www.hiscox.com' },
  { id: 'travelers', logo: 'travelers', name: 'Travelers', lines: ['business'], text: 'Liability, property and workers\' compensation for businesses.', site: 'https://www.travelers.com' },
  { id: 'attune', logo: 'attune', name: 'Attune', lines: ['business'], text: 'An online market that places small business policies with insurers such as Hiscox.', site: 'https://attuneinsurance.com' },
  { id: 'amtrust', logo: 'amtrust', name: 'AmTrust', lines: ['business'], text: 'Policies for small businesses.', site: 'https://amtrustfinancial.com' },
];

const bySlug: Record<string, Group[]> = {
  'homeowners-insurance': ['home', 'flood', 'landlord'], 'auto-insurance': ['auto'], 'health-insurances': ['health', 'extras'], 'life-insurances': ['life'], 'business-insurance': ['business'],
};
export const inGroup = (g: Group) => companies.filter((c) => c.lines.includes(g));
export const companiesFor = (slug: string) => companies.filter((c) => c.lines.some((l) => bySlug[slug]?.includes(l)));

/** Most-used first, from the agency's own records on December 27, 2026: property and casualty policies started in the last
 *  12 months, and health members on 2026 statements. Life, dental and vision have no counts there, so they come last. */
const rank = ['ambetter', 'geico', 'community-health-choice', 'oscar', 'blue-cross', 'progressive', 'sagesure', 'safepoint', 'unitedhealthcare', 'american-risk', 'christus', 'orion180', 'wellpoint', 'wellington', 'attune', 'wright-flood', 'homeowners-of-america', 'hiscox', 'harbor-health', 'imperial', 'the-hartford', 'steadily', 'clearcover', 'national-general', 'travelers', 'allstate', 'amtrust', 'national-life', 'corebridge', 'ameritas', 'manhattanlife'];
const place = (c: Company) => { const i = rank.indexOf(c.id); return i < 0 ? rank.length : i; };
export const ranked = [...companies].sort((a, b) => place(a) - place(b));
