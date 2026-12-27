/**
 * Where the website's own forms send a request: one database function, submit_website_request
 * (Agent Portal rollout 2026-12-28-website-requests.sql, not run yet).
 * This is the public browser key. It can call that function and cannot read or write any table.
 */
/**
 * The site's own forms are on only while developing. The published site keeps Jotform until the database function above
 * exists in production. To switch: set this to true and update connect-src and frame-src in vercel.json.
 */
export const ownForms: boolean = import.meta.env.DEV;

export const requestApi = {
  url: 'https://cxdgupxfhvtsitmcmpiw.supabase.co/rest/v1/rpc/submit_website_request',
  key: 'sb_publishable_cqsLpQVR7f_Ettp5N1tOAw_iDTxtwAW',
};

export const consent = {
  text: 'I agree to receive marketing and customer service calls and text messages from Excel Planning Solutions. Consent is not a condition of purchase. Msg/data rates may apply. Msg frequency varies. Reply STOP to unsubscribe.',
  privacy: 'https://www.excelplanningsolutions.com/privacy-policy',
  terms: 'https://www.excelplanningsolutions.com/terms-and-conditions',
};
