/** Short content for the insurance pages: comparison grids, three facts and a few questions.
 *  Cells: true = covered, false = not covered, number = percent (drawn as a bar), text = a few words. */
export type Cell = boolean | string | number;
export interface Col { name: string; who: string; icon: string; /** Button above the grid. */ pick: string }
export interface Row { label: string; cells: Cell[] }
export interface Grid { id: string; tab: string; title: string; ask: string; cols: Col[]; rows: Row[]; note?: string }
export interface Glance { lead: string; grids: Grid[]; know: { big: string; text: string }[]; faqs: { q: string; a: string }[] }

export const glance: Record<string, Glance> = {
  'homeowners-insurance': {
    lead: 'Tell us how you live. We compare companies for you.',
    grids: [{
      id: 'policies', tab: 'Policy types', title: 'What each policy covers', ask: 'Which one is you?',
      cols: [
        { name: 'Homeowners', who: 'You live in it', icon: 'house', pick: 'I own a house' },
        { name: 'Condo', who: 'You own a unit', icon: 'store', pick: 'I own a condo' },
        { name: 'Renters', who: 'You rent from someone', icon: 'key-round', pick: 'I rent' },
        { name: 'Landlord', who: 'You rent it to others', icon: 'hand-heart', pick: 'I rent it out' },
      ],
      rows: [
        { label: 'The building', cells: [true, 'Inside your unit', false, true] },
        { label: 'Your belongings', cells: [true, true, true, 'Ask us'] },
        { label: 'Someone gets hurt at your place', cells: [true, true, true, 'Ask us'] },
        { label: 'Rent you lose after damage', cells: ['Not needed', 'Not needed', 'Not needed', 'Often'] },
        { label: 'A pipe that bursts', cells: ['Often', 'Often', 'Often', 'Often'] },
        { label: 'A drain or sewer backup', cells: ['Add-on', 'Add-on', 'Ask us', 'Ask us'] },
        { label: 'Flood', cells: ['Separate policy', 'Separate policy', 'Separate policy', 'Separate policy'] },
      ],
      note: 'Policies differ between companies. The policy itself decides what is covered.',
    }],
    know: [
      { big: '$7,000', text: 'What a 2% wind and hail deductible costs you on a $350,000 home.' },
      { big: '30 days', text: 'The usual wait before a new federal flood policy starts.' },
      { big: 'Rebuild cost', text: 'The number to insure. It is not what the home would sell for.' },
    ],
    faqs: [
      { q: 'Does home insurance cover flood?', a: 'Usually not. Flood is normally a separate policy, and homes outside the mapped flood zones flood too.' },
      { q: 'Is my roof covered?', a: 'Storm damage usually is, after the wind and hail deductible. Ask if the roof is paid at replacement cost or at its depreciated value.' },
      { q: 'Do I need an umbrella policy?', a: 'Not everyone does. It adds liability above your home policy. Worth a talk if you have a pool, a teen driver or savings to protect.' },
    ],
  },
  'auto-insurance': {
    lead: 'We compare car insurance companies for you.',
    grids: [{
      id: 'packages', tab: 'Policy setups', title: 'What each setup pays for', ask: 'What do you need?',
      cols: [
        { name: 'Liability only', who: 'Pays for other people', icon: 'shield', pick: 'The basics' },
        { name: 'Plus comprehensive', who: 'Adds storms and theft', icon: 'cloud-lightning', pick: 'Storms and theft too' },
        { name: 'Plus collision', who: 'Often called full coverage', icon: 'car', pick: 'I have a car loan' },
      ],
      rows: [
        { label: 'Harm you cause to others', cells: [true, true, true] },
        { label: 'Your car is stolen or burns', cells: [false, true, true] },
        { label: 'Hail or flood damages your car', cells: [false, true, true] },
        { label: 'You hit a deer', cells: [false, true, true] },
        { label: 'You hit a car, tree or pole', cells: [false, false, true] },
        { label: 'A driver with no insurance hits you', cells: ['Unless declined', 'Unless declined', 'Unless declined'] },
        { label: 'Your own medical bills', cells: ['Unless declined', 'Unless declined', 'Unless declined'] },
      ],
      note: 'In Texas, uninsured driver and personal injury coverage are included unless you decline them in writing. Check yours.',
    }],
    know: [
      { big: '30/60/25', text: 'The Texas minimum, in thousands: per injured person, per accident, and property damage.' },
      { big: 'Your loan', text: 'A lender will usually require comprehensive and collision.' },
      { big: 'Add-ons', text: 'Rental car, roadside help, loan gap and rideshare. Ask for the price of each.' },
    ],
    faqs: [
      { q: 'Collision or comprehensive, what is the difference?', a: 'Collision fixes your car after you hit something. Comprehensive pays for other damage, such as theft, fire, hail or hitting an animal.' },
      { q: 'Will you compare more than one company?', a: 'Yes. We compare several for you. We cannot promise any one of them will be cheaper.' },
      { q: 'Can I add a driver or a car later?', a: 'Yes. Call us when something changes, like a new car or a teen starting to drive.' },
    ],
  },
  'health-insurances': {
    lead: 'Find the plan that fits your household, doctors and budget.',
    grids: [
      {
        id: 'types', tab: 'Plan types', title: 'Start with the kind of plan', ask: 'Which one is you?',
        cols: [
          { name: 'Marketplace', who: 'You need full coverage', icon: 'stethoscope', pick: 'I need my own plan' },
          { name: 'Medicare supplement', who: 'You have Medicare', icon: 'hand-heart', pick: 'I am on Medicare' },
          { name: 'Dental and vision', who: 'Teeth and eyes', icon: 'smile', pick: 'Teeth and eyes' },
          { name: 'Short-term', who: 'You are between plans', icon: 'calendar-clock', pick: 'I am between jobs' },
        ],
        rows: [
          { label: 'Meets the health care law (ACA)', cells: [true, false, false, false] },
          { label: 'Help with the price, by income', cells: [true, false, false, false] },
          { label: 'Can turn you down for your health', cells: ['No', 'After 6 months', 'Ask us', 'Yes'] },
          { label: 'Prescriptions', cells: [true, 'Separate plan', false, 'Maybe not'] },
          { label: 'When to apply', cells: ['Open enrollment', 'Around age 65', 'Ask us', 'All year'] },
        ],
        note: 'Short-term plans may leave out conditions you already have, and pregnancy. Read the exclusions first.',
      },
      {
        id: 'metal-levels', tab: 'Bronze to Platinum', title: 'How you and the plan split the cost', ask: 'How often do you need care?',
        cols: [
          { name: 'Bronze', who: 'You rarely see a doctor', icon: 'shield', pick: 'Rarely' },
          { name: 'Silver', who: 'The middle', icon: 'shield', pick: 'Sometimes' },
          { name: 'Gold', who: 'Regular visits or prescriptions', icon: 'shield', pick: 'Regularly' },
          { name: 'Platinum', who: 'Not offered everywhere', icon: 'shield', pick: 'Very often' },
        ],
        rows: [
          { label: 'The plan pays, on average', cells: [60, 70, 80, 90] },
          { label: 'Your monthly bill', cells: ['Lower', 'Middle', 'Higher', 'Highest'] },
          { label: 'Your cost when you need care', cells: ['Higher', 'Middle', 'Lower', 'Lowest'] },
          { label: 'Extra savings, if your income qualifies', cells: [false, true, false, false] },
        ],
        note: 'Averages across everyone in a plan, not what you will pay yourself. The metal says nothing about quality of care.',
      },
      {
        id: 'networks', tab: 'HMO, EPO or PPO', title: 'Which doctors you can use', ask: 'Pick a type',
        cols: [
          { name: 'HMO', who: 'One main doctor', icon: 'stethoscope', pick: 'HMO' },
          { name: 'EPO', who: 'Network only', icon: 'stethoscope', pick: 'EPO' },
          { name: 'PPO', who: 'More choice', icon: 'stethoscope', pick: 'PPO' },
        ],
        rows: [
          { label: 'Doctors in the network', cells: [true, true, true] },
          { label: 'Doctors outside the network', cells: ['Usually not', false, 'You pay more'] },
          { label: 'Emergencies outside the network', cells: [true, true, true] },
          { label: 'Referral to see a specialist', cells: ['Often needed', 'Usually not', 'Not needed'] },
        ],
        note: 'Tell us which doctors you want to keep before you pick.',
      },
      {
        id: 'medicare-supplement', tab: 'Medicare supplement', title: 'What each letter pays after Medicare', ask: 'Pick a letter',
        cols: [
          { name: 'Plan G', who: 'Covers nearly everything', icon: 'hand-heart', pick: 'Plan G' },
          { name: 'Plan N', who: 'Small copays at visits', icon: 'hand-heart', pick: 'Plan N' },
          { name: 'High-deductible G', who: 'You pay a deductible first', icon: 'hand-heart', pick: 'High-deductible G' },
          { name: 'Plan K', who: 'Pays about half', icon: 'hand-heart', pick: 'Plan K' },
          { name: 'Plan L', who: 'Pays about three quarters', icon: 'hand-heart', pick: 'Plan L' },
        ],
        rows: [
          { label: 'Hospital coinsurance', cells: [true, true, 'After deductible', true, true] },
          { label: 'Part A deductible', cells: [true, true, 'After deductible', 50, 75] },
          { label: 'Part B coinsurance', cells: [true, 'Some copays', 'After deductible', 50, 75] },
          { label: 'Part B deductible', cells: [false, false, false, false, false] },
          { label: 'Prescription drugs', cells: [false, false, false, false, false] },
        ],
        note: 'Each letter covers the same things whichever company sells it. Prescriptions need a separate Part D plan.',
      },
    ],
    know: [
      { big: '60 days', text: 'The usual time to enroll after losing job coverage, moving, marriage or a baby.' },
      { big: '6 months', text: 'The best time to buy a Medicare supplement: once you are 65 with Part B.' },
      { big: 'Silver', text: 'The only level with extra savings on deductibles and copays, if your income qualifies.' },
    ],
    faqs: [
      { q: 'Will I get help paying?', a: 'It depends on your income and household size. We look at your numbers first and tell you what to expect.' },
      { q: 'Is short-term medical the same as a marketplace plan?', a: 'No. It is temporary, it can turn you down for your health, and it may leave out conditions you already have.' },
      { q: 'Can I buy dental and vision on their own?', a: 'Yes. Ask about waiting periods for major dental work and the most the plan pays in a year.' },
    ],
  },
  'life-insurances': {
    lead: 'Money for your family when they need it most.',
    grids: [{
      id: 'policies', tab: 'Policy types', title: 'Five types, side by side', ask: 'What matters most to you?',
      cols: [
        { name: 'Term', who: 'A set number of years', icon: 'hourglass', pick: 'Cover certain years' },
        { name: 'Whole life', who: 'For life, fixed price', icon: 'infinity', pick: 'For life, fixed price' },
        { name: 'Universal', who: 'For life, flexible price', icon: 'coins', pick: 'For life, flexible price' },
        { name: 'Indexed universal', who: 'Growth follows an index', icon: 'trending-up', pick: 'Growth from an index' },
        { name: 'Final expense', who: 'Funeral and last bills', icon: 'hand-heart', pick: 'Funeral costs' },
      ],
      rows: [
        { label: 'Pays your family when you die', cells: ['During the term', true, 'While funded', 'While funded', true] },
        { label: 'Lasts your whole life', cells: [false, true, 'If funded', 'If funded', true] },
        { label: 'Builds cash value', cells: [false, true, true, true, 'Ask us'] },
        { label: 'Monthly price', cells: ['Usually fixed', 'Fixed', 'Adjustable', 'Adjustable', 'Ask us'] },
        { label: 'Watch out for', cells: ['It ends', 'Costs much more', 'It can lapse', 'Caps and fees', 'Limited early payout'] },
      ],
      note: 'Loans and withdrawals lower the death benefit. For indexed policies, ask to see the guaranteed column.',
    }],
    know: [
      { big: '10, 20, 30', text: 'Common lengths of a term policy, in years. Renewing later usually costs much more.' },
      { big: 'You choose', text: 'You name who gets the money, and you can usually change it later.' },
      { big: '30 minutes', text: 'One call to work out how much your family would need.' },
    ],
    faqs: [
      { q: 'Term or permanent?', a: 'Term costs less at first and covers a set period. Permanent lasts your lifetime, and most policies build cash value.' },
      { q: 'How much do I need?', a: 'It depends on your income, your debts and who relies on you. We go through it with you.' },
      { q: 'Will I need a medical exam?', a: 'Some policies ask for one and some do not. It depends on the company and the policy.' },
    ],
  },
  'tax-advantage-solutions': {
    lead: 'Retirement, college, your mortgage. Let us talk it through.',
    grids: [
      {
        id: 'annuities', tab: 'Retirement income', title: 'Three kinds of annuity', ask: 'What do you want?',
        cols: [
          { name: 'Fixed', who: 'A rate the company sets', icon: 'coins', pick: 'A set rate' },
          { name: 'Indexed', who: 'Growth follows an index', icon: 'trending-up', pick: 'Growth from an index' },
          { name: 'Income', who: 'A sum becomes payments', icon: 'piggy-bank', pick: 'Regular payments' },
        ],
        rows: [
          { label: 'How it grows', cells: ['Set rate', 'Index, with limits', 'Pays you instead'] },
          { label: 'Payments for life', cells: ['Ask us', 'Ask us', 'If you choose'] },
          { label: 'Taking money out early', cells: ['Charges', 'Charges for years', 'Hard or impossible'] },
          { label: 'FDIC insured', cells: [false, false, false] },
        ],
        note: 'Guarantees depend on the company that issues the contract. We do not give tax or legal advice.',
      },
      {
        id: 'college', tab: 'College savings', title: 'Two ways to save for college', ask: 'Pick one',
        cols: [
          { name: '529 plan', who: 'Only for education', icon: 'graduation-cap', pick: '529 plan' },
          { name: 'Cash-value life insurance', who: 'Insurance first, savings second', icon: 'infinity', pick: 'Life insurance' },
        ],
        rows: [
          { label: 'Growth free of federal tax', cells: ['For school costs', 'Ask us'] },
          { label: 'Use it for something else', cells: ['Tax and penalty', 'By borrowing'] },
          { label: 'Pays your family if you die', cells: [false, true] },
          { label: 'Open it without an agent', cells: [true, false] },
        ],
        note: 'We do not give tax or legal advice. Ask your tax professional which one fits your return.',
      },
    ],
    know: [
      { big: 'Tax later', text: 'Annuity growth is not taxed each year. Tax can be due when you withdraw.' },
      { big: 'Your home', text: 'Life insurance sized to your home loan can help your family keep the house.' },
      { big: 'In writing', text: 'Ask to see what is guaranteed, what is not, and every fee.' },
    ],
    faqs: [
      { q: 'Is this tax or legal advice?', a: 'No. We explain how the products work. For your own taxes, talk to a tax professional.' },
      { q: 'What happens on the call?', a: 'You tell us your goals. We explain the options that might fit. You decide what to do next.' },
      { q: 'Are returns guaranteed?', a: 'It depends on the product. Some annuities guarantee a rate for a set time and others do not.' },
    ],
  },
  'business-insurance': {
    lead: 'Tell us what your business does. We find the policies it needs.',
    grids: [{
      id: 'policies', tab: 'Policy types', title: 'Which policy pays for what', ask: 'What is closest to you?',
      cols: [
        { name: 'General liability', who: 'Nearly every business', icon: 'file-check', pick: 'I need proof for a lease' },
        { name: 'Business owner\'s policy', who: 'Shops, offices, restaurants', icon: 'store', pick: 'I run a shop or office' },
        { name: 'Property', who: 'You own a building', icon: 'house', pick: 'I own the building' },
        { name: 'Commercial auto', who: 'You drive for work', icon: 'truck', pick: 'We drive for work' },
        { name: 'Professional liability', who: 'You give advice', icon: 'shield-alert', pick: 'I give advice' },
        { name: 'Workers\' compensation', who: 'You have employees', icon: 'heart-pulse', pick: 'I have employees' },
      ],
      rows: [
        { label: 'A customer is hurt', cells: [true, true, false, false, false, false] },
        { label: 'Your building, stock or tools', cells: [false, true, true, false, false, false] },
        { label: 'A crash in a work vehicle', cells: [false, false, false, true, false, false] },
        { label: 'A client says your advice cost them money', cells: [false, false, false, false, true, false] },
        { label: 'An employee is hurt at work', cells: [false, false, false, false, false, true] },
      ],
      note: 'Flood is normally a separate policy. The policy itself decides what is covered.',
    }],
    know: [
      { big: '2 or 3', text: 'How many of these policies most small businesses need.' },
      { big: 'Certificate', text: 'Landlords and clients often ask for one before you can start.' },
      { big: 'Optional', text: 'Texas does not require most private employers to carry workers\' compensation. Going without has legal risks.' },
    ],
    faqs: [
      { q: 'I work from home. Am I covered?', a: 'Your home policy usually covers a business only in a small way, if at all. Tell us what you do and what equipment you keep.' },
      { q: 'What if employees drive their own cars for work?', a: 'That needs its own coverage. Tell us when you ask for a quote.' },
      { q: 'How fast can I get a certificate?', a: 'It depends on the company and the type of work. Tell us your deadline when you call.' },
    ],
  },
};
