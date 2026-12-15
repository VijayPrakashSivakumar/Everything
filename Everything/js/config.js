/* ---------- Frontend configuration ----------

   Nothing secret ships here. The Supabase anon key and VAPID public key are
   safe to send to the browser; row-level security enforces access. The service
   role key and VAPID private key never reach the browser.

   Values are injected at deploy time through `window.everythingConfig`, set in
   index.html before the app scripts load. When nothing is injected (a local
   clone with no deploy), every value is "" and the app degrades gracefully:
   captures work offline, sync and push wait for configuration.

   Shape (set one per line, values are strings):

     window.everythingConfig = {
       SUPABASE_URL: "https://xxxx.supabase.co",
       SUPABASE_ANON_KEY: "...",
       VAPID_PUBLIC_KEY: "...",
     };

   The matching server-side secrets live in .env.example and are set on the
   deployment platform (Vercel Project Settings > Environment Variables).
*/

(function () {
  const everythingConfig =
    typeof window !== "undefined" && window.everythingConfig
      ? window.everythingConfig
      : {};

  /* localStorage is the local-development escape hatch. Set these once in the
     browser console and they persist across reloads:

       localStorage.setItem('everything_supabase_url', 'https://xxx.supabase.co')
       localStorage.setItem('everything_supabase_anon_key', 'sb_publishable_...')
       localStorage.setItem('everything_vapid_public_key', '...')

     Deploy-time `window.everythingConfig` always wins over localStorage. */
  const stored = {};
  try {
    stored.SUPABASE_URL = localStorage.getItem('everything_supabase_url');
    stored.SUPABASE_ANON_KEY = localStorage.getItem('everything_supabase_anon_key');
    stored.VAPID_PUBLIC_KEY = localStorage.getItem('everything_vapid_public_key');
  } catch (e) {
    /* Private mode or blocked storage: config stays empty. */
  }

  window.SUPABASE_URL = String(
    everythingConfig.SUPABASE_URL ||
      stored.SUPABASE_URL ||
      ''
  );
  window.SUPABASE_ANON_KEY = String(
    everythingConfig.SUPABASE_ANON_KEY ||
      stored.SUPABASE_ANON_KEY ||
      ''
  );
  window.VAPID_PUBLIC_KEY = String(
    everythingConfig.VAPID_PUBLIC_KEY ||
      stored.VAPID_PUBLIC_KEY ||
    ''
  );
})();