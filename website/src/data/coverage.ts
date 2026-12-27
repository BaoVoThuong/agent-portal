export type PhotoKey = 'home' | 'auto' | 'health' | 'life' | 'retirement';

export interface Coverage { name: string; pays: string; ask?: string }
export interface Faq { q: string; a: string }
export interface LineContent {
  metaTitle: string;
  metaDescription: string;
  title: string;
  lead: string;
  photo?: PhotoKey;
  photoAlt?: string;
  coveragesTitle: string;
  coveragesIntro: string;
  coverages: Coverage[];
  readyTitle: string;
  ready: string[];
  faqs: Faq[];
  /** Tax page: main action is booking a call, no quote form. */
  bookingOnly?: boolean;
  bandTitle?: string;
  bandText?: string;
}

export const coverage: Record<string, LineContent> = {
  'homeowners-insurance': {
    metaTitle: 'Home insurance in Houston, TX',
    metaDescription: 'Home insurance from a Houston agency. We look at your home, your belongings and your rebuild cost, then compare companies. Get a quote.',
    title: 'Home insurance',
    lead: 'We look at your home and what it would cost to rebuild, then compare companies for you.',
    photo: 'home',
    photoAlt: 'White two-story house with a wide porch and green lawn',
    coveragesTitle: 'What a home policy can include',
    coveragesIntro: 'Pick one to see how it works.',
    coverages: [
      {
        name: 'Wind, hail and your roof',
        pays: 'Storm damage to the house and roof. Many Texas policies have a separate wind and hail deductible, often a percentage of the home\'s insured value.',
        ask: 'Example: with a 2% deductible, a home insured for $350,000 means $7,000 out of pocket. Also ask if the roof is paid at replacement cost or at its depreciated value.',
      },
      {
        name: 'Water damage',
        pays: 'A pipe that bursts suddenly is often covered. Slab leaks, slow hidden leaks and sewer backups usually need added coverage.',
        ask: 'Ask which of these your policy includes. Water left alone can lead to mold and structural problems.',
      },
      {
        name: 'Flood',
        pays: 'Flood is normally not part of a standard homeowners policy. It is usually a separate policy.',
        ask: 'Homes outside the mapped flood zones flood too. New federal flood policies usually start after a 30-day wait, so do not wait for a named storm.',
      },
      {
        name: 'Your house and belongings',
        pays: 'Repairs or rebuilding after a covered loss, the cost of replacing what was inside, and your liability if someone is hurt on your property.',
        ask: 'Rebuild cost is not the same as market value. Ask which one your policy is based on.',
      },
      {
        name: 'Umbrella liability',
        pays: 'Extra liability protection that sits on top of the liability limit in your home policy.',
        ask: 'Worth a conversation if you own a pool, have a teen driver or have savings to protect.',
      },
    ],
    readyTitle: 'Have these ready for a quote',
    ready: [
      'The address and the year the home was built',
      'Square footage, roof type and the year the roof was last replaced',
      'Any updates to the roof, wiring, plumbing or heating',
      'Your current policy, if you have one',
      'Your mortgage company name, if you have a loan',
    ],
    faqs: [
      { q: 'Does home insurance cover flood?', a: 'Usually not. Flood is normally covered by a separate policy. Bring it up when you ask for a quote and your agent will go over your options.' },
      { q: 'What is rebuild cost?', a: 'It is what it would cost to build your home again with today\'s labor and materials. It can be higher or lower than what the home would sell for.' },
      { q: 'Do I need an umbrella policy?', a: 'Not everyone does. It adds liability protection above your home policy limit. Your agent can help you decide if it fits your situation.' },
      { q: 'Can you compare more than one company?', a: 'Yes. We work with several home companies, so we can compare options instead of showing you one.' },
    ],
    bandTitle: 'Know your storm coverage before the storm',
    bandText: 'Send us your current policy details and an agent will go over deductibles, roof and flood with you.',
  },

  'auto-insurance': {
    metaTitle: 'Auto insurance in Houston, TX',
    metaDescription: 'Compare auto insurance from several companies with a Houston agent. Liability, collision, comprehensive and uninsured driver coverage explained. Get a quote.',
    title: 'Auto insurance',
    lead: 'We compare several car insurance companies for you. Your agent helps you pick the coverage that fits how you drive and what you can afford.',
    photo: 'auto',
    photoAlt: 'Driver with both hands on the wheel on a city highway at sunset',
    coveragesTitle: 'The coverages we go over',
    coveragesIntro: 'Here is what each part of an auto policy does.',
    coverages: [
      {
        name: 'Liability',
        pays: 'Injuries you cause to other people and damage you cause to their property, including repair or replacement of their vehicle. It protects you from paying those bills yourself.',
        ask: 'Texas requires at least 30/60/25: $30,000 per injured person, $60,000 per accident and $25,000 for property damage. A serious crash can cost far more.',
      },
      {
        name: 'Uninsured and underinsured driver',
        pays: 'Helps when the other driver has no insurance, or too little to cover what they caused.',
        ask: 'Texas insurers must offer this, and you decline it in writing. Ask for the price with and without it.',
      },
      {
        name: 'Personal injury protection',
        pays: 'Medical bills and some lost income for you and your passengers, no matter who caused the crash.',
        ask: 'Texas insurers must offer this too. Check that it was not declined on your current policy.',
      },
      {
        name: 'Comprehensive',
        pays: 'Damage to your vehicle that is not a crash with another vehicle: fire, theft, vandalism, hail, floods and storms, and hitting a deer.',
        ask: 'This is the part that pays when a car floods in a storm. Liability alone does not.',
      },
      {
        name: 'Collision',
        pays: 'Repairs to your own vehicle if you hit another car, a tree or any other object.',
        ask: 'Ask how the price changes with a higher or lower deductible. If you have a car loan, your lender will usually require this.',
      },
    ],
    readyTitle: 'Have these ready for a quote',
    ready: [
      'Driver\'s license numbers for everyone who drives',
      'Vehicle year, make and model, or the VIN',
      'Your current policy, if you have one',
      'Where the vehicles are parked overnight',
      'Accidents or tickets in the last few years',
      'Your lender, if a car is financed',
    ],
    faqs: [
      { q: 'What is the difference between collision and comprehensive?', a: 'Collision pays to fix your vehicle after you hit something. Comprehensive pays for other damage, such as theft, fire, hail or hitting an animal.' },
      { q: 'Why does an uninsured driver matter?', a: 'If someone with no insurance hits you, you could be left covering the damage. Uninsured and underinsured coverage is meant for that case.' },
      { q: 'Will you compare more than one company?', a: 'Yes. We work with several auto companies and compare them for you. We cannot promise any one of them will be cheaper for you.' },
      { q: 'Can I add a driver or a vehicle later?', a: 'Yes. Call us when something changes, like a new car or a teen starting to drive.' },
    ],
    bandTitle: 'See what the right limits would cost',
    bandText: 'Tell us who drives and what you drive. An agent will compare companies and explain the differences.',
  },

  'health-insurances': {
    metaTitle: 'Health insurance in Houston, TX',
    metaDescription: 'ACA marketplace plans, short-term medical, dental and vision, and Medicare supplement plans. Talk to a Houston agent and compare companies. Get a quote.',
    title: 'Health insurance',
    lead: 'We help you find the plan that fits your household, your doctors and your budget.',
    photo: 'health',
    photoAlt: 'Mother on a sofa with two small children, looking at a tablet',
    coveragesTitle: 'Plan types we can help with',
    coveragesIntro: 'Pick the one closest to your situation. We can explain the rest.',
    coverages: [
      {
        name: 'ACA marketplace plans',
        pays: 'Plans that meet the standards of the Affordable Care Act and cover essential health benefits.',
        ask: 'Some people get help paying premiums. Whether you qualify depends on your income and household, so we look at your numbers first. You can enroll during open enrollment, or after a change such as losing job coverage, moving, marriage or a new baby. You usually have 60 days to act.',
      },
      {
        name: 'Medicare supplement',
        pays: 'Also called Medigap. It helps with costs Original Medicare does not pay, such as copayments, coinsurance and deductibles.',
        ask: 'The best time to buy is the six months that start when you are 65 or older and have Part B. After that, companies can usually ask about your health and may turn you down.',
      },
      {
        name: 'Dental and vision',
        pays: 'Dental plans can cover checkups, cleanings, basic work and major services. Vision plans can cover yearly eye exams, glasses and contacts.',
        ask: 'Ask about waiting periods for major dental work and the most the plan pays in a year.',
      },
      {
        name: 'Short-term medical',
        pays: 'Temporary coverage for a limited time, for example between jobs or between long-term plans. You can apply year-round, and next-day start dates may be available.',
        ask: 'These are not ACA plans. They can turn you down for your health and may leave out pre-existing conditions, prescriptions or pregnancy. Read the exclusions first.',
      },
    ],
    readyTitle: 'Have these ready for a quote',
    ready: [
      'Everyone who needs coverage, with birth dates',
      'Your estimated household income for the year',
      'Doctors and prescriptions you want to keep, if any',
      'Your current plan, if you have one',
      'For Medicare supplement: the start dates on your Medicare card',
    ],
    faqs: [
      { q: 'Will I get help paying for an ACA plan?', a: 'It depends on your income and the size of your household. We can look at your situation and tell you what to expect.' },
      { q: 'Is short-term medical the same as an ACA plan?', a: 'No. It is temporary coverage and it works differently. Ask us what is and is not covered before you decide.' },
      { q: 'What does a Medicare supplement pay?', a: 'It helps with costs Original Medicare leaves behind, such as copayments, coinsurance and deductibles.' },
      { q: 'Can I buy dental and vision on their own?', a: 'Yes. They can be separate plans from your medical coverage.' },
    ],
    bandTitle: 'Find the plan that fits your doctors and budget',
    bandText: 'Tell us who needs coverage. An agent will start with your numbers and compare plans.',
  },

  'life-insurances': {
    metaTitle: 'Life insurance in Houston, TX',
    metaDescription: 'Term and permanent life insurance from a Houston agency. Compare companies and choose a policy that fits your family. Get a quote.',
    title: 'Life insurance',
    lead: 'Life insurance pays your family a lump sum after your death. They can use it for everyday bills, debts and final expenses.',
    photo: 'life',
    photoAlt: 'Parents holding their baby in a field at sunset',
    coveragesTitle: 'Two main types',
    coveragesIntro: 'Most policies are one of these. We help you compare them.',
    coverages: [
      {
        name: 'Term life',
        pays: 'Covers you for a set number of years. Most term policies keep the same premium for the whole term. If you die during the term, your beneficiaries get the death benefit.',
        ask: 'Ask what happens when the term ends, and whether you can renew or convert.',
      },
      {
        name: 'Permanent life',
        pays: 'Coverage that lasts your whole life. It pays a death benefit, and most policies build cash value you can borrow against or withdraw from.',
        ask: 'Loans and withdrawals can lower the death benefit. Ask how that works on the policy you are looking at.',
      },
    ],
    readyTitle: 'Have these ready for a quote',
    ready: [
      'Your date of birth and general health',
      'Who you want as beneficiaries',
      'Roughly how much your family would need to cover bills and debts',
      'Any life insurance you already have',
    ],
    faqs: [
      { q: 'How do I choose between term and permanent?', a: 'Term costs less at first and covers a set period. Permanent lasts your lifetime and builds cash value. A short call usually makes the choice clearer.' },
      { q: 'Who gets the money?', a: 'The beneficiaries you name on the policy. You can usually change them later.' },
      { q: 'How much coverage do I need?', a: 'It depends on your income, debts and who relies on you. We go through it with you, and there is no set rule.' },
      { q: 'Will I need a medical exam?', a: 'Some policies ask for one and some do not. It depends on the company and the policy.' },
    ],
    bandTitle: 'Work out how much your family would need',
    bandText: 'Fill in the quote form, or book a 30-minute call and go through it with an agent.',
  },

  'tax-advantage-solutions': {
    metaTitle: 'Retirement and college savings',
    metaDescription: 'Talk to a Houston agent about retirement saving, college funding, mortgage protection and annuities. Book a call.',
    title: 'Retirement and college savings',
    lead: 'Retirement, college, your mortgage. Book a call and we will talk through where you stand.',
    photo: 'retirement',
    photoAlt: 'Older man kissing his wife on the cheek at the beach',
    bookingOnly: true,
    coveragesTitle: 'What we can talk through',
    coveragesIntro: 'We do not give tax or legal advice. Ask your tax professional about your own return.',
    coverages: [
      {
        name: 'Retirement income',
        pays: 'Annuities and life insurance that can turn savings into income later. Starting early gives savings more time to grow.',
        ask: 'Ask how much of the money you could reach in an emergency, and what it would cost you.',
      },
      {
        name: 'College funding',
        pays: 'Ways to save for a child\'s education expenses over time.',
        ask: 'Ask how each option is taxed and how it may affect financial aid.',
      },
      {
        name: 'Mortgage protection',
        pays: 'Life insurance sized to your home loan, so your family has money to keep the house.',
        ask: 'Ask who receives the money, and whether the amount drops as the loan gets smaller.',
      },
      {
        name: 'Annuities',
        pays: 'An insurance contract that can turn savings into income, including income for life if you choose that option. Growth is tax-deferred until you take money out.',
        ask: 'Ask about fees, surrender charges, and taxes or penalties on early withdrawals. Annuities are not bank deposits and are not FDIC insured. Guarantees depend on the company that issues them.',
      },
      {
        name: 'Tax-deferred growth',
        pays: 'Annuities and cash-value life insurance can grow without yearly tax on the gains. Tax can be due when you take money out, under each product\'s rules.',
        ask: 'Ask what a withdrawal would cost you. How it fits your own return is a question for your tax professional.',
      },
    ],
    readyTitle: 'Helpful to bring to the call',
    ready: [
      'Your age and when you hope to retire',
      'What you already save, and where',
      'Children and their ages, if saving for college',
      'Your mortgage balance, if you want to talk about protection',
    ],
    faqs: [
      { q: 'Is this tax or legal advice?', a: 'No. We explain how the products work. For advice on your own taxes, talk to a tax professional.' },
      { q: 'Who is this for?', a: 'Families saving for retirement or college, homeowners with a mortgage, and business owners looking at their options.' },
      { q: 'What happens on the call?', a: 'You tell us your goals. We explain the options that might fit and answer your questions. You decide what to do next.' },
      { q: 'Are returns guaranteed?', a: 'It depends on the product. Some annuities guarantee a rate for a set time and others do not. Ask to see in writing what is guaranteed and what is not.' },
    ],
    bandTitle: 'Talk it through with an agent',
    bandText: 'Book a 30-minute call and tell us what you are saving for.',
  },

  'business-insurance': {
    photo: 'advisor',
    photoAlt: 'Two women talking across a desk with a laptop and notes',
    metaTitle: 'Business insurance in Houston, TX',
    metaDescription: 'General liability, business owner\'s policies, commercial auto and property for Houston small businesses. Compare companies with a local agent.',
    title: 'Business insurance',
    lead: 'Tell us what your business does. We will find the policies it needs.',
    coveragesTitle: 'What owners ask us about most',
    coveragesIntro: 'Start with what a lease, a client or a lender is asking you for.',
    coverages: [
      { name: 'Proof of insurance', pays: 'Landlords, general contractors and clients often ask for a certificate before you can start.', ask: 'Send us the insurance section of your lease or contract. It lists the limits you need.' },
      { name: 'Property and equipment', pays: 'Your building, tools, equipment and stock after a covered loss such as fire or theft.', ask: 'Ask about the wind and hail deductible, and remember that flood is normally separate.' },
      { name: 'Work vehicles', pays: 'Cars, vans and trucks used for the business.', ask: 'Tell us if employees drive their own cars for work. That needs its own coverage.' },
    ],
    readyTitle: 'Have these ready for a quote',
    ready: ['What your business does and when it started', 'Yearly sales and payroll, roughly', 'The address, and whether you own or lease', 'Vehicles used for work', 'Any contract that lists required limits', 'Claims in the last few years'],
    faqs: [
      { q: 'I work from home. Does my home policy cover the business?', a: 'Usually only in a small way, if at all. Tell us what you do and what equipment you keep at home.' },
      { q: 'Do I need workers\' compensation in Texas?', a: 'Texas does not require it of most private employers. Some contracts do, and going without it has legal risks. Ask before you decide.' },
      { q: 'How fast can I get a certificate?', a: 'It depends on the company and the type of work. Tell us your deadline when you call.' },
    ],
    bandTitle: 'Get your business covered',
    bandText: 'Tell us what you do and what your contract asks for. An agent will compare companies.',
  },
};
