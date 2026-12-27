import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://www.excelplanningsolutions.com',
  trailingSlash: 'never',
  // About us is the home page now. vercel.json does the same with a real 308.
  redirects: { '/about-us': '/' },
  devToolbar: { enabled: false },
  build: { format: 'file' },
  vite: {
    build: {
      // Older iPhones (iOS 15) do not understand "(width <= 900px)", so keep max-width in the output.
      cssTarget: ['chrome100', 'safari15', 'firefox100'],
      // Scripts stay in files, so the security header can forbid inline scripts.
      assetsInlineLimit: 0,
    },
  },
});
