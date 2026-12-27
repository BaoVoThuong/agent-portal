/** Companies with a plan gallery at /plans/<key>. Key = name in benefits.json, value = id in companies.ts.
 *  Each plan needs its image in src/assets/plans/<plan id>.jpg. */
export const planPages: Record<string, string> = {
  ambetter: 'ambetter', bcbstx: 'blue-cross', chc: 'community-health-choice', harbor: 'harbor-health', imperial: 'imperial',
  oscar: 'oscar', uhc: 'unitedhealthcare', wellpoint: 'wellpoint',
};
export const planHref = (companyId: string) => {
  const key = Object.keys(planPages).find((k) => planPages[k] === companyId);
  return key ? `/plans/${key}` : undefined;
};
