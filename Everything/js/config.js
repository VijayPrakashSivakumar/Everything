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

  window.SUPABASE_URL = String(everythingConfig.SUPABASE_URL || "");
  window.SUPABASE_ANON_KEY = String(everythingConfig.SUPABASE_ANON_KEY || "");
  window.VAPID_PUBLIC_KEY = String(everythingConfig.VAPID_PUBLIC_KEY || "");
})();