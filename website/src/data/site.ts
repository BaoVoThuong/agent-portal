/** Company facts used across the site. Change them here only. */
export const site = {
  name: 'Excel Planning Solutions',
  phone: '(888) 899-6306',
  phoneHref: 'tel:+18888996306',
  email: 'connect@excelplannings.com',
  street: '10300 Westoffice Dr, Suite 108',
  city: 'Houston, TX 77042',
  mapHref: 'https://www.google.com/maps/search/?api=1&query=10300+Westoffice+Dr+Suite+108+Houston+TX+77042',
  claimsHours: 'Monday to Friday, 9am to 5pm Central',
  bookingHref: 'https://calendly.com/heritageplanningllc/30min',
  quoteFormHref: 'https://form.jotform.com/241297985986077',
  contactFormHref: 'https://form.jotform.com/241355536612050',
  portalHref: 'https://eps-portal.vercel.app/signin',
  adminHref: 'https://admin.excelplanningsolutions.com/dashboard',
  agentHref: 'https://agent.excelplanningsolutions.com/dashboard',
  social: [
    { label: 'Facebook', href: 'https://www.facebook.com/excelplanningsolution' },
    { label: 'TikTok', href: 'https://www.tiktok.com/@eps.onestopshop' },
    { label: 'YouTube', href: 'https://www.youtube.com/@eps.onestopshop' },
  ],
} as const;

/** Paths match the old site so existing links and search results keep working. */
export const lines = [
  { slug: 'health-insurances', name: 'Health insurance', href: '/insurance/health-insurances' },
  { slug: 'homeowners-insurance', name: 'Home insurance', href: '/insurance/homeowners-insurance' },
  { slug: 'auto-insurance', name: 'Auto insurance', href: '/insurance/auto-insurance' },
  { slug: 'life-insurances', name: 'Life insurance', href: '/insurance/life-insurances' },
  { slug: 'business-insurance', name: 'Business insurance', href: '/insurance/business-insurance' },
  { slug: 'tax-advantage-solutions', name: 'Retirement and college savings', href: '/insurance/tax-advantage-solutions' },
] as const;

/** Rounded down from the agency's records on December 27, 2026. */
export const proof = {
  clients: '3,000+',
  policies: '2,300+',
  households: '1,900+',
  /* home: home, rental, flood and renters policies; auto: car policies */
  home: '1,000+',
  auto: '1,200+',
  note: 'From our own client records, as of December 2026.',
} as const;
