import { entries, flows, compare } from '../data/chat';
import { site } from '../data/site';
export const GET = () => new Response(JSON.stringify({ entries, flows, compare, phone: site.phone, tel: site.phoneHref, book: site.bookingHref }), { headers: { 'Content-Type': 'application/json' } });
