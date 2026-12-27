import type { APIRoute } from 'astro';
import { lines } from '../data/site';

export const GET: APIRoute = ({ site }) => {
  const origin = (site ?? new URL('https://www.excelplanningsolutions.com')).origin;
  const paths = [
    '/',
    '/insurances',
    '/companies',
    ...lines.map((l) => l.href),
    '/quote',
    '/file-a-claim',
    '/contact',
  ];
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    paths.map((p) => `  <url><loc>${origin}${p}</loc></url>`).join('\n') +
    '\n</urlset>\n';
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
