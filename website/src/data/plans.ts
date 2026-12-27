/** Plan types for each kind of insurance. One table per topic; first column is the name. */
export interface Table { id: string; title: string; intro: string; cols: string[]; rows: string[][]; note?: string }

export const plans: Record<string, Table[]> = {
  'homeowners-insurance': [
    { id: 'policies', title: 'Which policy fits how you live', intro: 'The right policy depends on whether you own, rent, or rent the place out.', cols: ['Policy', 'What it covers', 'Who it is for'], rows: [
      ['Homeowners', 'The house for most causes of damage except those the policy lists, your belongings for named causes, and your liability.', 'Owners who live in the house. Often called an HO-3.'],
      ['Broader homeowners', 'The house and your belongings for most causes of damage except those the policy lists.', 'Owners who want wider cover for belongings. Often called an HO-5.'],
      ['Condo', 'The inside of your unit, your belongings and your liability. The association\'s policy covers the building.', 'Condo and some townhome owners. Often called an HO-6.'],
      ['Renters', 'Your belongings, your liability, and a place to stay if the home becomes unlivable. Not the building.', 'Anyone renting a house or apartment.'],
      ['Landlord', 'The house you rent out, and often lost rent after a covered loss. Not your tenant\'s belongings.', 'Owners of rental homes. Also called dwelling fire.'],
      ['Flood', 'Flood damage to the building and, if you add it, what is inside. The federal program goes up to $250,000 for a home and $100,000 for contents.', 'Any home, including those outside mapped flood zones. Private flood policies may offer other limits.'],
    ], note: 'Forms differ from company to company. The policy itself decides what is covered.' },
    { id: 'add-ons', title: 'Add-ons worth asking about', intro: 'These are often left off a basic policy. Ask for the price of each.', cols: ['Add-on', 'What it does'], rows: [
      ['Water backup', 'Helps when a drain, sewer line or sump pump backs up into the house.'],
      ['Slab and foundation leaks', 'Helps with damage from a plumbing leak under the house, up to a limit.'],
      ['Replacement cost on belongings', 'Pays what it costs to buy the item new, not what it was worth used.'],
      ['Building code costs', 'Helps pay for repairs that must meet newer building codes.'],
      ['Jewelry and valuables', 'Lists items by value, because a basic policy caps what it pays for them.'],
      ['Equipment breakdown', 'Helps when an air conditioner or appliance fails for an electrical or mechanical reason.'],
    ] },
  ],
  'auto-insurance': [
    { id: 'packages', title: 'Three common ways to set up a policy', intro: '"Full coverage" is not one product. It usually means liability, comprehensive and collision together.', cols: ['Setup', 'What it pays for', 'What it leaves out'], rows: [
      ['Liability only', 'Injuries and damage you cause to other people.', 'Repairs to your own car, whatever the cause.'],
      ['Liability and comprehensive', 'The above, plus theft, hail, flood, fire and hitting an animal.', 'Damage to your car when you hit another car or an object.'],
      ['Liability, comprehensive and collision', 'The above, plus your own car after a crash. Usually required with a loan or lease.', 'Injuries to you and your passengers, unless you keep personal injury protection or add medical payments.'],
    ], note: 'Texas policies include personal injury protection and uninsured driver coverage unless you reject them in writing. Check that yours were not rejected.' },
    { id: 'add-ons', title: 'Add-ons worth asking about', intro: 'Not every company offers every one.', cols: ['Add-on', 'What it does'], rows: [
      ['Rental car', 'Pays toward a rental while your car is being repaired after a covered loss.'],
      ['Roadside help', 'Towing, a jump start, a flat tire or a lockout.'],
      ['Loan or lease gap', 'If the car is totaled, can pay the difference between its value and what you still owe.'],
      ['Medical payments', 'Helps with medical bills after a crash, no matter who caused it.'],
      ['Rideshare', 'Fills gaps in your own policy while you drive for an app. Tell us if you do.'],
      ['Motorcycle and other vehicles', 'Usually a separate policy.'],
    ] },
  ],
  'health-insurances': [
    { id: 'metal-levels', title: 'Bronze, Silver, Gold or Platinum', intro: 'The metal is about how you and the plan split costs. It says nothing about the quality of care.', cols: ['Level', 'Plan pays, on average', 'Who it tends to suit'], rows: [
      ['Bronze', 'About 60%', 'Lower monthly bill, higher costs when you need care. For people who rarely see a doctor.'],
      ['Silver', 'About 70%', 'The middle. If your income qualifies for extra savings on deductibles and copays, you only get them with Silver.'],
      ['Gold', 'About 80%', 'Higher monthly bill, lower costs when you need care. For regular visits or prescriptions.'],
      ['Platinum', 'About 90%', 'Highest monthly bill, lowest costs when you need care. Not offered everywhere.'],
    ], note: 'These are averages across everyone in a plan, not what you will pay yourself.' },
    { id: 'networks', title: 'HMO, EPO or PPO', intro: 'This decides which doctors you can use. Tell us who you want to keep before you pick.', cols: ['Type', 'Doctors outside the network', 'Referral to see a specialist'], rows: [
      ['HMO', 'Usually not covered, except in an emergency.', 'Often needed from your main doctor.'],
      ['EPO', 'Not covered, except in an emergency.', 'Usually not needed.'],
      ['PPO', 'Often covered, but you pay more.', 'Not needed.'],
    ] },
    { id: 'medicare-supplement', title: 'Medicare supplement plans', intro: 'Each letter is standard. Plan G covers the same things whichever company sells it.', cols: ['Plan', 'What it covers', 'What it leaves to you'], rows: [
      ['Plan G', 'Nearly all the costs left after Original Medicare pays.', 'The yearly Part B deductible.'],
      ['Plan N', 'Most of the costs left after Original Medicare pays.', 'The Part B deductible, copays for some office and emergency visits, and extra charges from doctors who bill above Medicare\'s rate.'],
      ['High-deductible Plan G', 'The same as Plan G once you have paid the plan\'s own deductible.', 'That larger deductible first.'],
      ['Plans K and L', 'Hospital coinsurance in full. About half (K) or three quarters (L) of other costs, such as the Part A deductible and Part B coinsurance.', 'The rest, up to a yearly limit. After that the plan pays its share in full for the year.'],
    ], note: 'A supplement does not include prescription drugs. That is a separate Part D plan.' },
  ],
  'life-insurances': [
    { id: 'policies', title: 'Types of life insurance', intro: 'The right one depends on how long the need lasts and what you can keep paying.', cols: ['Type', 'How it works', 'What to watch'], rows: [
      ['Term', 'Covers a set number of years, such as 10, 20 or 30. No cash value.', 'Coverage ends with the term. Renewing later usually costs much more.'],
      ['Whole life', 'Lasts your lifetime. Fixed premium, with cash value that grows on a set schedule.', 'Costs much more than term for the same death benefit.'],
      ['Universal life', 'Lasts your lifetime if it stays funded. You can adjust premiums within limits.', 'Paying too little for years can cause the policy to lapse.'],
      ['Indexed universal life', 'Like universal life, with growth credited by formula from a market index.', 'Growth is capped and fees apply. Ask to see the guaranteed column, not only the illustrated one.'],
      ['Final expense', 'A small whole life policy meant for a funeral and last bills. Usually simple health questions.', 'Some policies pay only a limited amount if you die in the first years.'],
    ] },
  ],
  'tax-advantage-solutions': [
    { id: 'annuities', title: 'Types of annuities', intro: 'All are contracts with an insurance company. None are bank deposits.', cols: ['Type', 'How it works', 'What to watch'], rows: [
      ['Fixed', 'Earns a rate the company sets. Some lock the rate for several years.', 'Charges if you take money out early.'],
      ['Indexed', 'Growth is tied by formula to a market index, with a floor set by the contract.', 'Limits on growth, and long surrender periods.'],
      ['Income', 'You hand over a sum and receive payments, for a set time or for life.', 'It is hard or impossible to get the lump sum back.'],
    ] },
    { id: 'college', title: 'Ways families save for college', intro: 'A quick comparison so you know which questions to ask.', cols: ['Option', 'How it works', 'What to watch'], rows: [
      ['529 plan', 'An education savings account. Growth is free of federal tax when spent on qualified education costs.', 'Tax and a penalty may apply on growth used for something else. You can open one directly with a state plan.'],
      ['Cash-value life insurance', 'A life policy whose cash value you may borrow against for any use.', 'It is insurance first. Costs are higher, and loans reduce the death benefit.'],
    ], note: 'We do not give tax or legal advice. Ask your tax professional which one fits your return.' },
  ],
  'business-insurance': [
    { id: 'policies', title: 'Common business policies', intro: 'Most small businesses need two or three of these.', cols: ['Policy', 'What it covers', 'Who usually needs it'], rows: [
      ['General liability', 'Injuries to customers and damage to other people\'s property.', 'Nearly every business. Landlords and clients often ask for proof.'],
      ['Business owner\'s policy', 'General liability and business property in one package. Often called a BOP.', 'Shops, offices, salons and restaurants.'],
      ['Commercial property', 'Your building, equipment and stock.', 'Owners of a building or valuable equipment.'],
      ['Commercial auto', 'Vehicles used for work. A personal policy may not pay for a work trip.', 'Contractors, delivery, and anyone with company vehicles.'],
      ['Professional liability', 'Claims that your advice or service caused a financial loss.', 'Consultants, agents, designers and accountants.'],
      ['Workers\' compensation', 'Medical care and lost pay for employees hurt at work.', 'Texas does not require it of most private employers, but going without has legal risks.'],
    ] },
  ],
};
