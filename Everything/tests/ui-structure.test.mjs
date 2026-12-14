// Static sanity checks for the inline-search and mobile-layout changes, so a broken id or an
// unbalanced block fails here instead of silently in the browser.
//   node Everything/tests/ui-structure.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

/* The app logic is fifteen files and the load order is part of the contract, so it is read from
   index.html — the one place that order is written — and joined into the single string these checks
   slice between function names in. Hard-coding a list here would be a second copy to forget, and the
   failure would be a green suite asserting against files the page never loads. */
const appScriptOrder = [...html.matchAll(/<script src="(js\/[^"]+)"><\/script>/g)].map((m) => m[1]);
const js = appScriptOrder
  .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'))
  .join('\n');

const results = [];
const inflight = [];
/* Checks may be async (the optional live probe), so the summary must wait for all of them.
   Each check returns a promise that is tracked directly — a Set of flags is not enough,
   because a flag that flips never tells the loop when the work is actually finished. */
function check(name, fn) {
  const promise = Promise.resolve()
    .then(fn)
    .then(
      () => {
        results.push(`PASS  ${name}`);
      },
      (err) => {
        results.push(`FAIL  ${name}\n        ${err.message}`);
        process.exitCode = 1;
      },
    );
  inflight.push(promise);
  return promise;
}

check('sign-in can remember a session for one day without storing the password', () => {
  assert.match(html, /id="rememberMe"[^>]*\/>\s*Stay signed in for 1 day on this device/,
    'the login checkbox must explain its one-day session behavior');
  assert.match(js, /const REMEMBERED_SESSION_MS = 24 \* 60 \* 60 \* 1000/,
    'the remember choice must expire after one day');
  assert.match(js, /storage:\s*\{[\s\S]*?getItem\(key\)[\s\S]*?setItem\(key, value\)[\s\S]*?removeItem\(key\)/,
    'Supabase must use the selected browser storage for its auth session');
  assert.match(js, /localStorage\.setItem\(REMEMBERED_SESSION_KEY, String\(Date\.now\(\) \+ REMEMBERED_SESSION_MS\)\)/,
    'checking Remember must set the one-day expiry');
  assert.match(js, /sessionStorage\)\.setItem\(key, value\)/,
    'unchecked sign-in must keep the session to the current browser session');
  assert.doesNotMatch(between('async function authSignIn', 'function togglePasswordVisibility'),
    /localStorage\.setItem\([^\n]*password/i,
    'the account password must never be written to browser storage');
});

check('missing Supabase deployment config does not abort app boot or masquerade as a login failure', () => {
  assert.match(js, /const sb = typeof supabase !== "undefined" && supabase\?\.createClient && SUPABASE_URL && SUPABASE_ANON_KEY/,
    'the client must not be created without both Supabase deployment values');
  assert.match(js, /function authClientUnavailable\(authError\)[\s\S]*?missing Supabase configuration/,
    'sign-in and sign-up must explain when deployment configuration is missing');
});

check('support tickets use the authenticated Supabase client without an API function', () => {
  const support = fs.readFileSync(path.join(root, 'js/support.js'), 'utf8');
  assert.match(support, /sb\.from\('tickets'\)\.insert/, 'tickets are not inserted through the app Supabase client');
  assert.match(support, /user_id:\s*sbUser/, 'ticket ownership is not attached to the signed-in user');
  assert.match(support, /\.eq\('user_id',\s*sbUser\)/, 'ticket reads and updates are not scoped to the signed-in user');
  assert.doesNotMatch(support, /\/api\/ticket/, 'support still depends on the Vercel ticket function');
  assert.equal((support.match(/async function createTicketSupabase/g) || []).length, 1,
    'there must be exactly one ticket write implementation');
  assert.equal(fs.existsSync(path.join(root, 'api/ticket.js')), false,
    'the removed Vercel ticket function is still present');
});

check('the header search box is a real, focusable input', () => {
  assert.match(html, /id="searchInput"/, 'searchInput missing');
  assert.match(html, /id="searchInput"[\s\S]{0,400}?onfocus="openSearch\(\)"/, 'searchInput is not focus-wired');
  assert.match(html, /oninput="runSearch\(this\.value\)"/, 'searchInput does not stream results');
  assert.doesNotMatch(html, /class="search-box" onclick="openAsk\(\)"/, 'the old click-to-open popup is still there');
  assert.doesNotMatch(html, /id="searchInput"[\s\S]{0,400}?readonly/, 'the input must not be readonly');
});

check('the dropdown sits inside a positioned wrapper', () => {
  // The wrapper carries its own id (`<div class="search-wrap" id="searchWrap">`) so the mobile
  // search toggle can target it, so the opener must allow an id between the class and `>`.
  // Anchoring on the full open tag, rather than `class="search-wrap">`, keeps this honest: it still
  // fails if searchBox and searchDropdown are ever lifted out of the wrapper, but tolerates the id.
  assert.match(html, /<div class="search-wrap"[^>]*>[\s\S]*?id="searchBox"[\s\S]*?id="searchDropdown"/, 'dropdown is not nested in search-wrap');
  assert.match(css, /\.search-wrap\s*\{[^}]*position:\s*relative/, '.search-wrap must be the positioning context');
});

check('the dropdown is hidden until used and has no stale positioning', () => {
  assert.match(html, /id="searchDropdown"[^>]*hidden/, 'dropdown must start hidden');
  assert.match(css, /\.search-dropdown\[hidden\]\s*\{\s*display:\s*none/, 'hidden dropdown needs display:none');
  const block = css.match(/\.search-dropdown\s*\{[^}]*\}/);
  assert.ok(block, '.search-dropdown rule missing');
  assert.doesNotMatch(block[0], /position:\s*fixed/, 'a fixed dropdown would detach from the field');
});

check('the mobile input keeps its width instead of collapsing to zero', () => {
  // `min-width: 0` is legitimate and must not be mistaken for `width: 0`, which would hide
  // the field on mobile, so the declaration is matched with a word boundary.
  assert.doesNotMatch(
    css,
    /\.search-box input\s*\{[^}]*(^|[\s;])width:\s*0[;\s]/m,
    'width:0 would hide the input on mobile',
  );
  const mobile = css.match(/\.search-box input\s*\{[^}]*width:\s*100%[^}]*\}/);
  assert.ok(mobile, 'the input must keep a usable width inside a mobile media query');
  const idx = css.indexOf(mobile[0]);
  const before = css.slice(0, idx);
  const query = before.lastIndexOf('@media');
  assert.match(before.slice(query, query + 40), /max-width:\s*900px/, 'width:100% must live in a mobile media query');
});

check('the Capture sheet is narrower and height-capped on phones', () => {
  const mobile = css.match(/@media \(max-width:900px\)[\s\S]*?\.modal\s*\{[^}]*\}/);
  assert.ok(mobile, 'mobile .modal rule missing');
  assert.match(mobile[0], /max-width:\s*4\d\dpx/, 'the sheet is still too wide for a phone');
  assert.match(mobile[0], /max-height:\s*min\([^)]*dvh/, 'the sheet must be capped against the viewport height');
  assert.doesNotMatch(css, /max-width:\s*560px/, 'the old 560px sheet width is still present');
});

check('back navigation is a real history stack, not a single guard', () => {
  assert.match(js, /function initBackNavigation\(\)/, 'initBackNavigation missing');
  assert.match(js, /window\.addEventListener\("popstate"/, 'no popstate handler');
  assert.match(js, /closeTopmostOverlay\(\)/, 'back must close the top layer first');
  assert.match(js, /initBackNavigation\(\);/, 'back navigation is never initialised');
  // A single guard cannot express "sheet, then panel, then the view underneath", so the stack has
  // to be a real list of layers.
  assert.match(js, /const navState = \{ layers: \[\]/, 'there is no layer stack');
  assert.match(js, /function navPushLayer\(name\)/, 'layers must each get their own entry');
  assert.match(js, /function topmostOpenLayer\(\)/, 'the innermost layer must be identifiable');
  assert.doesNotMatch(js, /backLayerDepth/, 'the old single-depth guard is still there');
  assert.doesNotMatch(js, /everythingLayer/, 'the old guard marker is still there');
});

check('the view itself is in the history, so back walks the pages', () => {
  // The whole point: this app never changed the URL, so a back press from Tasks used to leave
  // the app. A view move from the navigation has to add an entry.
  assert.match(js, /function navPushView\(id\)/, 'view navigation never pushes a history entry');
  assert.match(js, /switchView\(item\.id, \{ history: "push" \}\)/, 'the nav must push history');
  assert.match(js, /function switchView\(id, options = \{\}\)/, 'switchView must accept a history mode');
  // Boot, login and panel jumps replace instead of pushing, or the stack fills with entries
  // nobody can go back through.
  assert.match(js, /navReplaceView\(id\)/, 'a non-navigating switch must replace, not push');
  assert.match(js, /switchView\(state\.ev, \{ history: "none" \}\)/, 'popstate must not push again');
  assert.doesNotMatch(js, /function switchView\(id\) \{/, 'switchView must not ignore a history mode');
});

check('multi-user mode subscribes to every collection it writes to', () => {
  // People were written to the shared collection but never read back: dbSavePerson pushed a record
  // that no snapshot ever delivered, and the state built for multi-user mode had no `people` key, so
  // renderPeople() mapped over undefined and threw on the very first snapshot. Both halves are
  // derived from the source instead of listed by hand, so the next collection added cannot skip the
  // subscription the same way.
  const start = js.indexOf('async function initMultiUser');
  const end = js.indexOf('function itemCollectionFor');
  assert.ok(start > 0 && end > start, 'initMultiUser must still be the multi-user entry point');
  const body = js.slice(start, end);

  const written = new Set([...js.matchAll(/\.collection\("([a-z]+)"\)/g)].map((m) => m[1]));
  assert.ok(written.size >= 3, `expected the save helpers to name their collections, got ${[...written]}`);

  for (const name of written) {
    // The local holding each collection is not named uniformly — the existing code says `projCol`,
    // not `projectsCol` — so bind whatever it is actually called and assert on that variable rather
    // than on a naming convention nothing enforces.
    const binding = new RegExp(`const (\\w+)\\s*=\\s*db\\s*\\.collection\\("${name}"\\)`).exec(body);
    assert.ok(binding, `${name} is written by a dbSave helper but never opened as a shared collection`);
    assert.match(body, new RegExp(`${binding[1]}\\.onSnapshot`),
      `${name} is never subscribed to, so a save reaches the database and is never read back`);
  }

  // The state object built for multi-user mode has to carry the key each snapshot writes into, or
  // the first render to touch it throws.
  const literal = /state = \{([^}]*)\};/.exec(body);
  assert.ok(literal, 'multi-user mode must build a state object of its own');
  const keys = [...literal[1].matchAll(/([a-zA-Z]+):/g)].map((m) => m[1]);
  for (const name of written) {
    if (name === 'items') continue;   // items are merged by mergeItems(), not held on state
    assert.ok(keys.includes(name),
      `state built for multi-user mode has no "${name}" key, so the first render maps over undefined`);
  }
});

check('theme concepts are token driven and default is untouched', () => {
  // Two axes on purpose: data-theme keeps its original light/dark meaning.
  assert.match(html, /setAttribute\("data-concept", stored\)/, 'the concept is never applied before paint');
  assert.match(css, /:root\[data-scheme="light"\]\[data-concept="premium"\]/, 'premium has no light palette');
  assert.match(css, /:root\[data-scheme="dark"\]\[data-concept="premium"\]/, 'premium has no dark palette');
  assert.match(css, /\[data-concept="focus"\]/, 'the Deep Work concept is missing');
  assert.match(css, /\[data-concept="casual"\]/, 'the Casual concept is missing');
  // `default` must add no CSS, so the app looks exactly as it did.
  assert.doesNotMatch(css, /\[data-concept="default"\]/, 'default must not override anything');
  // Shape tokens, so a theme changes feel and not only colour.
  assert.match(css, /--radius-card:/, 'no corner token');
  assert.match(css, /\.card \{[\s\S]{0,160}?border-radius: var\(--radius-card\)/, 'cards ignore the corner token');
  // Applied before first paint, or the app flashes the default and snaps.
  assert.match(html, /everything_theme_concept/, 'nothing applies the concept before paint');
  assert.match(js, /function setThemeConcept\(id\)/, 'no way to choose a concept');
  assert.match(js, /function syncThemeScheme\(\)/, 'the resolved scheme is never written');
});

check('a pale theme cannot leave sidebar text unreadable', () => {
  // Deep Work has a white sidebar, so the light-on-navy literals it inherited had to become
  // tokens. Without these the whole navigation was invisible.
  assert.match(css, /\.nav-item \{[\s\S]{0,400}?color: var\(--nav-fg\)/, 'nav text ignores the token');
  assert.match(css, /\.nav-item\.active \{[\s\S]{0,120}?color: var\(--sidebar-fg-strong\)/, 'active nav is hard-coded white');
  assert.match(css, /\.capture-label \{[\s\S]{0,80}?color: var\(--sidebar-fg-strong\)/, 'the Capture label is hard-coded white');
  assert.match(css, /\.brand-name \{[\s\S]{0,500}?background-clip: text/, 'the brand name is missing its gradient treatment');
  assert.match(css, /\.brand-name \{[\s\S]{0,500}?color: #[0-9a-f]{6}/i, 'the brand name has no readable fallback color');
  assert.match(css, /\.hero-card \{[\s\S]{0,80}?background: var\(--brand-gradient\)/, 'the hero card gradient is hard-coded');
  // The nav was fixed first and the bottom of the sidebar was missed: the profile block and the
  // capture button were still hard-coded white, which vanishes on a pale sidebar.
  assert.match(css, /\.capture-btn \{[\s\S]{0,200}?color: var\(--sidebar-fg-strong\)/, 'the capture button is hard-coded white');
  assert.match(css, /\.sidebar-profile \{[\s\S]{0,300}?color: var\(--sidebar-fg-strong\)/, 'the profile block is hard-coded white');
  // Hairlines inside the sidebar were white-on-navy literals too, so they need tokens as well.
  assert.match(css, /--sidebar-divider:/, 'no sidebar divider token');
  assert.match(css, /--sidebar-rule:/, 'no sidebar rule token');
  assert.match(css, /\.sidebar-profile \{[\s\S]{0,300}?solid var\(--sidebar-rule\)/, 'the profile rule ignores the token');
  // A pale sidebar must darken its own hairlines rather than inherit the white ones that were
  // written for a navy bar. "Pale" is derived from the palette instead of listed by name, so a
  // concept added later cannot quietly reintroduce the bug; a deep sidebar (Premium, Casual,
  // Aurora, Dense) still wants the white hairline and is deliberately left alone.
  const luminance = (hex) => {
    const [r, g, b] = hex.slice(1).match(/../g).map((h) => parseInt(h, 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let pale = 0;
  for (const [, name, body] of css.matchAll(/:root\[data-scheme="light"\]\[data-concept="([a-z]+)"\]\s*\{([\s\S]*?)\n\}/g)) {
    const sidebar = (body.match(/--sidebar:\s*(#[0-9a-f]{6})/i) || [])[1];
    if (!sidebar || luminance(sidebar) < 0.6) continue;   // not a pale bar: nothing to prove here
    pale += 1;
    for (const token of ['--sidebar-divider', '--sidebar-rule']) {
      const found = body.match(new RegExp(`${token}:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),`));
      assert.ok(found, `light ${name} paints the sidebar ${sidebar} but inherits a white ${token}`);
      assert.ok(found.slice(1).every((c) => Number(c) < 128), `light ${name} has a pale sidebar (${sidebar}) but keeps a light ${token}`);
    }
  }
  assert.ok(pale >= 2, 'no pale-sidebar concept was found, so this check proved nothing');
  // No bare white may be left on a themed surface.
  const themed = css.slice(css.indexOf('.sidebar {'));
  assert.doesNotMatch(themed.slice(0, 20000), /\.nav-item\.active \{[\s\S]{0,80}?color: #fff/, 'active nav still literal white');
});

check('the back guard covers every dismissible layer', () => {
  // The layer list moved out of a CSS selector into topmostOpenLayer(), because a selector cannot
  // express stacking order. The requirement is unchanged: every dismissible layer must be known.
  const fn = js.slice(js.indexOf('function topmostOpenLayer'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  for (const layer of ['modal-overlay.open', 'askOverlay', 'panel', 'sidebar', 'searchDropdown']) {
    assert.ok(body.includes(layer), `${layer} is not guarded by back`);
  }
  // Order matters: the sheet is above the Ask overlay, which is above the slide-over.
  const order = ['modal-overlay.open', 'askOverlay', 'panel', 'sidebar', 'searchDropdown'].map((l) =>
    body.indexOf(l),
  );
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'layers must be tested innermost first');
});

check('the back guard closes the search dropdown before anything else', () => {
  const fn = js.slice(js.indexOf('function closeTopmostOverlay'));
  const dropdown = fn.indexOf('searchDropdown');
  const ask = fn.indexOf('askOverlay');
  assert.ok(dropdown > -1, 'closeTopmostOverlay does not handle the search dropdown');
  assert.ok(dropdown < ask, 'the dropdown must close before the Ask overlay');
});

/* The deployed schema is mixed: the original prototype tables (items/projects/goals/people) were
   created with a `created` column, while the later foundation tables (entries/tasks) use
   `created_at`. Ordering by the wrong name is an error, not an empty result, so every read route
   must resolve the real column instead of hardcoding one. */
const MIXED_SCHEMA_TABLES = ['projects', 'goals', 'people', 'items', 'entries', 'tasks'];

check('no read route hardcodes a created timestamp column', () => {
  const routes = fs.readdirSync(path.join(root, 'api'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => ({ name: f, src: fs.readFileSync(path.join(root, 'api', f), 'utf8') }));
  for (const { name, src } of routes) {
    assert.doesNotMatch(src, /\.order\(\s*['"]created_at['"]/, `api/${name} hardcodes order('created_at')`);
    assert.doesNotMatch(src, /\.order\(\s*['"]created['"]/, `api/${name} hardcodes order('created')`);
  }
});

check('the client fallback also resolves the column', () => {
  assert.doesNotMatch(js, /\.order\(\s*["']created_at["']/, 'the client fallback hardcodes created_at');
  assert.match(js, /function structuredCreatedColumn\(/, 'structuredCreatedColumn helper missing');
  assert.match(js, /if \(orderColumn\) query = query\.order\(/, 'the fallback must order conditionally');
});

check('both resolvers try the known column names and cache them', () => {
  const server = fs.readFileSync(path.join(root, 'api/lib/auth.js'), 'utf8');
  const resolver = server.slice(server.indexOf('const CREATED_COLUMN_CANDIDATES'));
  for (const column of ['created_at', 'created']) {
    assert.ok(resolver.includes(`'${column}'`), `server resolver must try ${column}`);
    assert.ok(js.includes(`"${column}"`), `client resolver must try ${column}`);
  }
  assert.match(server, /createdColumnCache/, 'server result must be cached');
  assert.match(js, /structuredCreatedCache/, 'client result must be cached');
});

check('a missing timestamp column degrades instead of failing', () => {
  const server = fs.readFileSync(path.join(root, 'api/lib/auth.js'), 'utf8');
  const fn = server.slice(server.indexOf('export async function orderNewestFirst'));
  assert.match(fn, /return column \? builder\.order\([^)]*\) : builder;/, 'must return the builder unchanged when no column is found');
  const resolver = server.slice(server.indexOf('export async function createdColumn'));
  assert.match(resolver, /createdColumnCache\.set\(table, null\)/, 'a missing column must be remembered, not retried forever');
});

/* Opt-in live probe: the deployed schema is the source of truth for these column names, but the
   check needs network access. It is skipped by default so the offline suite stays fast and
   deterministic. Run `node Everything/tests/ui-structure.test.mjs --live` before a release, or
   after applying a migration, to confirm the deployed shape still matches. */
if (process.argv.includes('--live')) {
  check('the live database exposes an orderable created column on every table', async () => {
    const key = process.env.SUPABASE_ANON_KEY;
    const base = process.env.SUPABASE_URL;
    if (!key || !base) throw new Error('Supabase URL/key not found — set SUPABASE_URL and SUPABASE_ANON_KEY in the environment for --live');

    const probe = async (table, column) => {
      const url = `${base[1]}/rest/v1/${table}?select=id&order=${column}.desc&limit=0`;
      const res = await fetch(url, {
        headers: { apikey: key[1], Authorization: `Bearer ${key[1]}` },
        signal: AbortSignal.timeout(10000),
      });
      return res.ok;
    };

    for (const table of MIXED_SCHEMA_TABLES) {
      const hasCreatedAt = await probe(table, 'created_at');
      const hasCreated = await probe(table, 'created');
      assert.ok(
        hasCreatedAt || hasCreated,
        `${table} exposes neither created_at nor created — the resolver cannot order it`,
      );
    }

    /* Migrations 008 and 009. Both are checked here because the app degrades *quietly* when
       they are missing: detectUpdatedAtColumn() probes once and falls back to "server copy
       wins", so an unapplied 009 does not error — it silently reverts the conflict fix while
       every offline test still passes. That is precisely the failure a live probe is for. */
    await check('the live database has the sync and digest migrations applied', async () => {
      assert.ok(
        await probe('items', 'updated_at'),
        'items.updated_at is missing — run supabase/migrations/009_sync_conflict_metadata.sql. ' +
          'Conflict resolution is inert until it is applied.',
      );
      const digest = await fetch(`${base[1]}/rest/v1/digest_preferences?select=user_id&limit=1`, {
        headers: { apikey: key[1], Authorization: `Bearer ${key[1]}` },
        signal: AbortSignal.timeout(10000),
      });
      assert.ok(
        digest.ok,
        'digest_preferences is missing — run supabase/migrations/008_morning_digest.sql.',
      );
    });

    /* The anon key ships in script.js, so it is public. It must read nothing. This is checked
       rather than assumed: a table with RLS disabled would return rows here, and that is the
       difference between a private app and every capture published to anyone who loads the page.
       The key column differs per table, and asking for a column a table lacks is a 400 rather
       than an empty result, which would otherwise read as a failure to connect. */
    await check('the anonymous role cannot read any table', async () => {
      const keyColumn = { items: 'id', entries: 'id', people: 'id', digest_preferences: 'user_id' };
      for (const [table, column] of Object.entries(keyColumn)) {
        const res = await fetch(`${base[1]}/rest/v1/${table}?select=${column}&limit=5`, {
          headers: { apikey: key[1], Authorization: `Bearer ${key[1]}` },
          signal: AbortSignal.timeout(10000),
        });
        assert.ok(res.ok, `${table} did not answer the anonymous probe (HTTP ${res.status})`);
        const rows = await res.json();
        assert.equal(
          rows.length,
          0,
          `${table} returned ${rows.length} rows to the anonymous key — RLS is not enabled on it`,
        );
      }
    });
  });
} else {
  results.push('SKIP  live database probe (re-run with --live)');
}

/* The call sites, not the merge function.

   mergeItemLists() is exhaustively covered by sync-conflict-probe.mjs, but those tests call the
   pure function directly. Nothing stopped someone replacing the line that *uses* it — and the
   two destructive lines in this project's history were exactly those:

     state.items = data.map(rowToItem);   // on load
     state.items[idx] = updated;          // on every realtime push

   Both compile, both leave every unit test green, and both silently delete data. So the wiring
   is asserted here, where a regression fails the build instead of a person's notes. */
check('the load path merges instead of replacing the local list', () => {
  // Comments are stripped first, and deliberately so: the fix is documented in a comment that
  // quotes the old line verbatim, so a naive match reports the very fix as the regression.
  const body = stripComments(betweenBlock('async function startSupabaseSync', 'if (structuredChannels.length)'));
  assert.doesNotMatch(
    body,
    /state\.items\s*=\s*data\.map/,
    'startSupabaseSync must not overwrite state.items wholesale — that discarded every item captured offline',
  );
  assert.match(body, /mergeItemLists\(/, 'the load path must merge');
  assert.match(
    body,
    /onPending:[\s\S]*?pending\.forEach\(\(item\) => queueStructuredItemSync\(item\)\)/,
    'an item the server never saw must be pushed, not merely kept locally',
  );
  assert.match(body, /recordSyncConflicts\(conflicts\)/, 'a conflict must be reported, not merged silently');
});

check('the realtime path merges one record instead of overwriting it', () => {
  // The subscription delegates to the handler so the same merge path can be exercised by a browser probe.
  const subscription = stripComments(between('sbChannel = sb', '.subscribe();'));
  assert.match(subscription, /applySupabaseItemChange/, 'the realtime channel is not wired to its handler');
  const body = stripComments(between('function applySupabaseItemChange', 'async function startSupabaseSync'));
  assert.doesNotMatch(
    body,
    /state\.items\[[^\]]+\]\s*=\s*updated/,
    'a realtime push must not overwrite the local record wholesale',
  );
  assert.match(body, /mergeItemPair\(/, 'the realtime path must merge the record it received');
  assert.match(body, /save\(\)/, 'the realtime change must be persisted to the local cache');
  assert.match(body, /cancelReminderFor\(payload\.old\.id\)/, 'a deleted item must cancel its reminder');
  assert.match(body, /refreshReminderSchedule\(\)/, 'the service worker schedule must follow realtime changes');
});

check('a write that never reached the server is kept, not discarded', () => {
  const body = between('async function flushStructuredSyncQueue', 'window.addEventListener("online"');
  assert.doesNotMatch(
    body,
    /removeStructuredSyncOperation\(operation\.id\);(?=[\s\S]{0,200}console\.warn[\s\S]{0,120}permanently failed)/,
    'a permanently failed write must not be removed from the queue',
  );
  assert.match(body, /markStructuredSyncFailed\(/, 'a failed write must be parked');
  assert.match(body, /recordUnsyncedItem\(/, 'a failed write must be reported to the user');
});

check('every local mutation stamps the edit time and marks the item dirty', () => {
  // dbSaveItem is the single choke point every mutation funnels through, so this is where the
  // stamp has to live. A new call site that writes an item without going through it would produce
  // an edit the merge cannot tell from a stale one.
  const body = between('async function dbSaveItem', 'async function dbDeleteItem');
  assert.match(body, /item\.updatedAt\s*=\s*Math\.max\(/, 'the edit time must be monotonic');
  assert.match(body, /item\.dirty\s*=\s*true/, 'a local edit must be marked dirty');
});

check('the conflict card can resolve a conflict without losing either version', () => {
  assert.match(js, /function resolveSyncConflict\(id, choice\)/, 'conflicts cannot be resolved');
  const body = between('function resolveSyncConflict', 'function renderSyncConflictBanner');
  assert.match(
    body,
    /choice === "local" \? conflict\.local : conflict\.remote/,
    'resolution must use the kept copy rather than discarding the user\'s choice',
  );
  assert.match(body, /dirty: true/, 'a resolved choice is still an unsaved edit and must be pushed');
});

check('an item arriving from the server is never marked dirty', () => {
  // The server is the store; anything it returns is already stored. Marking it dirty would make
  // every sync look like a fresh local edit and report a conflict against itself.
  const body = between('function rowToItem', 'async function detectUpdatedAtColumn');
  assert.match(body, /dirty: false/, 'a row read from the server must be clean');
});

check('the structured collections merge instead of being replaced', () => {
  /* The same data-loss bug that was fixed for items was still live here, in the same function,
     three lines apart. Fixing one collection of four and leaving the siblings looking handled is
     the failure mode these guards exist to prevent. */
  const body = stripComments(betweenBlock('async function startSupabaseSync', 'renderProjects();'));
  assert.doesNotMatch(
    body,
    /state\.(projects|goals|people)\s*=\s*\w+Rows\.map/,
    'a structured collection is still replaced wholesale — that deleted people, goals and projects added offline',
  );
  assert.match(body, /for \(const kind of \["project", "goal", "person"\]\)/,
    'all three structured collections must go through the merge loop');
  assert.match(body, /mergeRecordLists\(/, 'the structured load path must merge');
  assert.match(body, /queueStructuredRecordSync\(kind, record\)/,
    'a record the server never saw must be pushed, not merely kept locally');
});

check('a structured record arriving by realtime is merged, not spread over', () => {
  const body = stripComments(between('function mergeStructuredStateRecord', 'function removeStructuredStateRecord'));
  assert.doesNotMatch(
    body,
    /list\[index\]\s*=\s*\{\s*\.\.\.list\[index\]/,
    'the realtime path must not last-write-wins a whole structured record',
  );
  assert.match(body, /mergeRecordPair\(/, 'the realtime path must merge the record it received');
  assert.match(body, /recordSyncConflicts\(/, 'a structured conflict must be reported');
});

check('a structured write marks the record dirty and stamps the edit time', () => {
  const body = stripComments(between('async function persistStructuredRecord', 'async function processStructuredOperation'));
  assert.match(body, /record\.dirty\s*=\s*true/, 'a local edit must be marked dirty');
  assert.match(body, /record\.updatedAt\s*=\s*Math\.max\(/, 'the edit time must be monotonic');
});

check('a record read from the server is never marked dirty', () => {
  const body = stripComments(between('function normaliseStructuredRecord', 'function mergeStructuredStateRecord'));
  assert.match(body, /dirty: false/, 'a row read from the server must be clean');
  assert.match(body, /updatedAt: row\.updated_at/, 'the server timestamp must be read, not invented');
});

check('local state is per-account, and signing out clears it', () => {
  /* everything_state_v1 was one key shared by every account on the device. Signing out cleared
     the Supabase session but not that key, so the next person to sign in on a family tablet
     merged the previous person's captures, goals and people into their own account — and the
     merge then pushed them there. */
  assert.doesNotMatch(js, /localStorage\.setItem\("everything_state_v1"/,
    'state is still written to a fixed key shared by every account on this device');
  assert.doesNotMatch(js, /localStorage\.getItem\("everything_state_v1"\)/,
    'state is still read from a fixed key shared by every account on this device');
  assert.match(js, /function stateStorageKey\(\)/, 'the storage key must be derived from the signed-in user');

  const signOut = between('async function authSignOut', 'async function confirmLogoutPage');
  assert.match(signOut, /clearAccountState\(\)/, 'signing out must clear the previous account data');
  // Ordering is the whole point: clear only once the sign-out actually succeeded.
  assert.ok(signOut.indexOf('clearAccountState()') > signOut.indexOf('sb.removeAllChannels()'),
    'state must be cleared after the channels are removed, not before the sign-out is known to have worked');
  assert.ok(signOut.indexOf('clearAccountState()') > signOut.indexOf('if (error) throw error'),
    'a failed sign-out must not destroy data the person is still signed in to');
  // A live retry timer would rebuild the queue key the line above just deleted.
  assert.match(signOut, /clearTimeout\(structuredSyncTimer\)/,
    'the sync retry timer must be stopped on sign-out or it re-creates the deleted queue');

  const clear = between('function clearAccountState', 'function save()');
  assert.match(clear, /state = seedData\(\)/, 'the in-memory copy must be reset, not just the stored one');
  assert.match(clear, /localStorage\.removeItem\(stateStorageKey\(\)\)/, 'the stored copy must be removed');
});

check('every sign-out entry point goes through the one sign-out page', () => {
  /* Three different sign-outs existed: the nav page, a browser confirm() dialog, and a settings
     button that signed out with no warning at all. */
  assert.doesNotMatch(html, /onclick="authSignOut\(\)"/,
    'something can still sign out with no warning and no explanation');
  const confirm = stripComments(between('function confirmSignOut', 'let syncedUserId'));
  assert.doesNotMatch(confirm, /confirm\(/,
    'the avatar menu still uses a browser confirm() dialog rather than the sign-out page');
  assert.match(confirm, /switchView\("logout"\)/, 'the avatar menu must route to the sign-out page');
  // The failure path used to hard-code the button label, silently undoing any rename in the HTML.
  // Stripped first: the comment explaining that fix quotes the old label, and would match itself.
  const page = stripComments(between('async function confirmLogoutPage', 'let sbUser'));
  assert.doesNotMatch(page, /Log Out/,
    'confirmLogoutPage retypes the button label, so renaming it in the HTML is undone on failure');
  assert.match(page, /originalLabel/, 'the original button label must be captured and restored');
});

check('the sign-in page explains how to get in', () => {
  /* Sign-up has a confirm-your-email step. Miss it and the app looks broken: the form does
     nothing and the only clue is one line of small text. */
  assert.match(html, /id="authHelpToggle"/, 'the sign-in screen has no help toggle');
  assert.match(html, /aria-controls="authHelp"/, 'the toggle must say what it controls');
  assert.match(html, /aria-expanded="false"/, 'the toggle must report its state to a screen reader');
  assert.match(html, /id="authHelp"\s+hidden/, 'the help must start closed so the form stays short on a phone');
  assert.match(js, /function switchAuthHelp\(/, 'the help toggle is not wired up');
  // It has to actually answer the question, not just exist.
  const panel = betweenHtml('id="authHelp"', '</div>');
  assert.match(panel, /Create an account/i, 'the help never says how to create an account');
  assert.match(panel, /confirm/i, 'the help never mentions the email confirmation step, which is the step people miss');
  assert.match(panel, /sign in/i, 'the help never says how to sign in');
  assert.match(panel, /Forgot password/i, 'the help never mentions the reset path');
});

check('the sign-out page says what signing out actually does', () => {
  /* "You will need to sign in again" is true and useless. The part people are surprised by is
     that this device's copy is cleared. */
  /* The marker is the comment after the whole view: the first `</div>` inside it closes the
     illustration, which would slice the button and the explanation away. */
  const view = betweenHtml('id="view-logout"', '<!-- Task detail slide-over -->');
  assert.match(view, /cleared/i, 'the sign-out page never says the device copy is cleared');
  assert.match(view, /stay safe|comes back|stays safe/i,
    'the sign-out page never says the account keeps the data, so it reads as a destructive warning');
  assert.match(view, /not synced|has not synced/i, 'the sign-out page never mentions unsynced work');
  assert.match(view, /Cancel|go back|Stay/i, 'the sign-out page must offer a way back');
  assert.doesNotMatch(view, /Log Out/, 'the button still says "Log Out" while the page says "Sign out"');
});

check('the command palette is reachable and does not steal the documented Ctrl+K', () => {
  /* Ctrl+K opened Ask and is documented in three places, including an audit that asserts it. The
     palette could have taken it, but silently repurposing a shipped shortcut is how people end up
     with muscle memory that fights them. */
  const shortcuts = between('function initShortcuts', '/* ---------- Backup');
  assert.match(shortcuts, /if \(e\.shiftKey\) openCommandPalette\(\)/,
    'the palette is not behind Ctrl+Shift+K');
  assert.match(shortcuts, /else openAsk\(\)/, 'plain Ctrl+K no longer opens Ask');
  assert.match(html, /id="commandPalette"/, 'the palette has no markup');
  assert.match(js, /function openCommandPalette\(\)/, 'the palette is never opened');
  // The palette reuses .ask-overlay for styling, which means Escape would otherwise close Ask.
  const close = between('function closeTopmostOverlay', 'function shortcutsModifierLabel');
  assert.ok(close.indexOf('commandPalette') < close.indexOf('closeAsk'),
    'the palette must be checked before Ask in the Escape handler, or Escape closes Ask instead');
});

check('the palette searches records through the one shared matcher', () => {
  /* A second matcher here would let the palette and the header search disagree about the same
     word, which is worse than either one being wrong on its own. */
  const rows = betweenBlock('function commandRecordRows', 'function enableListReordering');
  assert.match(rows, /searchMatches\(/, 'the palette does not use the shared search matcher');
  assert.doesNotMatch(rows, /state\.items\s*\n?\s*\.filter\([\s\S]{0,200}?\.toLowerCase\(\)[\s\S]{0,120}?\.includes\(/,
    'the palette grew its own inline filter instead of calling the shared matcher');
});

check('the people view is searchable and tells a real contact from an inferred name', () => {
  /* Inbox and Memory both had a filter box. People had none, so finding one contact meant
     scrolling past everyone. */
  assert.match(html, /id="peopleSearchInput"/, 'the People view still has no search box');
  const render = between('function renderPeople', 'async function promotePerson');
  assert.match(render, /peopleSearchInput/, 'the People view ignores its own search box');
  assert.match(render, /personMatchesQuery\(/, 'the search is not applied to the rows');
  // A contact is found by phone number as often as by name.
  const match = between('function personMatchesQuery', 'function renderPeople');
  assert.match(match, /person\.phone/, 'searching people cannot match a phone number');
  assert.match(match, /person\.email/, 'searching people cannot match an email');
  // The two kinds of person were visually identical, so the inferred ones looked editable when
  // they had no record to edit.
  assert.match(render, /From a task/, 'an inferred name is not distinguished from a saved contact');
  assert.match(js, /async function promotePerson\(/, 'an inferred name cannot be turned into a contact');
  // Names are free text and go into a query string, so jsStr is the only safe way to interpolate.
  assert.doesNotMatch(render, /promotePerson\("\$\{/, 'a person name is interpolated without escaping');
});

check('bulk actions gate on a selection and never touch the unselected', () => {
  assert.match(html, /id="bulkBar"/, 'there is no bulk action bar');
  assert.match(html, /data-bulk-needs-selection/, 'the destructive actions are not gated on a selection');
  assert.match(html, /id="bulkToggle"/, 'there is no way to enter select mode');
  const bar = between('function renderBulkBar', '/* One place decides');
  assert.match(bar, /btn\.disabled = count === 0/, 'an action is live with nothing selected');
  // Delete is the only irreversible one here, so it has to ask and say how many.
  const del = between('async function bulkDelete', 'function bulkSelectedItems');
  // The app's own dialog rather than the browser's confirm(): the count belongs in a title, and
  // confirm() renders a bare string with nowhere to put one.
  assert.match(del, /await confirmDialog\(\{/, 'bulk delete does not ask for confirmation');
  assert.match(del, /items\.length/, 'the dialog does not say how many items are at stake');
  assert.match(del, /deleteItem|dbDeleteItem/, 'bulk delete does not actually delete');
});

check('reordering works by press-and-hold, and only one implementation exists', () => {
  /* The subtle one: `draggable = true` starts a native HTML5 drag, and a native drag cancels the
     pointer event stream the press-and-hold path depends on. The drag started and then went
     silent — which a large dashboard card hides and a 45px task row does not. */
  const engine = betweenBlock('function enableListReordering', 'function readStoredOrder');
  assert.doesNotMatch(engine, /\.draggable\s*=\s*true/,
    'setting draggable cancels the pointer events the reorder needs');
  // The move listener has to be on the document: once a drag begins, the pointer has left the row
  // it started on, so a listener bound to that row would receive one move and no more.
  assert.match(engine, /document\.addEventListener\("pointermove"/,
    'the reorder must track moves on the document, not on the row');
  // The press-and-hold delay lives in the shared binder now, not inside the reorder itself, so
  // the swipe-only lists get the same treatment without owning a drag.
  const binder = betweenBlock('function bindRowGestures', 'function enableListReordering');
  assert.match(binder, /setTimeout\(\(\) => startTracking\(el\), 350\)/,
    'there is no press-and-hold delay, so a tap would start a drag');
  // A control inside a row must still be tappable.
  assert.match(binder, /closest\("button, input, a, select, textarea"\)/,
    'pressing a checkbox inside a row would start a drag instead');
  // One engine, not one per list.
  const dash = between('function enableDashboardDragging', 'function isTypingTarget');
  assert.doesNotMatch(dash, /addEventListener\("dragstart"/,
    'the dashboard still has its own copy of the drag implementation');
  assert.match(dash, /enableListReordering\(/, 'the dashboard does not share the reorder engine');
});

check('both search entry points share one matcher', () => {
  assert.match(js, /function searchMatches\(q\)/, 'searchMatches helper missing');
  // Exactly one place may decide what matches. searchMatches and the two helpers it delegates
  // to are allowed; a second inline filter means the entry points could disagree.
  for (const name of ['function searchMatches(q)', 'function searchScore(', 'function searchHaystack(',
    'function searchFuzzyScore(', 'function searchNormaliseWord(', 'function searchEditDistance(']) {
    assert.equal((js.match(new RegExp(name.replace(/[()]/g, '\\$&'), 'g')) || []).length, 1,
      `${name} must be declared exactly once`);
  }
  const body = js.slice(js.indexOf('function searchMatches'));
  const helper = body.slice(0, body.indexOf('\n}'));
  assert.match(helper, /searchScore\(/, 'searchMatches must delegate the matching to searchScore');
  // No ad-hoc matching against the item list may creep back in beside the shared helpers.
  const others = js.replace(/function searchScore\([\s\S]*?\n}\n/, '').replace(/function searchHaystack\([\s\S]*?\n}\n/, '')
    .replace(/function searchMatches\([\s\S]*?\n}\n/, '');
  assert.doesNotMatch(others, /state\.items\s*\n?\s*\.filter\([\s\S]{0,200}?\.toLowerCase\(\)[\s\S]{0,120}?\.includes\(/,
    'duplicate inline matching logic still exists');
  assert.match(js, /const matches = searchMatches\(q\);/, 'runAsk must reuse searchMatches');
});

check('the fuzzy fallback can only add results, never replace good ones', () => {
  // The whole safety argument for fuzzy search: it runs only after the exact pass found
  // nothing. If this ever moves above the early return, a typo-tolerant match could start
  // outranking the exact title a user can plainly see, and no test would notice.
  const body = js.slice(js.indexOf('function searchMatches'), js.indexOf('function askContextPool'));
  const exactReturn = body.indexOf('if (exact.length) return exact;');
  const fuzzyCall = body.indexOf('searchFuzzyScore(');
  assert.ok(exactReturn > -1, 'searchMatches must return the exact matches as-is');
  assert.ok(fuzzyCall > -1, 'searchMatches must have a fuzzy fallback');
  assert.ok(fuzzyCall > exactReturn,
    'the fuzzy pass must come after the exact results are returned, never before');
  // A sentence is not a search. Fuzzy is deliberately refused past this, where a typo match
  // would be a coincidence rather than a correction.
  assert.match(js, /const SEARCH_FUZZY_MAX_TERMS = 6;/, 'the fuzzy term cap is gone');
  assert.match(body, /if \(terms\.length > SEARCH_FUZZY_MAX_TERMS\) return exact;/,
    'searchMatches must refuse to go fuzzy on a long query');
  // Short words are one edit from half the dictionary, so they must never be fuzzy matched.
  assert.match(js, /const SEARCH_FUZZY_MIN_LENGTH = 4;/, 'the short-word guard is gone');
});

check('the AI answer cannot wipe the dropdown hit list', () => {
  assert.match(js, /id="searchAskSlot"/, 'the dropdown needs its own AI slot');
  assert.match(js, /mount:\s*document\.getElementById\("searchAskSlot"\)/, 'askAI must mount into the AI slot');
});

/* These lock in the search/retrieval fixes. They run the real search functions out of
   script.js against a stub `state`, so a regression fails here with a readable message
   instead of surfacing as "the AI just doesn't understand my question". */
const searchDeps = ['state', 'isArchived', 'taskStatusFromItem', 'taskStatusLabel', 'normaliseChecklist', 'checklistProgress', 'formatDueDisplay'];
const stubDeps = {
  state: {
    items: [
      { id: 'a', kind: 'task', title: 'Renew gym membership', project: 'Health', priority: 'high', status: 'today', dueDate: '2026-09-25', created: 300 },
      { id: 'b', kind: 'task', title: 'Draft Atlas proposal', sub: 'send to Priya', project: 'Atlas', priority: 'high', status: 'in_progress', created: 200 },
      { id: 'c', kind: 'memory', title: 'Book recommendation', sub: 'from Priya', person: 'Priya', created: 100 },
      { id: 'd', kind: 'task', title: 'Water plants', project: 'Home', status: 'waiting', checklist: [{ text: 'buy soil', done: true }, { text: 'repot', done: false }], created: 50 },
      { id: 'e', kind: 'task', title: 'Old archived thing', sub: 'gym', archivedAt: 1, created: 400 },
    ],
  },
  isArchived: (i) => Boolean(i?.archivedAt || i?.archived_at),
  taskStatusFromItem: (i) => (i.done ? 'completed' : i.status || 'planned'),
  taskStatusLabel: (v) => String(v || '').replace(/_/g, ' '),
  normaliseChecklist: (v) => (Array.isArray(v) ? v.filter((s) => s && s.text) : []),
  checklistProgress: (i) => {
    const list = Array.isArray(i?.checklist) ? i.checklist : [];
    return { total: list.length, completed: list.filter((s) => s.done).length };
  },
  formatDueDisplay: (d) => String(d || ''),
};
// Lift the real search functions out of the bundle and run them against the stub state.
const between = (start, end) => {
  const from = js.indexOf(start);
  assert.ok(from > -1, `${start} is missing from script.js`);
  const to = js.indexOf(end, from);
  assert.ok(to > -1, `no ${JSON.stringify(end)} after ${start}`);
  return js.slice(from, to + end.length);
};
/* Removes comments before a source match, so a check cannot be fooled by prose.

   This exists because the conflict fix is documented in a comment that quotes the old broken line
   verbatim (`state.items = data.map(rowToItem)`). A naive search for that line finds the comment
   describing its own removal and reports the fix as the regression.

   It is a small scanner rather than a regex because the source is full of strings containing
   "//" — an https:// URL would otherwise swallow the rest of the line and quietly change what
   every later match sees. */
const stripComments = (source) => {
  let out = '';
  let quote = null;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += next ?? ''; i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; continue; }
    if (c === '/' && next === '/') { while (i < source.length && source[i] !== '\n') i += 1; out += '\n'; continue; }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
      out += ' ';
      continue;
    }
    out += c;
  }
  return out;
};

// Slices a run of code out of script.js, from `start` up to (but not including) the line that
// begins with `end`. The end marker is anchored to the start of a line, so a marker like "}" cannot
// latch onto the closing brace of an earlier function and silently truncate the slice — which is
// what a plain substring search does, and it is how buildLocalAnswer went missing from the harness
// while the tests still appeared to run.
const betweenBlock = (start, end) => {
  const from = js.indexOf(start);
  assert.ok(from > -1, `${start} is missing from script.js`);
  const rest = js.slice(from);
  const pattern = new RegExp(`(?:\\r?\\n)[ \\t]*${end.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
  const match = pattern.exec(rest);
  assert.ok(match, `no line starting ${JSON.stringify(end)} after ${start}`);
  // Cut immediately before the matched line, leaving the preceding block fully intact.
  return rest.slice(0, match.index);
};

/* The same two slice helpers for index.html.

   between() and betweenBlock() read `js`, and were written that way when every check under test
   lived in the script. Markups now have to be checked too, and passing an HTML id to between()
   fails with "missing from script.js" — which reads as a missing feature rather than a wrong
   argument, and cost a debugging round. These take the source explicitly. */
const betweenHtml = (start, end) => {
  const from = html.indexOf(start);
  assert.ok(from > -1, `${start} is missing from index.html`);
  const to = html.indexOf(end, from);
  assert.ok(to > -1, `no ${JSON.stringify(end)} after ${start} in index.html`);
  return html.slice(from, to + end.length);
};
const betweenBlockHtml = (start, end) => {
  const from = html.indexOf(start);
  assert.ok(from > -1, `${start} is missing from index.html`);
  const rest = html.slice(from);
  const pattern = new RegExp(`(?:\\r?\\n)[ \\t]*${end.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
  const match = pattern.exec(rest);
  assert.ok(match, `no line starting ${JSON.stringify(end)} after ${start} in index.html`);
  return rest.slice(0, match.index);
};
const searchSource = [
  between('const SEARCH_STOP_WORDS', ']);'),
  between('const SEARCH_ALIASES', '};'),
  between('function searchAliases', '\n}'),
  between('function searchTerms', '\n}'),
  between('function searchHaystack', '\n}'),
  between('function searchScore', '\n}'),
  // The whole fuzzy block in one slice, for the same reason as the cost-control block below:
  // searchMatches reads SEARCH_FUZZY_MAX_TERMS and calls searchFuzzyScore, so pulling the pieces
  // out separately strands the constants in a slice that never reaches the code using them.
  betweenBlock('const SEARCH_FUZZY_MIN_LENGTH', '/* The one search engine behind'),
  between('function searchMatches', '\n}'),
  between('const ASK_CONTEXT_MATCHES', '\n}'),
  // One slice for the whole cost-control block; splitting it re-declares QUESTION_WORDS. Anchor on
  // the next declaration, since a "\n}\n" marker would latch onto an earlier closing brace.
  betweenBlock('const MODEL_MIN_INTERVAL_MS', 'async function askAI'),
].join('\n');
const runSearch = (deps, expr) =>
  new Function(...searchDeps, `${searchSource}\nreturn ${expr};`)(...searchDeps.map((k) => deps[k]));
const searchApi = runSearch(stubDeps, '({ searchMatches, askContextPool })');
const titles = (items) => items.map((i) => i.title);

/* ---------- Local model (Ollama) ----------
   The local provider is the only one that can reach the user's machine, so it gets a harness of
   its own: the search slice already covers most of the code, but these checks need a stubbed
   localStorage and fetch, plus a slice for the extraction block that lives with the capture code. */
const localDeps = [...searchDeps, 'buildAskPrompt', 'localStorage', 'fetch'];
const localSource = [
  betweenBlock('const LOCAL_EXTRACTION_KINDS', '/* Asks the configured model for a structured read'),
  betweenBlock('const MODEL_MIN_INTERVAL_MS', 'async function askAI'),
].join('\n');
const runLocal = (deps, expr) =>
  new Function(...localDeps, `${localSource}\nreturn ${expr};`)(...localDeps.map((k) => deps[k]));

/* A fetch stub that records what it was asked for and replays queued replies. `seed` pre-saves the
   stored config, which the probe needs: with no model chosen it short-circuits without any fetch,
   so a fixture that forgets it would look like an unreachable server. Pass null to test the
   unconfigured state. */
const makeLocal = (replies, seed = { model: 'llama3.2:3b' }) => {
  const calls = [];
  const store = new Map();
  if (seed) store.set('everything_local_model', JSON.stringify(seed));
  let reply = replies.shift();
  return {
    calls,
    store,
    deps: {
      ...stubDeps,
      buildAskPrompt: (q) => `PROMPT:${q}`,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
      },
      fetch: async (url, init) => {
        calls.push({ url, init });
        const next = reply || { status: 500 };
        reply = replies.shift();
        if (next.throw) throw new Error('network down');
        return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body };
      },
      AbortController,
    },
  };
};
const TAGS_OK = { status: 200, body: { models: [{ name: 'llama3.2:3b' }, { model: 'qwen3:8b' }] } };
const CHAT_OK = { status: 200, body: { message: { content: '  the answer  ' } } };

check('the local model is on by default and needs no key', () => {
  const { deps } = makeLocal([], null);
  const cfg = runLocal(deps, '({ localModelConfig })').localModelConfig();
  assert.equal(cfg.enabled, true, 'a fresh install should try the free path first');
  assert.equal(cfg.baseUrl, 'http://localhost:11434', 'wrong default address for Ollama');
  assert.equal(cfg.model, '', 'no model is installed yet');
});

check('with no model chosen the local path is skipped without a request', async () => {
  const { deps, calls } = makeLocal([TAGS_OK], null);
  const status = await runLocal(deps, '({ localModelStatus })').localModelStatus();
  assert.equal(status.reachable, false);
  assert.match(status.reason, /model/i, `expected a "choose a model" message: ${status.reason}`);
  assert.equal(calls.length, 0, 'nothing to ask for, so nothing should be sent');
});

check('the local model setting round-trips, and a bad value does not break it', () => {
  const { deps, store } = makeLocal([], null);
  const api = runLocal(deps, '({ saveLocalModelConfig, localModelConfig })');
  api.saveLocalModelConfig({ model: 'llama3.2:3b', baseUrl: 'http://127.0.0.1:11434/' });
  const cfg = api.localModelConfig();
  assert.equal(cfg.model, 'llama3.2:3b');
  assert.equal(cfg.baseUrl, 'http://127.0.0.1:11434', 'a trailing slash would build a double-slash URL');
  // Private mode and a corrupted entry must both degrade to the defaults, not throw on every ask.
  store.set('everything_local_model', '{not json');
  assert.deepEqual(api.localModelConfig(), {
    enabled: true,
    baseUrl: 'http://localhost:11434',
    model: '',
  });
});

check('an unreachable Ollama is reported, not thrown', async () => {
  const { deps } = makeLocal([{ throw: true }]);
  const status = await runLocal(deps, '({ localModelStatus })').localModelStatus();
  assert.equal(status.reachable, false);
  assert.match(status.reason, /Ollama/, `the message must say what to do: ${status.reason}`);
});

check('installed models are listed for the picker', async () => {
  const { deps, calls } = makeLocal([TAGS_OK]);
  const status = await runLocal(deps, '({ localModelStatus })').localModelStatus();
  assert.equal(status.reachable, true);
  assert.deepEqual(status.models, ['llama3.2:3b', 'qwen3:8b'], 'both name: and model: must be read');
  assert.match(calls[0].url, /\/api\/tags$/, `wrong probe URL: ${calls[0].url}`);
});

check('the probe happens once per session, so a missing Ollama is not paid for on every question', async () => {
  const { deps, calls } = makeLocal([TAGS_OK]);
  const api = runLocal(deps, '({ localModelStatus })');
  await api.localModelStatus();
  await api.localModelStatus();
  await api.localModelStatus();
  assert.equal(calls.length, 1, `probed ${calls.length} times`);
});

check('a local answer asks for one non-streamed reply', async () => {
  const { deps, calls } = makeLocal([TAGS_OK, CHAT_OK]);
  const text = await runLocal(deps, '({ localModelComplete })').localModelComplete([
    { role: 'user', content: 'hi' },
  ]);
  assert.equal(text, 'the answer', 'the reply must be trimmed');
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.stream, false, 'streaming would arrive as many JSON lines, not one answer');
  assert.equal(body.model, 'llama3.2:3b');
  assert.match(calls[1].url, /\/api\/chat$/);
});

check('the json flag is only sent when the caller needs JSON', async () => {
  const { deps, calls } = makeLocal([TAGS_OK, CHAT_OK, CHAT_OK]);
  const api = runLocal(deps, '({ localModelComplete })');
  await api.localModelComplete([{ role: 'user', content: 'hi' }]);
  assert.equal(JSON.parse(calls[1].init.body).format, undefined, 'a prose answer must not be constrained');
  await api.localModelComplete([{ role: 'user', content: 'hi' }], { json: true });
  assert.equal(JSON.parse(calls[2].init.body).format, 'json', 'smart capture needs constrained decoding');
});

check('a failed local call is not retried for the rest of the session', async () => {
  const { deps, calls } = makeLocal([TAGS_OK, { status: 500 }]);
  const api = runLocal(deps, '({ localModelComplete })');
  assert.equal(await api.localModelComplete([{ role: 'user', content: 'hi' }]), null);
  assert.equal(await api.localModelComplete([{ role: 'user', content: 'hi' }]), null);
  assert.equal(calls.length, 2, 'a model that just failed must not be asked again this session');
});

check('an empty local reply is a miss, so the cloud path still runs', async () => {
  const { deps } = makeLocal([TAGS_OK, { status: 200, body: { message: { content: '   ' } } }]);
  const text = await runLocal(deps, '({ localModelComplete })').localModelComplete([
    { role: 'user', content: 'hi' },
  ]);
  assert.equal(text, null);
});

check('a local capture read drops anything the capture form cannot represent', async () => {
  const reply = {
    status: 200,
    body: {
      message: {
        content: JSON.stringify({
          items: [
            { kind: 'task', title: 'Send the invoice', person: 'Ravi', priority: 'high', recurrence: 'none', confidence: 'high' },
            // A hallucinated kind, recurrence and priority must not reach the form as-is. The row
            // is kept with those fields blanked, exactly as the server does, because an item with
            // no kind is a state the app already handles.
            { kind: 'spaceship', title: 'Invented', recurrence: 'fortnightly', priority: 'urgent' },
            { kind: 'task', title: '   ' },
          ],
        }),
      },
    },
  };
  const { deps } = makeLocal([TAGS_OK, reply]);
  const out = await runLocal(deps, '({ requestLocalExtraction })').requestLocalExtraction(
    'Send the invoice to Ravi',
    'Monday',
  );
  assert.equal(out.items.length, 2, `the untitled row must go, the rest must stay: ${JSON.stringify(out.items)}`);
  assert.equal(out.title, 'Send the invoice', 'the first item is returned flat too');
  assert.equal(out.kind, 'task');
  assert.equal(out.priority, 'high');
  const invented = out.items[1];
  assert.equal(invented.kind, '', 'an unknown kind is blanked, not passed through');
  assert.equal(invented.priority, '', 'an unknown priority is blanked');
  assert.equal(invented.recurrence, 'none', 'an unknown recurrence falls back to none');
  assert.equal(invented.confidence, 'medium', 'an absent confidence matches the server default');
});

check('the local cleaner matches the server cleaner field for field', () => {
  // The server and the browser each normalise a model reply, and a capture must read the same
  // whichever one ran. These are the field defaults and length caps that were quietly different.
  const ask = fs.readFileSync(path.join(root, 'api', 'ask.js'), 'utf8');
  const clean = ask.slice(ask.indexOf('function cleanExtraction'), ask.indexOf('export function buildExtractionPrompt'));
  const local = js.slice(js.indexOf('function cleanLocalExtractionItem'), js.indexOf('async function requestLocalExtraction'));
  for (const [label, re] of [
    ['dueDate cap', /dueDate: str\(raw\.dueDate\)\.slice\(0, 40\)/],
    ['person cap', /person: str\(raw\.person\)\.slice\(0, 80\)/],
    ['project cap', /project: str\(raw\.project\)\.slice\(0, 80\)/],
    ['confidence default', /confidence: oneOf\(raw\.confidence, \["high", "medium", "low"\], "medium"\)/],
    ['recurrence default', /recurrence: oneOf\(raw\.recurrence, LOCAL_EXTRACTION_RECURRENCE, "none"\)/],
  ]) {
    assert.match(local, re, `the local cleaner lost the ${label}`);
  }
  assert.match(clean, /confidence: oneOf\(parsed\.confidence, EXTRACTION_CONFIDENCE, 'medium'\)/,
    'the server confidence default changed, so the local copy must be re-checked');
  assert.match(clean, /person: str\(parsed\.person\)\.slice\(0, 80\)/,
    'the server person cap changed, so the local copy must be re-checked');
});

check('a local capture read of nonsense is a miss rather than a crash', async () => {
  const { deps } = makeLocal([TAGS_OK, { status: 200, body: { message: { content: 'sorry, I cannot' } } }]);
  const out = await runLocal(deps, '({ requestLocalExtraction })').requestLocalExtraction('whatever', 'Monday');
  assert.equal(out, null);
});

check('the local and cloud capture vocabularies cannot drift apart', () => {
  // The local prompt is its own shorter text, so this list is the only thing tying it to the
  // server's buildExtractionPrompt. If either side gains a kind and not the other, the form
  // would silently reject a value the model is now allowed to produce.
  const ask = fs.readFileSync(path.join(root, 'api', 'ask.js'), 'utf8');
  const prompt = ask.slice(ask.indexOf('export function buildExtractionPrompt'));
  for (const kind of ['task', 'event', 'memory', 'waiting', 'openloop', 'agenda']) {
    assert.match(prompt, new RegExp(`\\b${kind}\\b`), `the server prompt lost the kind "${kind}"`);
    assert.match(js, new RegExp(`"${kind}"`), `the local vocabulary lost the kind "${kind}"`);
  }
  assert.match(prompt, /high\|medium\|low/, 'the server prompt priority list changed');
  assert.match(prompt, /none\|daily\|weekly\|monthly/, 'the server prompt recurrence list changed');
});

check('the local model is tried before the cloud, and skips the cloud rate limit', () => {
  const body = js.slice(js.indexOf('async function askAI'));
  const localCall = body.indexOf('askAIlocal(');
  const cloudCall = body.indexOf('apiFetch("/api/ask"');
  assert.ok(localCall > -1, 'askAI never tries the local model');
  assert.ok(cloudCall > -1, 'the cloud fallback is gone');
  assert.ok(localCall < cloudCall, 'the free model must be tried first');
  // MODEL_MIN_INTERVAL_MS protects a free cloud tier's quota, which does not apply to a local
  // model. Gating it would discard a free answer for no reason.
  assert.ok(localCall < body.indexOf('if (!callModel)'),
    'the local call must happen before the rate-limit gate');
});

check('the local model is a browser-side call, never a server-side provider', () => {
  // This is the whole reason the feature is client-side. A Vercel function cannot reach the
  // user's localhost, so an "ollama" entry in the server chain would look right and never work.
  const ask = fs.readFileSync(path.join(root, 'api', 'ask.js'), 'utf8');
  const chain = ask.slice(ask.indexOf('const PROVIDERS'), ask.indexOf('const PROVIDER_NAMES'));
  assert.doesNotMatch(chain, /ollama/i, 'Ollama cannot be reached from the serverless provider chain');
  assert.match(js, /LOCAL_MODEL_URL = "http:\/\/localhost:11434"/, 'the local base URL is missing');
  assert.match(html, /id="localModelSelect"/, 'the settings card needs a model picker');
  assert.match(html, /onclick="showSettingsTab\('ai'\)"/, 'the AI settings tab is missing');
});

check('a partial word still finds the item', () => {
  // "gym" must match "Renew gym membership" — the old matcher needed the whole query verbatim.
  assert.deepEqual(titles(searchApi.searchMatches('gym')), ['Renew gym membership']);
});

check('a natural question is not searched as one long phrase', () => {
  // No single title contains "what should I do today", so the old matcher returned nothing and
  // the AI was handed an arbitrary list of items instead.
  assert.ok(searchApi.searchMatches('what should I do today').length > 0, 'a plain question must still retrieve something');
});

/* ---------- Free-tier cost control ----------

   Groq's free `openai/gpt-oss-120b` allows 8K input tokens/minute. A full context is several
   thousand tokens, and the debounced handlers fire on every typing pause, so a normal search
   session could exhaust the quota in a couple of questions. The ranked local search is now the
   default answer and the model is only spent on something that genuinely reads as a question. */

const costApi = runSearch(stubDeps, '({ shouldAskModel, buildLocalAnswer, modelCallAllowed })');

check('a keyword lookup does not spend a model call', () => {
  assert.equal(costApi.shouldAskModel('gym'), false, 'a bare keyword is a lookup, not a question');
  assert.equal(costApi.shouldAskModel(''), false, 'an empty query must never call the model');
  assert.equal(costApi.shouldAskModel('atlas'), false, 'a short word is a lookup');
});

check('a real question does reach the model', () => {
  assert.equal(costApi.shouldAskModel('what did I say about the gym membership'), true,
    'a genuine question must still be answered by the model');
  assert.equal(costApi.shouldAskModel('when is the invoice due'), true, 'a due-date question qualifies');
  assert.equal(costApi.shouldAskModel('how much did I spend on'), true, 'an open-ended question qualifies');
});

check('a lookup is answered locally without spending quota', () => {
  const answer = costApi.buildLocalAnswer('gym');
  assert.ok(answer, 'a lookup must still produce an answer');
  assert.match(answer, /gym membership/i, 'the answer must name the matching item');
  assert.doesNotMatch(answer, /rate limited/i, 'a normal lookup must not warn about limits');
});

check('a question is deliberately not answered locally, so the model can improve it', () => {
  assert.equal(costApi.buildLocalAnswer('what did I say about the gym membership'), null,
    'a real question must be passed to the model rather than short-changed');
});

check('repeated model calls are throttled so the quota cannot be drained by typing', () => {
  assert.equal(costApi.modelCallAllowed(), true, 'the first call is always allowed');
  assert.equal(costApi.modelCallAllowed(), false, 'an immediate second call must be throttled');
  assert.equal(costApi.modelCallAllowed(), false, 'and a third must stay throttled');
});

check('a single model call is not sent more often than the free tier allows', () => {
  assert.match(js, /const MODEL_MIN_INTERVAL_MS = 6000;/,
    'the model must be rate limited locally, not only on the server');
  assert.match(js, /const callModel = wantsModel && modelCallAllowed\(\);/,
    'the throttled flag must actually gate the network call');
  assert.match(js, /if \(!callModel\) \{[\s\S]*?return;/,
    'a throttled or non-question query must return before any fetch is attempted');
  // The local answer must be what the user keeps, not a generic line thrown together on failure.
  assert.match(js, /const body =\s*\n?\s*localAnswer \|\|/,
    'an already-computed local answer must be reused rather than discarded');
});

check('the server bounds the context to what a free tier can actually accept', () => {
  const ask = fs.readFileSync(new URL('../api/ask.js', import.meta.url), 'utf8');
  // 30 items is several thousand tokens, which is most of Groq's 8K tokens/minute on its own.
  const maxItems = Number((ask.match(/const MAX_CONTEXT_ITEMS = (\d+);/) || [])[1]);
  assert.ok(Number.isFinite(maxItems), 'MAX_CONTEXT_ITEMS must be a number');
  assert.ok(maxItems <= 12, `context must fit a free-tier minute, found ${maxItems} items`);
});

/* ---------- Every view must render itself ----------

   Insights was the only view with no render call in switchView(): its tiles and cards were filled
   in as a side effect of renderToday(), so opening Insights first — from a deep link, a restored
   session, or simply tapping it before Today — showed empty stats and "Nothing to show yet." even
   with plenty of data. Every other view renders on switch. */

check('person and project names match case-insensitively, not with ===', () => {
  // A person saved as "ravi" with an item tagged "Ravi" showed 0 linked items and an empty modal,
  // while the duplicate check — already case-insensitive — refused to add the name again. One
  // helper, so the two paths cannot disagree again.
  assert.match(js, /const sameName = \(a, b\) =>/, 'sameName helper must exist');

  const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // Every name comparison goes through the helper; no raw === remains.
  const raw = [...code.matchAll(/i\.person === |i\.project === |=== p\.name|=== currentPersonName|knownNames\.includes\(/g)];
  assert.deepEqual(raw.map((m) => m[0]), [],
    `name matching must use sameName(), found raw comparisons: ${raw.map((m) => m[0]).join(', ')}`);

  // And each of the five sites that used === is now covered.
  const uses = (code.match(/sameName\(/g) || []).length;
  assert.ok(uses >= 8, `all name comparisons should route through sameName(), found ${uses} uses`);

  // Empty must never match, including empty against empty: an untagged item would otherwise count
  // as linked to every untagged person.
  const start = js.indexOf('const sameName = (a, b) =>');
  const src = js.slice(start, js.indexOf('\n}', start) + 2);
  const sameName = new Function(`${src}\nreturn sameName;`)();
  const cases = [
    ['Ravi', 'ravi', true], ['RAVI', 'Ravi', true], ['  ravi ', 'Ravi', true],
    ['Ravi', 'Ravi Kumar', false], ['Ravi', '', false], ['', '', false],
    [null, undefined, false], [undefined, 'Ravi', false],
  ];
  for (const [a, b, want] of cases) {
    assert.equal(sameName(a, b), want, `sameName(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
  }
});

check('a real question reaches the model even when nothing matches', () => {
  // Regression: buildLocalAnswer() returned null when there were no matches, and askAI() read null
  // as "this is a question, call the model". So on an account with no matches the logic inverted and
  // a genuine question was answered locally instead — the cost fix disabled the model for exactly
  // the case it existed for. The browser audit caught it.
  const src = betweenBlock('function buildLocalAnswer', 'function modelCallAllowed');
  // The question check must come first, or the two branches invert.
  const qAt = src.indexOf('if (shouldAskModel(q))');
  const nmAt = src.indexOf('if (!matches.length)');
  assert.ok(qAt > -1, 'buildLocalAnswer must defer for a real question');
  assert.ok(nmAt > qAt, 'the question check must precede the no-matches branch');
  assert.match(src, /if \(!matches\.length\) return "No matching items in your captures\.";/,
    'a lookup with no matches is answered locally rather than spending a model call');
});

check('a project name with an apostrophe still produces a working button', () => {
  // Proven in a real browser: the Delete handler rendered as
  //   onclick="deleteProject('i_abc','Mom&#39;s Project')"
  // and the browser decodes entities *before* compiling the handler, so it reached the parser as
  // deleteProject('i_abc','Mom's Project') — a SyntaxError. The button silently did nothing, and
  // the only trace was a console error. escapeHtml is not sufficient inside an inline handler.
  assert.match(js, /const jsStr = \(v\) => escapeHtml\(JSON\.stringify\(String\(v \?\? ""\)\)\);/,
    'jsStr helper must exist: JSON.stringify for the JS literal, escapeHtml for the attribute');

  // No inline handler may pass escaped text straight through as a single-quoted JS string again.
  for (const fn of ['deleteProject', 'openPersonModal', 'answerCaptureQuestion']) {
    const call = new RegExp(`onclick="${fn}\\([^"]*'\\$\\{escapeHtml`, 'g');
    assert.deepEqual([...js.matchAll(call)].map((m) => m[0]), [],
      `${fn} must use jsStr(), not a quoted escapeHtml()`);
  }

  // Behaviour: build the attribute the way renderProjects does, decode it the way a browser does,
  // then check the handler actually parses and receives the exact name.
  const start = js.indexOf('function escapeHtml(');
  const src = js.slice(start, js.indexOf('const jsStr'));
  const jsStr = new Function(`${src}\nconst jsStr = (v) => escapeHtml(JSON.stringify(String(v ?? "")));\nreturn jsStr;`)();
  const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g,
    (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n]);

  for (const name of ["Mom's Project", 'Home', 'Bob & Sue "Q" <x>', 'back\\slash', 'line\nbreak']) {
    const attr = `deleteProject("i_abc", ${jsStr(name)})`;
    let got;
    try {
      got = new Function('deleteProject', `return (${decode(attr)});`)((...a) => a);
    } catch (e) {
      assert.fail(`handler for ${JSON.stringify(name)} does not parse: ${e.message}`);
    }
    assert.equal(got[1], name, `the name must survive to the handler intact for ${JSON.stringify(name)}`);
    assert.equal(got[0], 'i_abc', 'the id must survive too');
  }
});

check('a project cannot be created twice under names that differ only by case or spaces', () => {
  // Confirmed in a real browser: "Home", "home" and "  Home  " all created cards, and since items
  // are matched to projects by name via sameName(), every card then showed the same items — so the
  // open count appeared two or three times for work that existed once. People already had this
  // guard; projects did not.
  const start = js.indexOf('async function addProject()');
  const src = js.slice(start, js.indexOf('\n}', start));
  assert.match(src, /if \(state\.projects\.some\(\(p\) => sameName\(p\.name, name\)\)\)/,
    'addProject must refuse a duplicate using sameName(), like addPersonManual does');
  assert.ok(src.indexOf('sameName') < src.indexOf('state.projects.unshift'),
    'the duplicate check must run before the project is added');
  // The guard must clear the input even on a refusal, so the same name is not silently re-sent.
  assert.match(src, /sameName[\s\S]*?input\.value = "";/,
    'a refused duplicate must clear the input');
});

/* ---------- Renaming and removing people and projects ----------

   Items link to a person or project by *name*, so the name is the identity. Before this there was
   no way to correct one: "Hom" stranded every item tagged with it, and a person could never be
   removed at all. These run the real functions against a stub world, so the assertions are about
   behaviour rather than about the presence of a string. */

const renameSource = [
  between('const sameName = (a, b) =>', '\n};'),
  betweenBlock('function retagItems', 'async function addProject'),
  // between() includes its end marker, which is what you want for a closing brace but not for a
  // function signature: it would leave a dangling "function renderProjects" in the source. Cut short.
  js.slice(
    js.indexOf('async function renameProject'),
    js.indexOf('function renderProjects'),
  ),
  // The real dbDeletePerson, not a stub: this test is about the record actually leaving the store,
  // and a stub that only recorded the id would have passed while the record stayed put.
  js.slice(
    js.indexOf('async function dbDeletePerson'),
    js.indexOf('async function dbDeleteGoal'),
  ),
].join('\n');
// sameName is declared inside renameSource, so it must not also be injected as a parameter.
const renameDeps = ['state', 'isArchived', 'dbSaveItem', 'dbSavePerson', 'dbSaveProject',
  'renderAll', 'renderProjects', 'closePersonModal', 'alert', 'alertDialog', 'confirmDialog', 'prompt',
  'currentPersonName', 'syncReadyPromise', 'db', 'sbUser', 'deleteStructuredRecord',
  // persistRetagged arrives with betweenBlock below, and renamePerson/mergePerson inside that block
  // both end in persistRetagged(retagItems(...)). It was never listed, so calling the real functions
  // through this harness failed on an undefined global before reaching any assertion.
  'save', 'renderNav', 'renderPeople', 'persistRetagged'];
const runRename = (deps, expr) =>
  new Function(...renameDeps, `${renameSource}\nreturn ${expr};`)(
    ...renameDeps.map((k) => deps[k]),
  );

// A fresh world per test. Every persistence call is recorded instead of performed.
const makeWorld = () => {
  const saved = { items: [], people: [], projects: [], deleted: undefined };
  const world = {
    state: {
      items: [
        { id: 'i1', title: 'Call the plumber', person: 'ravi', project: 'Home' },
        { id: 'i2', title: 'Book flights', person: '  RAVI ', project: 'home' },
        { id: 'i3', title: 'Pay Priya back', person: 'Priya', project: 'Office' },
      ],
      people: [{ id: 'p1', name: 'Ravi', notes: '', created: 1 }],
      projects: [{ id: 'j1', name: 'Home', created: 1 }],
    },
    isArchived: (i) => Boolean(i?.archivedAt || i?.archived_at),
    dbSaveItem: async (i) => { saved.items.push(i.id); },
    dbSavePerson: async (p) => { saved.people.push(p.id); },
    dbSaveProject: async (p) => { saved.projects.push(p.id); },
    renderAll: () => {},
    renderProjects: () => {},
    closePersonModal: () => {},
    // dbDeletePerson is the real one, so these are its own dependencies.
    syncReadyPromise: null,
    db: null,
    sbUser: null,
    deleteStructuredRecord: async () => true,
    save: () => {},
    renderNav: () => {},
    renderPeople: () => {},
    // Real functions record their retagged writes through here, so a rename or a merge that changed
    // items has to show up in saved.items. Nothing recorded it before, because these functions were
    // never run in this harness.
    persistRetagged: async (items) => {
      if (Array.isArray(items)) for (const i of items) saved.items.push(i.id);
    },
    alert: (m) => { world.alerted = m; },
    // alertDialog replaced alert(). The message is still recorded, so every existing
    // assert.match(world.alerted, …) below is untouched; only the call became async, and every
    // caller already was.
    alertDialog: (o) => { world.alerted = o.body || o.title || ""; return Promise.resolve(false); },
    confirmDialog: (o) => { world.confirmed = o; return Promise.resolve(true); },
    prompt: () => { throw new Error('prompt should not be reached in these tests'); },
    currentPersonName: null,
  };
  return { world, saved };
};
const peopleOf = (world) => world.state.items.map((i) => i.person);
const projectsOf = (world) => world.state.items.map((i) => i.project);

check('renaming a person carries every linked item with it', async () => {
  const { world, saved } = makeWorld();
  const api = runRename(world, '({ renamePerson })');
  await api.renamePerson('Ravi', 'Ravi Kumar');
  // The items spell the name three different ways, and all three must follow.
  assert.deepEqual(peopleOf(world), ['Ravi Kumar', 'Ravi Kumar', 'Priya']);
  assert.equal(world.state.people[0].name, 'Ravi Kumar');
  assert.deepEqual(saved.items.sort(), ['i1', 'i2'], 'only the items that changed are rewritten');
  assert.deepEqual(saved.people, ['p1']);
});

check('a case-only rename is still written through to the items', async () => {
  const { world, saved } = makeWorld();
  world.state.people[0].name = 'ravi';
  const api = runRename(world, '({ renamePerson })');
  await api.renamePerson('ravi', 'Ravi');
  assert.equal(world.state.people[0].name, 'Ravi', 'the stored spelling must be corrected');
  assert.deepEqual(peopleOf(world), ['Ravi', 'Ravi', 'Priya']);
  assert.deepEqual(saved.items.sort(), ['i1', 'i2']);
});

check('a rename refuses a blank name and a name that is already taken', async () => {
  const { world, saved } = makeWorld();
  world.state.people.push({ id: 'p2', name: 'Priya', notes: '', created: 2 });
  const api = runRename(world, '({ renamePerson })');
  await api.renamePerson('Ravi', '   ');
  // Matches on either half of the dialog. The title was "A name is required" when this was written
  // and the assertion pinned that; when the copy was reworded it failed here even though the
  // behaviour was correct. Asserting on a fixed phrase couples the test to the wording, so both
  // halves are checked and the message can keep improving.
  assert.match(`${world.alerted || ''}`, /required|name/i, 'a blank name must be refused');
  await api.renamePerson('Ravi', 'priya');
  assert.match(world.alerted || '', /already in your people list/i);
  assert.equal(world.state.people[0].name, 'Ravi', 'a refused rename must change nothing');
  assert.deepEqual(peopleOf(world), ['ravi', '  RAVI ', 'Priya']);
  assert.deepEqual(saved.items, [], 'a refused rename must not rewrite items');
});

check('renaming a project carries its items with it', async () => {
  const { world, saved } = makeWorld();
  const api = runRename(world, '({ renameProject })');
  await api.renameProject('j1', 'Home Renovation');
  assert.deepEqual(projectsOf(world), ['Home Renovation', 'Home Renovation', 'Office']);
  assert.equal(world.state.projects[0].name, 'Home Renovation');
  assert.deepEqual(saved.items.sort(), ['i1', 'i2']);
  assert.deepEqual(saved.projects, ['j1']);
});

check('deleting a person untags their items so they stop reappearing', async () => {
  // renderPeople() infers people from the items that name them, so leaving the tag behind would
  // re-create the person on the very next render and make Remove look like it had done nothing.
  const { world, saved } = makeWorld();
  const api = runRename(world, '({ deletePerson })');
  await api.deletePerson('Ravi');
  assert.deepEqual(world.state.people.map((p) => p.name), [], 'the stored record must be gone');
  assert.deepEqual(peopleOf(world), ['', '', 'Priya']);
  assert.deepEqual(
    world.state.items.filter((i) => i.person && i.person.trim()).map((i) => i.id),
    ['i3'],
    'no item may still name the removed person, or the list re-infers them',
  );
  assert.deepEqual(saved.items.sort(), ['i1', 'i2']);
});

check('cancelling the confirm keeps the person, the record and every tag', async () => {
  const { world, saved } = makeWorld();
  // Assigns confirmDialog, not confirm. The old line read `world.confirm = () => false` and kept
  // passing after the app moved to confirmDialog — because nothing was reading world.confirm any
  // more, the stub was dead, the real confirmDialog still returned true, and the person was deleted
  // in a test whose whole subject is the person surviving. A property assignment is invisible to any
  // search for the identifier it looks like.
  world.confirmDialog = () => Promise.resolve(false);
  const api = runRename(world, '({ deletePerson })');
  await api.deletePerson('Ravi');
  assert.deepEqual(world.state.people.map((p) => p.name), ['Ravi']);
  assert.deepEqual(peopleOf(world), ['ravi', '  RAVI ', 'Priya']);
  assert.deepEqual(saved.items, []);
});

check('merging two records for one person carries the items and deletes the duplicate', async () => {
  // Nothing keeps "Ravi" and "Ravi Kumar" apart: the name is typed by hand, and renderPeople() also
  // infers people straight from the item tags. Rename can only correct one of the two and leaves the
  // other behind, so merging is the repair — the survivor keeps every item and the duplicate goes.
  const { world, saved } = makeWorld();
  world.state.people[0].notes = 'Prefers mornings';
  world.state.people.push({ id: 'p2', name: 'Ravi Kumar', notes: 'Met at the climbing gym', created: 2 });
  const api = runRename(world, '({ mergePerson })');
  await api.mergePerson('Ravi', 'Ravi Kumar');
  assert.deepEqual(peopleOf(world), ['Ravi Kumar', 'Ravi Kumar', 'Priya'],
    'every spelling of the tag must follow the survivor');
  assert.deepEqual(world.state.people.map((p) => p.name), ['Ravi Kumar'],
    'the duplicate record must be deleted, not merely hidden');
  assert.deepEqual(saved.items.sort(), ['i1', 'i2'], 'only the retagged items are rewritten');
  assert.deepEqual(saved.people, ['p2'], 'the survivor is saved and the duplicate is not re-saved');
  assert.match(world.state.people[0].notes, /climbing gym/);
  assert.match(world.state.people[0].notes, /Prefers mornings/, 'notes from both sides are kept');

  // Merging the same pair again is a repeat, and must not append the notes a second time.
  await api.mergePerson('Ravi', 'Ravi Kumar');
  assert.equal(world.state.people[0].notes.match(/Prefers mornings/g).length, 1,
    'a repeated merge must not duplicate the notes');
  assert.deepEqual(world.state.people.map((p) => p.name), ['Ravi Kumar']);
});

check('a merge fills in contact details without overwriting the survivor', async () => {
  const { world } = makeWorld();
  world.state.people[0].phone = '+91 90000 00000';
  world.state.people[0].email = 'ravi@old.example';
  world.state.people[0].birthday = '1994-04-02';
  world.state.people.push({ id: 'p2', name: 'Ravi Kumar', email: 'ravi@work.example' });
  const api = runRename(world, '({ mergePerson })');
  await api.mergePerson('Ravi', 'Ravi Kumar');
  const survivor = world.state.people[0];
  assert.equal(survivor.phone, '+91 90000 00000', 'a blank field is filled from the duplicate');
  assert.equal(survivor.birthday, '1994-04-02');
  assert.equal(survivor.email, 'ravi@work.example', 'a field the survivor already has must win');
});

check('a merge refuses a self-merge, an unknown target, or a cancelled confirm', async () => {
  const { world, saved } = makeWorld();
  const api = runRename(world, '({ mergePerson })');
  await api.mergePerson('Ravi', 'ravi');
  assert.match(`${world.alerted || ''}`, /different|separate|same person/i,
    'merging a person into themselves must be refused, not silently skipped');
  await api.mergePerson('Ravi', 'Nobody');
  assert.match(`${world.alerted || ''}`, /not in your|does not exist|unknown/i);
  world.state.people.push({ id: 'p2', name: 'Ravi Kumar', created: 2 });
  // runRename() binds its dependencies when it builds the function, so a later world.confirm swap
  // would never be seen — the cancelled case needs its own instance.
  const cancelled = runRename({ ...world, confirmDialog: () => Promise.resolve(false) }, '({ mergePerson })');
  await cancelled.mergePerson('Ravi', 'Ravi Kumar');
  assert.deepEqual(world.state.people.map((p) => p.name), ['Ravi', 'Ravi Kumar'],
    'a cancelled merge must leave both records alone');
  assert.deepEqual(peopleOf(world), ['ravi', '  RAVI ', 'Priya']);
  assert.deepEqual(saved.items, [], 'a cancelled merge must not rewrite items');
  assert.deepEqual(saved.people, []);
});

check('contact details survive a sync round trip', () => {
  // The people table stores name and notes only. A phone number hung directly on the record would be
  // dropped by the server on the way out and gone by the next load, so the fields travel inside the
  // metadata column and have to be lifted back out on read.
  const src = [
    betweenBlock('function normaliseStructuredRecord', 'function mergeStructuredStateRecord'),
    betweenBlock('function buildStructuredRecordPayload', 'async function deleteStructuredRecord'),
  ].join('\n');
  const api = new Function('currentHouseholdId', 'sbUser',
    `${src}\nreturn { buildStructuredRecordPayload, normaliseStructuredRecord };`)('house-1', 'user-1');
  const person = {
    id: 'p1', name: 'Ravi', notes: 'Prefers mornings',
    phone: '+91 90000 00000', email: 'ravi@work.example', birthday: '1994-04-02',
  };
  const payload = api.buildStructuredRecordPayload('person', person);
  assert.equal(payload.metadata.phone, '+91 90000 00000', 'the phone number must be sent');
  assert.equal(payload.metadata.email, 'ravi@work.example');
  assert.equal(payload.metadata.birthday, '1994-04-02');
  assert.equal(payload.metadata.originalId, 'p1', 'the metadata the sync already relied on is intact');
  assert.equal(payload.notes, 'Prefers mornings');

  // The API hands back a row whose metadata carries them, not a record with the fields on it.
  const row = { id: 'row-1', client_id: 'p1', name: 'Ravi', notes: 'Prefers mornings', metadata: payload.metadata };
  const back = api.normaliseStructuredRecord('person', row);
  assert.equal(back.phone, '+91 90000 00000', 'a phone number must not vanish on the next load');
  assert.equal(back.email, 'ravi@work.example');
  assert.equal(back.birthday, '1994-04-02');
  assert.equal(back.id, 'p1', 'the record still keys off client_id');
  // A person saved before these fields existed has no metadata at all, and must not throw.
  assert.equal(api.normaliseStructuredRecord('person', { id: 'p2', name: 'Priya' }).phone, undefined);
  // Goals have no such fields and must not quietly gain empty ones.
  assert.equal(api.normaliseStructuredRecord('goal', { id: 'g1', title: 'Ship', metadata: {} }).phone, undefined);
});

check('the person dialog holds the contact fields and a merge control that reads them back', () => {
  const dialog = html.slice(html.indexOf('id="personModalName"'), html.indexOf('id="personItemsList"'));
  // personOwnBirthday is the "This is me" tick. It is listed here on purpose: the flag has to exist
  // in the dialog, because the Coming up card reads ownBirthday and without this control nothing in
  // the app could ever set it, so an age could never be shown however well the display maths works.
  assert.deepEqual(
    [...dialog.matchAll(/id="(person[A-Za-z]+)"/g)].map((m) => m[1]).sort(),
    ['personBirthday', 'personEmail', 'personMergeTarget', 'personModalName', 'personNotes', 'personOwnBirthday', 'personPhone'],
    'the dialog must offer phone, email, birthday, somewhere to merge to, and a way to claim it is you');

  // The fields are read by id string in script.js, so a rename on either side would save a blank
  // value and look like the details had been lost rather than never read.
  const reader = betweenBlock('function readPersonProfile', 'function fillPersonProfile');
  for (const field of ['personPhone', 'personEmail', 'personBirthday', 'personOwnBirthday']) {
    assert.match(reader, new RegExp(`"${field}"`), `${field} must be read by the id the dialog uses`);
  }

  assert.match(html, /onclick="startMergePerson\(\)"/, 'the dialog needs the merge button');
  assert.match(betweenBlock('function startMergePerson', '/* ---------- Projects'),
    /getElementById\("personMergeTarget"\)/, 'the button must read the chosen target');
  // The detail line was rebuilt as an array of fragments when the People view gained its search
  // box, so the " · " separators now come from join(" · ") rather than being written inline.
  // Asserting the rendered phrase rather than the concatenation keeps this test about the
  // behaviour — projects-probe.mjs already checks the visible text in a real browser.
  assert.match(js, /p\.contact \? "has contact details"/,
    'the people list should show who has contact details');
  assert.match(js, /\.filter\(Boolean\)\.join\(" · "\)/,
    'the people detail line is no longer assembled from its parts');

  // Names are free text, so an option built by string concatenation would break on a quote and take
  // the whole control with it — the same defect class as the inline handlers.
  const fill = betweenBlock('function fillMergeTargets', 'async function savePersonNotes');
  assert.doesNotMatch(fill, /innerHTML/, 'options must be built with the DOM API, not concatenation');
  assert.match(fill, /createElement\("option"\)/);
  assert.match(fill, /!sameName\(p\.name, name\)/, 'nobody may be offered as their own merge target');
});

check('a captured item with no kind cannot break the Today view', () => {
  // A backup edited by hand, or one predating the kind field, arrives without one. renderToday()
  // interpolated item.kind.charAt() directly, so a single kindless item threw a TypeError and left
  // the whole view half-rendered — while the two helpers on the line above already tolerated it.
  const today = between('function renderToday', 'function renderInbox');
  assert.doesNotMatch(today, /item\.kind\.charAt\(/,
    'the kind must be defaulted before it is used, not dereferenced straight off the item');
  assert.match(today, /const kind = item\.kind \|\| "text";/,
    'the kind needs the same default the other normalisers use');
  assert.match(today, /escapeHtml\(kind\.charAt\(0\)\.toUpperCase\(\)/,
    'the kind is interpolated into innerHTML, so it must be escaped like any other text');

  // And the import path must not create that situation in the first place.
  const backup = between('for (const item of incomingItems)', 'for (const p of incomingProjects');
  assert.match(backup, /if \(!item\.kind\) item\.kind = "text";/,
    'imported JSON is user-supplied and must be defaulted like itemToRow does');
});

check('removing a person covers every storage backend and has a button', () => {
  const src = between('async function dbDeletePerson', 'async function dbDeleteGoal');
  assert.match(src, /state\.people = state\.people\.filter\(\(p\) => p\.id !== id\);/,
    'the local store must drop the person, like dbDeleteProject does');
  assert.match(src, /deleteStructuredRecord\("person"/, 'Supabase sync must be covered too');
  assert.match(html, /onclick="deletePerson\(/, 'the person dialog needs a Remove button');
  assert.match(html, /onclick="startRenamePerson\(\)"/, 'the person dialog needs a Rename button');
  assert.match(js, /onclick="startRenameProject\(/, 'each project card needs a Rename button');
});

check('a goal can be renamed and its controls survive any id', () => {
  // Goals were the last entity with a create but no repair path: addGoal() set the title once and
  // renderGoals() offered only a tick and a Delete, so a mistyped goal was permanent — the same dead
  // end that the people and projects work had just closed.
  assert.match(js, /onclick="startRenameGoal\(/, 'each goal row needs a Rename button');
  const rename = between('async function renameGoal', 'function renderGoals');
  assert.match(rename, /goal\.title = next;/, 'the rename must actually write the title');
  assert.match(rename, /await dbSaveGoal\(goal\);/, 'and persist it through the shared saver');

  // The tick and Delete interpolated the id straight into a quoted string. Ids are generated today,
  // but importBackup accepts whatever id a hand-edited backup carries, and a quote in one produced a
  // handler the parser rejects — leaving that goal with no working control at all.
  const goals = between('function renderGoals', 'function logCompletion');
  assert.doesNotMatch(goals, /onclick="\w+\('\$\{g\.id\}'\)"/,
    'goal handlers must not interpolate the id into a quoted string');
  assert.match(goals, /onclick="toggleGoal\(\$\{jsStr\(g\.id\)\}\)"/, 'the tick must use jsStr');
  assert.match(goals, /onclick="deleteGoal\(\$\{jsStr\(g\.id\)\}\)"/, 'Delete must use jsStr');
  assert.match(goals, /onclick="startRenameGoal\(\$\{jsStr\(g\.id\)\}, \$\{jsStr\(g\.title\)\}\)"/,
    'Rename needs both the id and the current title');

  // Behaviour: build the attribute the way renderGoals does, decode it the way a browser does, then
  // check the handler actually parses and hands the exact id through.
  const start = js.indexOf('function escapeHtml(');
  const src = js.slice(start, js.indexOf('const jsStr'));
  const jsStr = new Function(`${src}\nreturn (v) => escapeHtml(JSON.stringify(String(v ?? "")));`)();
  const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g,
    (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n]);

  for (const id of ["o'brien", 'i_abc', 'x"y', 'back\\slash']) {
    const attr = `toggleGoal(${jsStr(id)})`;
    let got;
    try {
      got = new Function('toggleGoal', `return (${decode(attr)});`)((a) => a);
    } catch (e) {
      assert.fail(`goal handler for ${JSON.stringify(id)} does not parse: ${e.message}`);
    }
    assert.equal(got, id, `the goal id must reach the handler intact for ${JSON.stringify(id)}`);
  }
});

/* ---------- Goal depth: linked items, progress, target date ---------- */

const sameNameSource = between('const sameName = (a, b) =>', '\n};');
const goalLabelSource = betweenBlock('function goalTargetLabel', '/* A target date is typed as');
// renderGoals with its two helpers and the escaping it renders through, lifted out of the bundle so
// the assertions are about the markup that actually ships. escapeHtml and jsStr live at the foot of
// script.js, well after the goals code, so they are appended rather than sliced in place.
const escapeSource = [
  between('function escapeHtml(', '\n}'),
  js.match(/const jsStr = [^\n]*/)[0],
].join('\n');
const goalRenderSource = [
  sameNameSource,
  betweenBlock('function goalItems', 'function goalTargetLabel'),
  goalLabelSource,
  betweenBlock('function renderGoals', '/* The items linked to a goal'),
  escapeSource,
].join('\n');

const makeGoalWorld = () => {
  const el = { innerHTML: '' };
  return {
    el,
    state: {
      items: [
        { id: 'i1', title: 'Write the spec', goal: 'ship the beta properly', done: true },
        { id: 'i2', title: 'Ship it', goal: 'Ship the beta properly', done: false },
        { id: 'i3', title: 'Walk the dog', goal: 'Walk the dog', done: false },
        { id: 'i4', title: 'Archived chore', goal: 'Ship the beta properly', done: true, archivedAt: 1 },
      ],
      goals: [
        { id: 'g1', title: 'Ship the beta properly', done: false, created: Date.now() },
        { id: 'g2', title: 'Walk the dog', done: false, created: Date.now() },
        { id: 'g3', title: 'Finished thing', done: true, created: Date.now() },
      ],
      people: [],
      projects: [],
    },
    isArchived: (i) => Boolean(i?.archivedAt || i?.archived_at),
    icon: () => '<svg></svg>',
    document: { getElementById: (id) => (id === 'goalsList' ? el : null) },
  };
};
const renderGoalsWith = (world) => {
  const deps = ['state', 'isArchived', 'icon', 'document'];
  new Function(...deps, `${goalRenderSource}\nrenderGoals();`)(...deps.map((k) => world[k]));
  return world.el.innerHTML;
};

check('a goal reports the progress of the items linked to it', () => {
  // A goal used to be a title and a tick, so nothing said whether any work was actually attached to
  // it. Items link to a goal by title, exactly as they link to a project by name, and the progress
  // is read off them rather than stored.
  const html = renderGoalsWith(makeGoalWorld());

  assert.match(html, /50% complete \(1\/2\)/,
    'progress is the finished count over the items linked to this goal');
  assert.match(html, /width:50%/, 'and the bar shows it');
  assert.ok(html.includes('Write the spec') && html.includes('Ship it'),
    'the linked items are listed under the goal');
  assert.ok(html.includes('openPanel(&quot;i1&quot;)'), 'a linked item opens its panel');
  assert.ok(!html.includes('Archived chore'),
    'an archived item must not be counted or listed — it would inflate the progress');
  assert.match(html, /0% complete \(0\/1\)/, "another goal's own progress is computed separately");
  assert.equal((html.match(/No items linked yet/g) || []).length, 1,
    'a goal with nothing linked says so rather than showing an empty bar');
  assert.match(html, /Completed \(1\)/, 'a finished goal still moves to the completed group');
});

check('a target date is counted from today, not from a stale render', () => {
  const label = new Function(`${goalLabelSource}\nreturn goalTargetLabel;`)();
  const day = (offset) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  assert.equal(label({ targetDate: day(0) }), 'Due today');
  assert.equal(label({ targetDate: day(1) }), 'Due tomorrow');
  assert.equal(label({ targetDate: day(9) }), 'Due in 9 days');
  assert.equal(label({ targetDate: day(-1) }), 'Overdue by 1 day',
    'a date that has passed must say so, not count up towards it');
  assert.equal(label({ targetDate: day(-4) }), 'Overdue by 4 days');
  // A goal with no date, or one that cannot be read, must say nothing rather than "Due in 0 days".
  assert.equal(label({ targetDate: '' }), '');
  assert.equal(label({ targetDate: 'nonsense' }), '');
  assert.equal(label(null), '');

  // And the label has to reach the row, escaped like any other stored text.
  const world = makeGoalWorld();
  world.state.goals[0].targetDate = day(-2);
  world.state.goals[0].title = "Bob's beta";
  const html = renderGoalsWith(world);
  assert.match(html, /Overdue by 2 days/);
  assert.ok(html.includes('Bob&#39;s beta'),
    'a quote in a title is escaped rather than breaking the row');
});

check('a goal takes the date from the card and is only created once', async () => {
  // Two goals sharing one title would each claim the other's items and report the same progress
  // twice — the duplicate guard people and projects already had.
  const addSource = [sameNameSource, betweenBlock('async function addGoal', 'async function toggleGoal')].join('\n');
  const inputs = { newGoalInput: { value: 'Ship the beta' }, newGoalDate: { value: '2026-12-31' } };
  const saved = [];
  const state = { goals: [] };
  let n = 0;
  const addGoal = new Function('state', 'cid', 'dbSaveGoal', 'document',
    `${addSource}\nreturn addGoal;`)(state, () => `g${++n}`, async (g) => saved.push(g.id),
    { getElementById: (id) => inputs[id] });

  await addGoal();
  assert.deepEqual(saved, ['g1'], 'the goal is created through the real input');
  assert.equal(state.goals[0].targetDate, '2026-12-31', 'the card can give a goal a target date');
  assert.equal(inputs.newGoalDate.value, '', 'and the date is consumed, not inherited by the next goal');

  inputs.newGoalInput.value = '  ship the BETA ';
  await addGoal();
  assert.equal(state.goals.length, 1, 'the same title must not produce a second goal');
  assert.equal(inputs.newGoalInput.value, '', 'and the input is cleared, so it is not silently re-sent');
});

check('a target date is stored only when it is a real date', async () => {
  const world = makeGoalWorld();
  const saved = [];
  world.dbSaveGoal = async (g) => { saved.push(`${g.id}:${g.targetDate}`); };
  world.renderGoals = () => { world.rendered = true; };
  world.alertDialog = (o) => { world.alerted = o.body || o.title || ""; return Promise.resolve(false); };
  const deps = ['state', 'dbSaveGoal', 'renderGoals', 'alert', 'alertDialog'];
  const setGoalDate = new Function(...deps,
    `${betweenBlock('async function setGoalDate', 'function startSetGoalDate')}\nreturn setGoalDate;`)(
    ...deps.map((k) => world[k]));

  await setGoalDate('g1', '2026-12-31');
  assert.equal(world.state.goals[0].targetDate, '2026-12-31');
  assert.deepEqual(saved, ['g1:2026-12-31'], 'a changed date is persisted, not just held in memory');

  await setGoalDate('g1', '31/12/2026');
  assert.match(world.alerted || '', /2026-12-31/, 'anything but YYYY-MM-DD is refused');
  assert.equal(world.state.goals[0].targetDate, '2026-12-31', 'a refused date changes nothing');

  await setGoalDate('g1', '2026-02-31');
  assert.equal(world.state.goals[0].targetDate, '2026-12-31',
    'a day that does not exist must not be stored — the Date parser rolls it into March');

  await setGoalDate('g1', '   ');
  assert.equal(world.state.goals[0].targetDate, '', 'blank clears the date instead of stranding it');

  await setGoalDate('nope', '2026-12-31');
  assert.equal(saved.length, 2, 'an unknown goal is ignored rather than creating one');
});

check('renaming a goal carries its linked items and refuses a title already in use', async () => {
  const goalSource = [
    renameSource,
    js.slice(js.indexOf('async function renameGoal'), js.indexOf('function startRenameGoal')),
  ].join('\n');
  const deps = [...renameDeps, 'dbSaveGoal', 'renderGoals'];
  const saved = [];
  const world = {
    state: {
      items: [
        { id: 'i1', title: 'Spec', goal: 'ship the beta' },
        { id: 'i2', title: 'Ship it', goal: 'Ship The Beta' },
        { id: 'i3', title: 'Walk', goal: 'Walk the dog' },
      ],
      goals: [{ id: 'g1', title: 'Ship the beta', created: 1 }, { id: 'g2', title: 'Walk the dog', created: 1 }],
      people: [],
      projects: [],
    },
    isArchived: (i) => Boolean(i?.archivedAt || i?.archived_at),
    dbSaveItem: async (i) => { saved.push(i.id); },
    dbSaveGoal: async (g) => { saved.push(`goal:${g.id}`); },
    dbSavePerson: async () => {},
    dbSaveProject: async () => {},
    renderAll: () => {},
    renderProjects: () => {},
    renderGoals: () => {},
    closePersonModal: () => {},
    alert: (m) => { world.alerted = m; },
    alertDialog: (o) => { world.alerted = o.body || o.title || ""; return Promise.resolve(false); },
    confirmDialog: () => Promise.resolve(true),
    prompt: () => { throw new Error('the prompt is not reached when setGoalDate is called directly'); },
    currentPersonName: null,
    syncReadyPromise: null,
    db: null,
    sbUser: null,
    deleteStructuredRecord: async () => true,
    save: () => {},
    renderNav: () => {},
    renderPeople: () => {},
  };
  const renameGoal = new Function(...deps, `${goalSource}\nreturn renameGoal;`)(...deps.map((k) => world[k]));

  await renameGoal('g1', 'Ship v1');
  assert.equal(world.state.goals[0].title, 'Ship v1');
  assert.deepEqual(world.state.items.map((i) => i.goal), ['Ship v1', 'Ship v1', 'Walk the dog'],
    'every item carrying the old title follows the rename, however it was capitalised');
  assert.deepEqual(saved, ['goal:g1', 'i1', 'i2'], 'only the retagged items are rewritten');

  const before = world.state.goals.map((g) => g.title);
  await renameGoal('g1', 'walk the DOG');
  assert.match(world.alerted || '', /already a goal/i);
  assert.deepEqual(world.state.goals.map((g) => g.title), before, 'a refused rename changes nothing');
  assert.equal(world.state.items[0].goal, 'Ship v1', 'and it must not retag anything');

  await renameGoal('g1', '  ');
  assert.match(world.alerted || '', /needs a title/i);
  assert.equal(world.state.goals[0].title, 'Ship v1');
});

check('a goal target date survives a sync round trip', () => {
  // goals has a title, description, status and metadata — and no target-date column, exactly like the
  // people table has no phone. A field hung on the record is dropped by the server on the way out.
  const src = [
    betweenBlock('function normaliseStructuredRecord', 'function mergeStructuredStateRecord'),
    betweenBlock('function buildStructuredRecordPayload', 'async function deleteStructuredRecord'),
  ].join('\n');
  const api = new Function('currentHouseholdId', 'sbUser',
    `${src}\nreturn { buildStructuredRecordPayload, normaliseStructuredRecord };`)('house-1', 'user-1');

  const payload = api.buildStructuredRecordPayload('goal',
    { id: 'g1', title: 'Ship the beta', done: false, targetDate: '2026-12-31' });
  assert.equal(payload.metadata.targetDate, '2026-12-31', 'the target date must be sent');
  assert.equal(payload.metadata.done, false, 'the done flag that was already there is untouched');
  assert.equal(payload.status, 'active');

  // The row that comes back has it inside metadata, so it has to be lifted out again on read.
  const row = { id: 'row-1', client_id: 'g1', title: 'Ship the beta', status: 'active', metadata: payload.metadata };
  const back = api.normaliseStructuredRecord('goal', row);
  assert.equal(back.targetDate, '2026-12-31', 'a target date must not vanish on the next load');
  assert.equal(back.id, 'g1', 'the goal still keys off client_id');
  // A goal saved before target dates existed has no metadata at all, and must not throw.
  assert.equal(api.normaliseStructuredRecord('goal', { id: 'g2', title: 'Walk the dog' }).targetDate, undefined);
  // And a person must not pick up a goal's fields.
  assert.equal(api.normaliseStructuredRecord('person',
    { id: 'p1', name: 'Ravi', metadata: { targetDate: '2026-12-31' } }).targetDate, undefined);
});

check('the depth fields are wired to real controls, and the tag reaches the server', () => {
  // These are the only places a target date and a goal tag are set, so a rename of either id would
  // save a blank value and look like the data had been lost rather than never read.
  assert.match(html, /id="newGoalDate"[\s\S]{0,80}?type="date"/,
    'the new-goal card needs an optional target date');
  assert.match(html, /id="editGoal"/, 'the item dialog needs a Goal field');
  assert.match(html, /id="panelGoal"/, 'the item panel should say which goal an item is on');

  const add = between('async function addGoal', 'async function toggleGoal');
  assert.match(add, /getElementById\("newGoalDate"\)/, 'addGoal must read the date it was given');
  assert.match(add, /dateInput\.value = "";/, 'and clear it afterwards');
  assert.match(add, /sameName\(g\.title, title\)/, 'two goals with one title would each claim the same items');
  assert.ok(add.indexOf('sameName') < add.indexOf('state.goals.unshift'),
    'the duplicate check must run before the goal is added');

  const save = betweenBlock('async function saveEdit', 'async function toggleCurrentTaskArchive');
  assert.match(save, /item\.goal = document\.getElementById\("editGoal"\)\.value;/,
    'choosing a goal in the item dialog has to write it onto the item');
  const open = between('function openEditModal', 'function closeEditModal');
  assert.match(open, /goalSel\.value = item\.goal \|\| "";/, 'the dialog must show the item\'s current goal');
  assert.match(open, /state\.goals\s*\n\s*\.map\(/, 'and offer the goals that exist');
  assert.match(open, /escapeHtml\(g\.title\)/, 'a title is user text, so the option text is escaped');

  // The tag has to travel with the item. items has real person and project columns but no goal one, so
  // the goal rides the entry and task draft metadata, and the flat row must not grow a key the table
  // does not have — PostgREST rejects the whole upsert over a single unknown column.
  assert.match(between('function itemSnapshot', 'function itemToRow'), /goal: item\.goal \|\| "",/,
    'the local snapshot carries the tag, which is what the offline queue and the backup hold');
  assert.match(betweenBlock('function buildEntryDraftFromItem', 'function buildTaskDraftFromItem'),
    /goal: item\.goal \|\| null[,;]/);
  assert.match(betweenBlock('function buildTaskDraftFromItem', 'async function dbSaveItem'),
    /goal: item\.goal \|\| null[,;]/);
  assert.doesNotMatch(between('function itemToRow', 'function rowToItem'), /goal: item\.goal/,
    'items has no goal column, so the flat row must not claim one');
  assert.match(betweenBlock('function goalItems', 'function goalTargetLabel'), /!isArchived\(i\)/,
    'an archived item must not count towards progress');

  // The Date button builds a handler from the id and the stored date, so it has to use jsStr.
  assert.match(between('function renderGoals', 'function logCompletion'),
    /onclick="startSetGoalDate\(\$\{jsStr\(g\.id\)\}, \$\{jsStr\(g\.targetDate \|\| ""\)\}\)"/,
    'the Date button must carry the id and the current date, both through jsStr');
});


check('no inline handler interpolates a value into a quoted JS string', () => {
  // The apostrophe bug that killed the project Delete buttons, then the goal controls, then the
  // person chip and the Memory rows, was always the same shape: onX="fn('${value}')". A quote in the
  // value reaches the parser as a SyntaxError and the control silently does nothing. Every such site
  // now goes through jsStr(). This scan covers both files, so a handler added to index.html counts.
  const events = ['onclick', 'oninput', 'onchange', 'onkeydown', 'onkeyup', 'onfocus', 'onblur',
    'onsubmit', 'onerror', 'onplay', 'onended'];
  const attr = new RegExp(`(${events.join('|')})\\s*=\\s*"(?:[^"\\\\]|\\\\.)*"`, 'g');
  const bad = [];
  for (const [name, source] of [['script.js', js], ['index.html', html]]) {
    for (const m of source.matchAll(attr)) {
      const body = m[0].slice(m[0].indexOf('"') + 1, -1);
      for (const h of body.matchAll(/\$\{([^}]*)\}/g)) {
        // A hole that is the whole attribute value is a handler expression, e.g. onclick="${c.onclick}",
        // not a quoted literal — the chip builds its own handler and this only places it.
        if (h.index === 0 && h[0].length === body.length) continue;
        const quoted = /['"`]/.test(body[h.index - 1] || '') && /['"`]/.test(body[h.index + h[0].length] || '');
        if (!quoted) continue;
        if (!/jsStr\s*\(/.test(h[1])) bad.push(`${name}: ${m[0]}  <- ${h[1]}`);
        // jsStr already returns a quoted JS string, so wrapping it in quotes passes "\"id\"" not "id".
        else bad.push(`${name}: ${m[0]}  <- jsStr double-quoted`);
      }
    }
  }
  assert.deepEqual(bad, [],
    `these interpolations must go through jsStr() and must not be wrapped in quotes:\n${bad.join('\n')}`);
});

check('the related-chips list does not dereference a missing kind', () => {
  // renderToday was fixed for exactly this; the same r.kind.charAt() survived here, and it is worse:
  // renderRelatedChips runs before the panel opens, so ONE kindless item made the item impossible to
  // open at all — the probe showed a TypeError and an empty chip list.
  const chips = between('function renderRelatedChips', 'function closePanel');
  assert.doesNotMatch(chips, /\br\.kind\.charAt\(/,
    'the kind must be defaulted before use, the way renderToday does it');
  assert.match(chips, /const kind = r\.kind \|\| "text";/, 'related items need the same default');
  assert.match(chips, /escapeHtml\(r\.title\)/, 'the chip label is injected as HTML, so escape the title');
  assert.match(chips, /escapeHtml\(kind\.charAt\(0\)/, 'so must the chip tag');
  assert.match(chips, /onclick: `closePanel\(\);openPanel\(\$\{jsStr\(r\.id\)\}\)`/,
    'the chip handler must pass the id through jsStr');
  assert.match(chips, /openPersonModal\(null,\$\{jsStr\(item\.person\)\}\)/,
    'the person chip must not quote an escapeHtml() result');
});

check('every view is rendered when it is opened, not as a side effect of another', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const views = [...html.matchAll(/id="view-(\w+)"/g)].map((m) => m[1]);
  assert.ok(views.length > 0, 'no views found in index.html');

  const switchView = js.slice(js.indexOf('function switchView'), js.indexOf('function syncSidebarMode'));
  // `today` is the landing view and renders on load; `logout` is a static card with no data.
  const dataDriven = views.filter((v) => v !== 'today' && v !== 'logout');
  const missing = dataDriven.filter((v) => !switchView.includes(`id === "${v}"`));
  assert.deepEqual(missing, [], `views with no render call in switchView(): ${missing.join(', ')}`);
});

check('the Insights view renders itself rather than borrowing renderToday', () => {
  assert.match(js, /function renderInsights\(\)/, 'renderInsights must exist');
  assert.match(js, /if \(id === "insights"\) renderInsights\(\);/,
    'switchView must render Insights when it is opened');

  // The full view owns #insightsFull and #insightsStats. If renderToday still wrote them, the bug
  // would come straight back the moment anyone reordered the two.
  const insights = js.slice(js.indexOf('function renderInsights'), js.indexOf('function getInsights'));
  assert.match(insights, /getElementById\("insightsFull"\)/, 'renderInsights owns the full card');
  assert.match(insights, /getElementById\("insightsStats"\)/, 'renderInsights owns the stat tiles');

  const today = js.slice(js.indexOf('function renderToday'), js.indexOf('function renderInsights'));
  assert.doesNotMatch(today, /getElementById\("insightsFull"\)/,
    'renderToday must not fill the Insights view as a side effect');
  assert.doesNotMatch(today, /getElementById\("insightsStats"\)/,
    'renderToday must not fill the Insights stat tiles as a side effect');
});

check('insight text is escaped, because it is built from user-supplied titles', () => {
  // getInsights() interpolates item titles, project names and person names into its strings, so
  // every render site must escape. The Today strip did not, which was a latent injection.
  const strip = js.slice(js.indexOf('function renderToday'), js.indexOf('function renderInsights'));
  assert.match(strip, /insight-title">\$\{escapeHtml\(i\.title\)\}/,
    'the Today insight strip must escape the title');
  assert.match(strip, /insight-sub">\$\{escapeHtml\(i\.sub\)\}/,
    'the Today insight strip must escape the sub text');
  const full = js.slice(js.indexOf('function renderInsights'), js.indexOf('function getInsights'));
  assert.match(full, /insight-title">\$\{escapeHtml\(i\.title\)\}/,
    'the Insights view must escape the title');
});

/* ---------- No .single() on a query that can legitimately match nothing ----------

   PostgREST answers `.single()` with HTTP 406 PGRST116 when zero rows come back, not with a null
   row. Every one of these queries is reachable with no matching row — a new account has no profile,
   a mistyped invite code matches no household — so each was logging a 406 on a normal path. The
   browser check that found this reported: "failures on a SECOND Settings visit: 1  406 .../profiles". */

check('read queries that can match no row use maybeSingle, not single', () => {
  // Strip comments before counting: the code carries comments that explain why .single() is wrong,
  // and those mention the method by name. Counting raw text would count the explanation, not a call.
  const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const singleCalls = (code.match(/\.single\(\)/g) || []).length;
  const insertSingle = /insert\([^)]*\)[\s\S]{0,80}?\.single\(\)/.test(code);
  assert.ok(insertSingle, 'the household insert should still use .single() — it always returns one row');
  assert.equal(singleCalls, 1, `only the guaranteed-row insert may use .single(), found ${singleCalls}`);
  // And the reason must be written down, so the next reader does not "fix" it back.
  assert.match(js, /maybeSingle\(\)[^\n]*not single\(\)|not single\(\)[^\n]*maybeSingle\(\)/,
    'the reason for maybeSingle() must be documented next to the call');
});

check('a new account with no profile row is a normal state, not an error', () => {
  const loadProfile = js.slice(js.indexOf('async function loadProfile'), js.indexOf('function updateAvatarDisplay'));
  assert.match(loadProfile, /\.from\("profiles"\)[\s\S]*?\.maybeSingle\(\)/,
    'the profile read must use maybeSingle()');
  assert.match(loadProfile, /const profile = data \|\| \{/,
    'and must still fall back to defaults when there is no row');
});

check('an invalid invite code reports the message instead of a 406', () => {
  // Slice to the next top-level function after joinHousehold. Joining to persistMembershipToBackend
  // looks right but that function is defined *earlier* in the file, so the slice is empty and the
  // assertions below would silently pass or fail for the wrong reason.
  const start = js.indexOf('async function joinHousehold');
  const end = js.indexOf('\nfunction ', start + 10);
  const raw = js.slice(start, end > start ? end : start + 1200);
  assert.ok(raw.includes('joinHousehold'), 'joinHousehold must exist');
  // Strip comments: a multi-line comment between .eq() and .maybeSingle() is the whole reason this
  // test exists, and matching across raw text would not survive it.
  const join = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.match(join, /\.eq\("invite_code", code\)[\s\S]*?\.maybeSingle\(\)/,
    'the invite-code lookup must use maybeSingle() so the "Invalid invite code." branch is reachable');
  assert.match(join, /msg\.textContent = "Invalid invite code\.";/,
    'the invalid-code message must still be shown to the user');
  // The branch must actually be reachable, i.e. the null check has to come after the query.
  const queryAt = join.indexOf('.maybeSingle()');
  const checkAt = join.indexOf('if (!house)');
  assert.ok(queryAt > -1 && checkAt > queryAt, 'the !house guard must follow the query to be reachable');
});

check('loadProfile does not re-fetch the user it already has in memory', () => {
  const loadProfile = js.slice(js.indexOf('async function loadProfile'), js.indexOf('function updateAvatarDisplay'));
  assert.doesNotMatch(loadProfile, /sb\.auth\.getUser\(\)/,
    'reading the email back from /auth/v1/user is a redundant round trip — the session has it');
  assert.match(loadProfile, /const email = currentUserEmail \|\| "";/,
    'the email must come from the session already held in memory');
  assert.match(js, /let currentUserEmail = "";/, 'currentUserEmail must be declared');
  assert.match(js, /currentUserEmail = session\.user\.email \|\| "";/,
    'currentUserEmail must be set from the session on sign-in');
  assert.match(js, /currentUserEmail = "";/,
    'and cleared on sign-out so a stale address cannot be shown to the next user');
});

check('applyFormatPrefs is not called twice in a row', () => {
  const loadProfile = js.slice(js.indexOf('async function loadProfile'), js.indexOf('function updateAvatarDisplay'));
  const calls = (loadProfile.match(/applyFormatPrefs\(/g) || []).length;
  assert.equal(calls, 1, `applyFormatPrefs must run once per load, found ${calls}`);
});

check('matches are ranked, not in insertion order', () => {
  assert.deepEqual(titles(searchApi.searchMatches('proposal')), ['Draft Atlas proposal']);
});

check('the AI context leads with the best match', () => {
  const pool = searchApi.askContextPool('atlas');
  assert.ok(pool.length > 0, 'ask context must not be empty for a matching query');
  assert.equal(pool[0].title, 'Draft Atlas proposal', 'the best match must lead the context');
});

check('archived items never enter search or the AI context', () => {
  const ids = [...searchApi.searchMatches('gym'), ...searchApi.askContextPool('gym')].map((i) => i.id);
  assert.ok(!ids.includes('e'), 'an archived item leaked into the results');
});

check('the AI context stays inside the provider token limit', () => {
  const many = { ...stubDeps, state: { items: Array.from({ length: 200 }, (_, n) => ({ id: `x${n}`, kind: 'task', title: `Item ${n}`, created: n })) } };
  const pool = runSearch(many, 'askContextPool("item")');
  assert.ok(pool.length > 0 && pool.length <= 20, `context pool must stay small, got ${pool.length}`);
});

check('natural words map to the values the app stores', () => {
  // "urgent" is typed; priority is stored as "high". Without the alias map this finds nothing.
  assert.ok(titles(searchApi.searchMatches('urgent')).includes('Renew gym membership'),
    '"urgent" must match an item whose priority is stored as high');
  // "blocked" is typed; the status is stored as "waiting".
  assert.ok(titles(searchApi.searchMatches('blocked')).includes('Water plants'),
    '"blocked" must match an item whose status is stored as waiting');
});

check('a broad question still gets enough context to answer', () => {
  // One keyword match must not leave the model with a single item to reason about.
  const pool = searchApi.askContextPool('what i do now');
  assert.ok(pool.length >= 4, `broad questions need real context, got ${pool.length}`);
  assert.ok(!pool.some((i) => i.id === 'e'), 'archived filler leaked into the context');
  assert.equal(new Set(pool.map((i) => i.id)).size, pool.length, 'the context must not repeat an item');
});

check('the checklist is searchable and reaches the model', () => {
  // "repot" only exists inside a checklist step, so it is invisible without that field.
  assert.ok(titles(searchApi.searchMatches('repot')).includes('Water plants'),
    'checklist steps must be searchable');
});

check('the AI prompt carries the date and the workflow state', () => {
  // Without the date "what is due today" is unanswerable; without status/project the model
  // cannot reason about workflow state at all, because those fields never reached it.
  const askSource = js.slice(js.indexOf('function buildAskPrompt'));
  assert.match(askSource, /function buildAskPrompt\(q, items, today\)/, 'buildAskPrompt must take the date');
  assert.match(askSource, /Today is \$\{today\}/, 'the prompt must state the current date');
  assert.match(askSource, /item\.status/, 'the prompt must carry the item status');
  assert.match(askSource, /item\.project/, 'the prompt must carry the project');
  const server = fs.readFileSync(path.join(root, 'api/ask.js'), 'utf8');
  assert.match(server, /const currentDate = String\(today/, 'the API must prefer the client date');
  assert.match(server, /item\.status/, 'buildContextLine must render the status');
  assert.match(server, /item\.project/, 'buildContextLine must render the project');
});

check('a slow answer cannot overwrite a newer one', () => {
  assert.match(js, /let askRequestSeq = 0;/, 'askRequestSeq missing');
  assert.match(js, /const isSuperseded = \(\) =>/, 'the superseded-response guard is missing');
  const ask = js.slice(js.indexOf('async function askAI'));
  const writes = (ask.match(/\bshow\(`/g) || []).length;
  assert.ok(writes >= 4, `every answer write must go through show(), found ${writes}`);
});

check('a re-rendered dropdown cannot discard the answer already on screen', () => {
  // Regression: runSearch() rebuilds the dropdown markup on every keystroke, which detaches the
  // #searchAskSlot node askAI had captured. The old guard tested `slot.isConnected` and threw the
  // answer away, so the dropdown sat on "Thinking…" forever — the real cause of a search that
  // "does not work". The slot must now be re-resolved by id, and only a *newer* call may discard.
  const ask = js.slice(js.indexOf('async function askAI'), js.indexOf('function readAskError'));
  assert.doesNotMatch(ask, /isConnected/, 'a detached node must not be treated as a stale answer');
  assert.doesNotMatch(ask, /isStale/, 'the old disconnect-based guard must be gone');
  assert.match(ask, /const mountId = opts\.mount \? opts\.mount\.id : "aiAnswerSlot"/,
    'the mount must be identified so it can be re-resolved');
  assert.match(ask, /const slot = \(\) => \(mountId \? document\.getElementById\(mountId\) : null\)/,
    'the slot must be looked up live rather than captured once');
  assert.match(ask, /const isSuperseded = \(\) => ticket !== askRequestSeq;/,
    'only a newer call may discard an answer, not a re-render');
  // The dropdown must also carry a finished answer across a re-render.
  assert.match(js, /const previousAnswer = document\.getElementById\("searchAskSlot"\)\?\.innerHTML/,
    'a finished answer must survive the hit list being re-rendered');
});

check('multi-line AI answers keep their line breaks', () => {
  const style = css.match(/\.ask-answer\s*\{[^}]*\}/);
  assert.ok(style, '.ask-answer block missing');
  assert.match(style[0], /white-space:\s*pre-wrap/, 'answers collapse into one run-on line without pre-wrap');
});

check('dictation language is chosen, not inherited from the browser', () => {
  // navigator.language meant a Tamil or Hindi speaker got English transcription.
  assert.match(html, /id="voiceLangRow"/, 'the language picker is missing from the capture sheet');
  assert.match(js, /const VOICE_LANGUAGES = \[/, 'VOICE_LANGUAGES is missing');
  for (const tag of ['ta-IN', 'hi-IN', 'te-IN', 'kn-IN', 'ml-IN', 'en-IN']) {
    assert.match(js, new RegExp(tag), `${tag} is not offered`);
  }
  // The recogniser must be told which language to use.
  assert.match(js, /recognition\.lang = captureVoiceLang;/, 'the recogniser ignores the chosen language');
  assert.doesNotMatch(js, /recognition\.lang = navigator\.language/, 'dictation still falls back to navigator.language');
  // Rendering the picker on open is what makes it usable.
  assert.match(js, /function renderVoiceLanguages\(\)/, 'renderVoiceLanguages is missing');
  assert.match(js, /renderVoiceLanguages\(\);/, 'the language picker is never rendered');
  // The language is stored with the capture so a transcript can be read back later. It is keyed on
  // the channel, not the kind: a dictated note read as a task is still a voice note underneath.
  assert.match(js, /language: channel === "voice" && captureVoiceLanguage/, 'the dictated language is not saved');
});

/* Everything in the stylesheet that is NOT inside an @media block.
 *
 * The intent of the checks below is "this rule must exist unconditionally, not only on a phone".
 * They used to ask for `css.slice(0, css.indexOf('@media (max-width'))`, which silently assumed
 * no media query appears before the rules being checked — so adding one `@media (max-width: 480px)`
 * block near the top of the file for an unrelated feature made two language-picker checks report
 * the base rules as missing, when they were present and fine all along.
 *
 * This strips the media blocks by brace count instead, so the answer no longer depends on where
 * anything happens to sit in the file. */
function cssOutsideMediaQueries(source) {
  let out = '';
  let depth = 0;
  let i = 0;
  while (i < source.length) {
    const at = source.indexOf('@media', i);
    if (at === -1) { out += depth ? '' : source.slice(i); break; }
    if (!depth) out += source.slice(i, at);
    // Walk the block, counting braces, so a nested brace or a string cannot end it early.
    const open = source.indexOf('{', at);
    if (open === -1) break;
    let d = 0;
    let j = open;
    for (; j < source.length; j += 1) {
      if (source[j] === '{') d += 1;
      else if (source[j] === '}') { d -= 1; if (d === 0) { j += 1; break; } }
    }
    i = j;
  }
  return out;
}
const cssBaseRules = cssOutsideMediaQueries(css);

check('the language picker is styled on desktop, not only on phones', () => {
  // Styles added inside the 900px block would leave the desktop capture sheet unstyled.
  assert.match(cssBaseRules, /\.voice-lang-block\s*\{/, '.voice-lang-block must have a base rule');
  assert.match(cssBaseRules, /#voiceLangRow\s*\{/, '#voiceLangRow must have a base rule');
});

check('image text reading is local, opt-in and cannot break capture', () => {
  assert.match(html, /id="imageOcrBtn"/, 'the read-text button is missing');
  assert.match(html, /id="imageOcrLangRow"/, 'the OCR language picker is missing');
  assert.match(js, /async function runImageOcr\(\)/, 'runImageOcr is missing');
  // It must be free and private: the engine comes from a CDN, not from an AI provider key.
  assert.match(js, /tesseract\.js@5/, 'the OCR engine is not the local Tesseract build');
  assert.doesNotMatch(js, /runImageOcr[\s\S]{0,400}GROQ_API_KEY/, 'OCR must not call a paid provider');
  // Opt-in: the library is only fetched when the button is pressed, never on page load.
  assert.match(js, /function loadOcrEngine\(\)/, 'the lazy loader is missing');
  assert.match(js, /document\.createElement\("script"\)/, 'the engine must be injected on demand');
  assert.doesNotMatch(html, /tesseract/i, 'OCR must not load on every page view');
  // Failure must be survivable, so a blocked CDN cannot break the capture sheet.
  assert.match(js, /catch \(error\)[\s\S]{0,400}?You can still type the note yourself\./, 'a failed read must still leave capture usable');
  // The recognised text must re-enter the existing smart-capture pipeline, not a new path.
  assert.match(js, /onCaptureInput\(\);[\s\S]{0,80}\} catch \(error\)/, 'OCR text must go through onCaptureInput');
  assert.match(js, /ocrText: channel === "image"/, 'the recognised text must be saved with the capture');
});

/* The image sheet was usable but not finishable. Reading text fetches a ~11 MB language pack on
   first use; nothing reported progress, nothing could be cancelled and nothing timed out, so a slow
   or stalled connection left the button on "Reading…" for ever. These pin the recovery paths, not
   the happy path, because the happy path was never the problem. */

check('a slow or stalled image read can be seen, cancelled and given up on', () => {
  // A first run downloads ~11 MB. Saying so is the difference between a wait and a fault.
  assert.match(js, /first run|one-time download|downloads once/i, 'the one-time ~11 MB download is not disclosed');
  // Timeout: a request that neither loads nor errors must not hold the promise open for ever.
  assert.match(js, /function withTimeout\(/, 'there is no timeout helper');
  assert.match(js, /withTimeout\(\s*loadOcrEngine\(\)/, 'the engine load is not bounded by a timeout');
  // Cancel: the button is disabled while busy, so there must be a second control to abort.
  assert.match(html, /id="imageOcrCancelBtn"/, 'there is no way to cancel a long read');
  assert.match(js, /function cancelImageOcr\(\)/, 'cancelImageOcr is missing');
  assert.match(js, /ocrAbort\s*=/, 'cancelling must actually abort the in-flight work');
  // Give up: every long wait needs a ceiling, or the sheet is unusable until reload.
  assert.match(js, /OCR_LOAD_TIMEOUT_MS/, 'the engine load has no explicit budget');
});

check('the image engine is warmed before the button is pressed', () => {
  assert.match(js, /function warmOcrEngine\(\)/, 'warmOcrEngine is missing');
  // Warming on sheet open is what turns an 11 MB stall into a background one.
  assert.match(js, /function openCapture\(\)[^]*?warmOcrEngine\(\)/, 'opening the sheet does not warm the engine');
  // A background warm must never surface a failure as an error the user has to dismiss.
  assert.match(js, /warmOcrEngine[\s\S]{0,600}catch/, 'a failed warm must be swallowed');
});

check('the camera opens directly instead of only the gallery', () => {
  assert.match(html, /id="imageCameraInput"/, 'there is no separate camera input');
  // capture="environment" is what makes a phone open the rear camera rather than the file browser.
  const cameraInput = html.match(/<input[^>]*id="imageCameraInput"[^>]*>/);
  assert.ok(cameraInput, 'the camera input is malformed');
  assert.match(cameraInput[0], /capture="environment"/, 'the camera input must open the camera directly');
  assert.match(cameraInput[0], /accept="image\/\*"/, 'the camera input must still accept images only');
  // Two intents, because "photo or library" is one ambiguous control on a phone.
  assert.match(html, /id="imageGalleryInput"/, 'the gallery input is missing');
  assert.match(html, /id="imageCameraBtn"/, 'the take-photo button is missing');
  assert.match(html, /id="imageGalleryBtn"/, 'the choose-photo button is missing');
});

check('recording and transcribing happen together in one tap', () => {
  // Web Speech API reads the live microphone and cannot be handed a recorded blob, so the two
  // must run side by side or "record" never becomes text.
  const recorder = js.match(/async function toggleVoiceRecording\(\)[\s\S]*?\n\}/);
  assert.ok(recorder, 'toggleVoiceRecording is missing');
  assert.match(recorder[0], /MediaRecorder/, 'the audio recording is missing');
  assert.match(recorder[0], /startVoiceTranscription|startCaptureTranscription/, 'recording does not start transcription');
  // Recognition is best-effort: a browser without it must still record.
  assert.match(js, /function startVoiceTranscription\(/, 'startVoiceTranscription is missing');
});

check('a recording with no live transcript can be read privately on the device', () => {
  // The Web Speech API is absent in Firefox and unreliable in forks, and it sends audio to a vendor
  // server. Whisper-via-transformers.js is the private, on-device fallback: it reads the recording
  // MediaRecorder already kept, which the live API cannot, so it is a real second path.
  assert.match(js, /function loadSpeechEngine\(/, 'loadSpeechEngine is missing');
  assert.match(js, /async function transcribeRecordingLocally\(/, 'transcribeRecordingLocally is missing');
  assert.match(js, /automatic-speech-recognition/, 'the Whisper ASR pipeline is not used');
  // Multilingual: the base name (no ".en") is what covers Tamil/Hindi/Telugu/Kannada/Malayalam.
  assert.match(js, /whisper-tiny/, 'the multilingual Whisper model is not pinned');
  assert.doesNotMatch(js, /whisper-tiny\.en/, 'the English-only Whisper model would drop Indian languages');
  // The private engine must be lazy: fetched on first use, never on startup.
  assert.doesNotMatch(html, /@huggingface\/transformers/, 'the speech engine must not load on every page view');
  assert.match(html, /id="voiceLocalSttBtn"/, 'the on-device reader has no entry point in the sheet');
  // Offered only when the live recogniser came back empty and the recorder produced an audio blob,
  // then cleared on every fresh sheet.
  assert.match(js, /setVoiceLocalSttVisible\(voiceRecordingWasLive\s*&&\s*Boolean\(pendingBlob\)\)/,
    'the reader must be offered only when a recording is available after empty live recognition');
  assert.match(js, /setVoiceLocalSttVisible\(false\)/, 'the reader is never hidden again');
  // Its words enter the same capture pipeline as the live path, or they are just an attachment.
  // The window is bounded so the call cannot drift into some other function, but generous enough
  // for the function's own comments (the gap measured ~1.7 KB).
  assert.match(js, /transcribeRecordingLocally[\s\S]{0,2600}applyVoiceTranscript\(/, 'the on-device transcript never reaches the pipeline');
});

check('what the voice and image were understood as reaches the capture box', () => {
  // The transcript is the payload; without it the recording is just an attachment.
  assert.match(js, /voiceTranscript/, 'the transcript is not stored anywhere');
  assert.match(js, /voiceTranscript[\s\S]{0,900}onCaptureInput\(\)/, 'the transcript must enter the capture pipeline');
  // Partial results while recording: otherwise the user cannot tell it is hearing them.
  assert.match(js, /interimResults\s*=\s*true/, 'partial transcription is off, so nothing shows while speaking');
  assert.match(js, /onCaptureInput\(\)/, 'onCaptureInput is the pipeline entry point');
  // A silent recording must say so rather than saving an empty capture.
  assert.match(js, /nothing was heard|No speech|transcript is empty|did not catch/i, 'a silent recording has no message');
});

check('the OCR language picker is styled and reset with the capture sheet', () => {
  assert.match(cssBaseRules, /#voiceLangRow\s*\{/, 'language chip styles are missing');
  assert.match(js, /renderOcrLanguages\(\);/, 'the OCR language picker is never rendered on open');
  assert.match(js, /imageOcrText = "";[\s\S]{0,200}?renderOcrLanguages\(\);/, 'OCR state must reset when the sheet opens');
});

check('smart capture is no longer regex-only, and the local rules still run first', () => {
  // The old path only tried window.claude (which never exists on Vercel) and then fell back to
  // regex, so capture never actually used the model even though /api/ask worked.
  assert.match(js, /async function requestModelExtraction\(text\)/, 'the model extraction call is missing');
  assert.match(js, /action: "extract"/, 'the extract action is never sent');
  assert.doesNotMatch(js, /window\.claude\?\.use\("sample"\)/, 'the dead artifact path is still the AI path');
  // Local first, so a plain capture stays instant and free.
  const fn = js.slice(js.indexOf('async function extractWithAI'));
  const localAt = fn.indexOf('extractLocally(text)');
  const modelAt = fn.indexOf('requestModelExtraction(text)');
  assert.ok(localAt > -1, 'the local rules must still run');
  assert.ok(modelAt > localAt, 'the local result must be applied before the model is asked');
  assert.match(fn, /if \(ai\) applyExtraction/, 'a model failure must leave the local result standing');
  assert.match(js, /if \(document\.getElementById\("captureText"\)\.value !== text\) return;/,
    'a stale model reply must be discarded');
  // The model must not be called for a capture the rules already read confidently.
  assert.match(js, /function captureNeedsModelHelp\(text, local\)/, 'the help gate is missing');
  assert.match(js, /local\?\.confidence !== "high"/, 'a confident local read must not call the model');
  assert.match(js, /splitCaptureClauses\(text\)\.length > 1/, 'a multi-clause sentence must reach the model');
});

check('one sentence can produce several items, and they are all saved', () => {
  // The gap this closes: one capture used to save exactly one item, so everything after the
  // first clause of a sentence was lost.
  assert.match(js, /function setCapturePlan\(items, mainAsk = ""\)/, 'the plan builder is missing');
  assert.match(js, /if \(ai\) setCapturePlan\(ai\.items,/, 'the model reply never reaches the plan');
  assert.match(js, /items: Array\.isArray\(data\.items\) \? data\.items : \[\]/,
    'the whole plan must survive the requestModelExtraction wrapper');
  assert.match(js, /function buildCapturePlanItems\(main\)/, 'the plan never becomes items');
  const save = js.slice(js.indexOf('async function saveCapture'));
  assert.match(save, /for \(const extra of buildCapturePlanItems\(newItem\)\)/,
    'saving must create one item per plan row');
  assert.match(js, /planOf: main\.id/, 'the extra items must link back to the first one');
  // Entry 0 still drives the form, so the single-item path is unchanged.
  assert.match(js, /\.slice\(1\)/, 'entry 0 drives the form; the rest become rows');
});

check('an agenda line becomes a step on the main item, not a separate row', () => {
  assert.match(js, /captureAgenda = entries\.filter\(\(entry\) => entry\.kind === "agenda"\)/,
    'agenda entries must be collected apart from the rows');
  const save = js.slice(js.indexOf('async function saveCapture'));
  assert.match(save, /normaliseChecklist\(\[\s*\.\.\.normaliseChecklist\(newItem\.checklist\)/,
    'agenda lines must fold into the main item checklist');
});

check('the plan is shown before saving, and every row can be edited or dropped', () => {
  assert.match(html, /id="capturePlan" hidden/, 'the sheet has nowhere to show the plan');
  assert.match(js, /function renderCapturePlan\(\)/, 'the plan is never rendered');
  assert.match(js, /function editCapturePlan\(index, field, value\)/, 'plan rows must be editable');
  assert.match(js, /function removeCapturePlan\(index\)/, 'a row the person does not want must be removable');
  // Everything the plan prints comes from the model, so it all has to be escaped.
  const row = js.slice(js.indexOf('function capturePlanRowHtml'));
  assert.match(row, /escapeHtml\(entry\.title\)/, 'a model-supplied title must be escaped');
  assert.match(row, /escapeHtml\(entry\.ambiguous\)/, 'a model-supplied question must be escaped');
  assert.match(css, /\.capture-plan-row \{/, 'the plan rows are unstyled');
});

check('a clear sentence creates itself, and a doubtful one asks instead', () => {
  assert.match(js, /function capturePlanIsClear\(items\)/, 'the auto-create gate is missing');
  // Any doubt at all blocks it, which is what makes the "Done." path safe to take silently.
  assert.match(js, /entry\.confidence === "high" && !entry\.ambiguous/, 'only a clear, high-confidence entry may auto-create');
  assert.match(js, /if \(ai\?\.items\?\.length\) scheduleAutoSave\(ai\.items, text\)/, 'the model reply must reach the auto-create');
  assert.match(js, /else if \(local\.confidence === "high"\)\s*\{\s*scheduleAutoSave/, 'a high-confidence local fallback must still auto-create when the model is unavailable');
  // A file and a link must never auto-save: there is nothing in either to read, so the app has no
  // basis for deciding, and a link's own field is the URL rather than a sentence.
  assert.match(js, /if \(captureChannel === "file" \|\| captureChannel === "link"\) return;/,
    'file and link captures must never auto-save');
  // Voice and image are deliberately NOT excluded any more. A dictated "call Ravi tomorrow" carries
  // a real sentence, so it is read and — when it reads cleanly — creates itself exactly as a typed
  // one does. voice-understanding-probe.mjs proves that end to end in a browser; these lines record
  // that the old blanket ban on media captures is gone, and that only the two unreadable channels
  // are still held back.
  assert.doesNotMatch(js, /\["voice", "image", "file", "link"\]\.includes\(captureType\)/,
    'media captures are blanket-skipped again, so dictation is only stored and never acted on');
  // The reader runs for everything except a file and a link — this is the positive form of the rule
  // above, so deleting the guard cannot pass by accident.
  assert.match(js, /!captureAutoDetected && !\["file", "link"\]\.includes\(captureChannel\)/,
    'a dictated or photographed sentence must still be read, not skipped');
  assert.match(js, /if \(!captureSmartEnabled\) return;/, 'opting out of reading must opt out of auto-create');
  assert.match(js, /const AUTO_SAVE_SETTLE_MS = \d+/, 'there must be a settle delay before deciding');
});

check('an auto-create can be taken back in one tap', () => {
  assert.match(html, /id="captureUndo"/, 'there is nowhere to show an undo');
  assert.match(js, /function showCaptureUndo\(items\)/, 'the auto-create never announces itself');
  assert.match(js, /function undoCaptureSave\(\)/, 'there is no undo');
  // It undoes the whole capture, not one row of it.
  const undo = js.slice(js.indexOf('async function undoCaptureSave'));
  assert.match(undo, /for \(const item of items\.slice\(\)\.reverse\(\)\)/, 'every created item must be removed');
  assert.match(undo, /dbDeleteItem\(item\.id, item\)/, 'undo must delete, not just hide');
  // Only a save the app made on its own needs reversing.
  assert.match(js, /if \(options\.auto\) showCaptureUndo\(created\)/, 'a manual save must not raise an undo bar');
  assert.match(js, /cancelAutoSave\(\);/, 'a manual Save must cancel the pending auto-create');
});

check('the main item question is shown, not swallowed', () => {
  // Entry 0 drives the form, which has no field for a question, so it used to be invisible.
  assert.match(js, /captureMainAsk = String\(mainAsk/, 'the main question is dropped');
  assert.match(js, /class="capture-plan-ask"/, 'the main question is never rendered');
  assert.match(js, /setCapturePlan\(ai\.items, ai\.ambiguous\)/, 'the merged question must reach the plan');
  assert.match(js, /!capturePlan\.length && !captureAgenda\.length && !captureMainAsk/, 'a lone question must still show the block');
});

check('a comma counts as a boundary between things', () => {
  // "Meeting at 9, discuss the app, send the proposal" split into one clause, so the rules
  // read it as confident, the model was never asked, and two thirds of the sentence was lost.
  const split = js.slice(js.indexOf('function splitCaptureClauses'));
  assert.match(split, /\[\.;,!\?/, 'commas must split clauses');
});

check('work is titled by the reading, but a note keeps the person own words', () => {
  // A capture that saves itself made the whole sentence the title of every meeting, which reads
  // badly in a list. The reading already returns a clean title, so use it for work only.
  assert.match(js, /const CAPTURE_MODEL_TITLE_KINDS = new Set\(\["task", "event", "waiting", "openloop"\]\)/,
    'the kinds whose title may be shortened are not declared');
  assert.match(js, /CAPTURE_MODEL_TITLE_KINDS\.has\(realKind\)/, 'the clean title is never used');
  // A note, a link and media must keep the typed text: there the wording IS the content.
  assert.doesNotMatch(js, /const CAPTURE_MODEL_TITLE_KINDS = new Set\(\[[^\]]*"memory"/,
    'a note must keep the person own words');
  // The duplicate guard has to use the title that is actually stored, or the fingerprint and
  // the warning disagree about what "the same capture" means.
  const save = js.slice(js.indexOf('async function saveCapture'));
  assert.match(save, /updateCaptureDuplicate\(realKind, title\)/, 'the duplicate check must use the final title');
  assert.doesNotMatch(save, /updateCaptureDuplicate\(realKind, candidateTitle\)/, 'the duplicate check still uses the raw text');
  // Nothing is lost: the original sentence is always kept.
  assert.match(save, /rawText: text \|\| title/, 'the original sentence must still be stored');
});

check('the save button says how many items are about to be created', () => {
  assert.match(js, /function updateCaptureSaveLabel\(\)/, 'the save label is never computed');
  assert.match(js, /`Save \$\{total\} items`/, 'the fan-out must be visible before it lands');
  // It must never be left stuck on "Saving…" or reset behind a stale duplicate label.
  const save = js.slice(js.indexOf('async function saveCapture'));
  assert.match(save, /updateCaptureSaveLabel\(\);/, 'the label must be restored after saving');
});

check('the local rules report how confident they are', () => {
  assert.match(js, /const VAGUE_TIME_RE =/, 'the vague-time pattern is missing');
  assert.match(js, /const COMMITMENT_RE =/, 'the commitment pattern is missing');
  assert.match(js, /result\.confidence = "low";/, 'a vague time must lower confidence');
  assert.match(js, /result\.confidence = "high";/, 'a date plus a kind must be high confidence');
  assert.match(js, /function mergeExtractions\(local, ai\)/, 'the merge helper is missing');
  // A confident local read must never be overwritten by the model.
  assert.match(js, /const preferModel = local\.confidence !== "high";/, 'the model must not win on a confident read');
});

check('a stated fact about someone is a memory, not a task', () => {
  // "email"/"call" are task verbs, so "Ravi prefers WhatsApp instead of email" used to be read
  // as work. Misfiling knowledge as a task is the one kind error a memory engine must not make.
  const kind = js.slice(js.indexOf('function extractLocally'), js.indexOf('function captureNeedsModelHelp'));
  assert.match(kind, /prefers\?\|likes\?/,
    'a stated preference or fact must win over the task verbs');
  assert.match(kind, /result\.kind = "memory"/,
    'a preference must be classified as a memory');
  // It must be checked after waiting/openloop so those stronger signals are not displaced.
  const waiting = kind.indexOf('result.kind = "waiting"');
  const openloop = kind.indexOf('result.kind = "openloop"');
  const memory = kind.indexOf('result.kind = "memory"');
  assert.ok(waiting > -1 && openloop > -1 && memory > -1, 'all three rules must exist');
  assert.ok(memory > openloop && openloop > waiting, 'waiting and open loop must take precedence over memory');
});

check('an uncertain value is asked about, never invented', () => {
  assert.match(html, /id="captureQuestion"/, 'the question card is missing from the capture sheet');
  assert.match(js, /function buildCaptureQuestions\(text, data\)/, 'the question builder is missing');
  assert.match(js, /id: "vague-date"/, 'a vague date must raise a question');
  assert.match(js, /id: "commitment"/, 'a promise must raise a question');
  // One at a time, and never blocking: both are core product promises.
  assert.match(js, /const question = captureQuestions\[0\];/, 'questions must be shown one at a time');
  // The card is built in script.js, so the dismiss control is asserted there rather than in the
  // markup, which only holds the empty container.
  assert.match(js, /onclick="dismissCaptureQuestion\(\)"/, 'a question must be dismissible');
  assert.match(js, /function dismissCaptureQuestion\(\)/, 'dismissCaptureQuestion is missing');
  assert.match(js, /dismissCaptureQuestion\(\);[\s\S]{0,80}Suggestions cleared/, 'clearing suggestions must also drop the question');
  // A decision the person made must survive "Clear suggestions".
  assert.match(js, /captureSuggestionFields\.captureDueDate = null;/, 'an answered date must not be cleared');
  // The card must be hidden by default so it never appears as an empty box.
  assert.match(html, /id="captureQuestion"[^>]*hidden/, 'the question card must start hidden');
  assert.match(css, /\.capture-question\[hidden\]\s*\{[\s\S]*?display:\s*none/, 'a hidden question card must not take up space');
});

check('a missing value can be answered in words, not only in a form', () => {
  // The question card alone could only offer fixed buttons, so "Remind me to call Arun" could ask
  // whether to keep it but never when. These pin the free-text path that replaced the date picker.
  assert.match(js, /function requiredCaptureSlots\(text, data\)/, 'the slot builder is missing');
  assert.match(js, /function applyCaptureSlot\(slot, answer\)/, 'an answer is never resolved into a value');
  assert.match(js, /function submitCaptureAnswer\(\)/, 'there is no way to answer a question in words');
  assert.match(js, /id="captureQuestionInput"/, 'the reply field is not rendered');
  // Answering must reach the same field the item is saved from, not a private copy.
  assert.match(js, /function applyCaptureSlot[\s\S]{0,900}?getElementById\("captureDueDate"\)/,
    'a spoken or typed answer must land in the field the item is saved from');
  // And it must go through the parsers that already exist, rather than a second date reader.
  assert.match(js, /function applyCaptureSlot[\s\S]{0,900}?parseLocalDate\(/, 'the answer bypasses the date parser');
  assert.match(js, /function applyCaptureSlot[\s\S]{0,1400}?parseLocalTimeOnly\(/, 'the answer bypasses the time parser');
});

check('the common answers are one tap, and the field is folded away', () => {
  // A permanently open input made the sheet look like a form again, which is the exact thing this
  // feature exists to remove. Both slots have to offer their common answers as chips.
  const chips = js.match(/const CAPTURE_SLOT_QUESTIONS = \{[\s\S]*?\n\};/);
  assert.ok(chips, 'the slot question definitions are missing');
  assert.equal((chips[0].match(/chips:/g) || []).length, 2, 'both slots must offer chips');
  assert.match(js, /class="capture-chip"/, 'a chip is not rendered');
  assert.match(js, /function toggleCaptureAnswerField\(\)/, '"Other…" does not open anything');
  // A chip and a typed answer must take the same road, or the two can drift apart in what is saved.
  assert.match(js, /answerCaptureQuestion\([\s\S]{0,400}?answerSlot\(question, chip\[2\]\)/,
    'a chip must go through the same answer path as a typed answer');
  assert.match(js, /function answerSlot\(question, answer\)/, 'chip and typed answers do not share one handler');
  assert.match(js, /function submitCaptureAnswer\(\)[\s\S]{0,400}?answerSlot\(question, answer\)/,
    'a typed answer must go through the same handler');
  // The field must not be in the markup by default — it is built only when it is opened.
  assert.doesNotMatch(html, /id="captureQuestionInput"/, 'the field must not ship open in the markup');
});

check('the conversation never invents a value, and never blocks a save', () => {
  // An unreadable answer is refused and the same question stays. Guessing is the one failure this
  // whole path exists to prevent, so it is asserted rather than assumed.
  assert.match(js, /const resolved = applyCaptureSlot\([\s\S]{0,200}?if \(!resolved\)/,
    'an answer that resolves to nothing must be refused, not accepted');
  assert.match(js, /could not read/, 'a refusal has to say what went wrong');
  // Dismiss has to end the conversation, or this becomes the one thing in the sheet that cannot be
  // waved away — the opposite of what the question card has always promised. The window is measured
  // on comment-free code, because the function documents its own promise in a comment and prose
  // must not be able to push the clearing out of the window.
  const dismissFn = stripComments(between('function dismissCaptureQuestion()', '\n}'));
  assert.match(dismissFn, /function dismissCaptureQuestion\(\)[\s\S]{0,400}?captureDialogue\.required = \[\];/,
    'dismissing must end the conversation');
  // While a value is still being asked for, nothing may decide on the person's behalf.
  assert.match(js, /function scheduleAutoSave[\s\S]{0,700}?captureDialogue\.required\.length\) return;/,
    'the auto-create must not fire while a question is outstanding');
  // A changed sentence invalidates the answers given about the previous one.
  assert.match(js, /function onCaptureInput[\s\S]{0,900}?resetCaptureDialogue\(\)/,
    'editing the sentence must reset the conversation');
});

check('a sentence that is not a reminder is never stopped to ask', () => {
  // The regression this could most easily cause. Making every capture stop and question would break
  // the silent auto-create that plain tasks and meetings already rely on.
  assert.match(js, /const REMINDER_INTENT_RE\s*=/, 'the reminder-intent rule is missing');
  const slots = js.match(/function requiredCaptureSlots\(text, data\)[\s\S]{0,600}?\n}/);
  assert.ok(slots, 'requiredCaptureSlots is missing');
  assert.match(slots[0], /if \(!REMINDER_INTENT_RE\.test\(body\)\) return \[\];/,
    'only a sentence asking to be reminded may open a conversation');
});

check('an answer is never dictated over the sentence it is about', () => {
  // The capture recogniser writes into the main textarea. Mid-conversation that would destroy the
  // very sentence under discussion, so it is routed to the answer instead.
  assert.match(js, /function toggleVoiceDictation\(\)[\s\S]{0,600}?if \(captureDialogue\.answering\)[\s\S]{0,200}?toggleCaptureAnswerDictation\(\)/,
    'dictation must be routed to the answer while a question is outstanding');
  assert.match(js, /function toggleCaptureAnswerDictation\(\)/, 'there is no way to say the answer');
  // And the answer recogniser has to be stopped when the sheet closes, or it holds the microphone
  // open behind a closed dialog.
  assert.match(js, /function closeCapture\(\)[\s\S]{0,300}?stopCaptureAnswerDictation\(\)/,
    'closing the sheet must stop the answer recogniser');
});

check('a picture with a date is offered a choice instead of a silent guess', () => {
  // A date says when, not what. Reading "05 October 4:00 PM" out of a photograph and filing it as
  // whatever the rules happened to call it is the outcome nobody asked for.
  assert.match(js, /id: "image-choice"/, 'a picture carrying a date must raise a choice');
  // Only when the text really came out of a picture, and there is either a date to be uncertain
  // about or a receipt whose own total settles the question. A receipt with no readable date is
  // still offered, because the amount is printed on the paper and there is nothing to decide.
  assert.match(js, /captureChannel === "image" && imageOcrText && \(data\.dueDate \|\| textLooksLikeReceipt\(imageOcrText\)\)/,
    'the choice must require a real read, on the image channel, with a date or a receipt');
  // The answers have to reach real kinds, not just dismiss themselves. Matched value-by-value
  // rather than as one ternary: the original assertion pinned the exact line the ternary was
  // written on, so reformatting it — or adding the fourth option — failed a check about behaviour.
  const answer = js.match(/if \(question\.id === "image-choice"\)[\s\S]{0,4000}?\n  }/);
  assert.ok(answer, 'the image choice is never answered');
  for (const [value, kind] of [['event', 'event'], ['note', 'memory'], ['document', 'document'], ['expense', 'expense']]) {
    assert.match(answer[0], new RegExp(`value === "${value}"[\\s\\S]{0,80}?\\?\\s*"${kind}"`),
      `"${value}" must produce a ${kind}`);
  }
  // The fallback is still a task, and it is the one a reminder takes.
  assert.match(answer[0], /:\s*"task"/, 'the remaining option must still produce a task');
  // A manual choice outranks the card, exactly as everywhere else in capture.
  assert.match(answer[0], /!captureAutoDetected/, 'the card must not override a manual choice');
  // And the silent auto-create has to wait, or the card is decorative.
  assert.match(js, /function scheduleAutoSave[\s\S]{0,900}?if \(captureImageChoicePending\) return;/,
    'the auto-create must not fire while the choice is unanswered');
  // Editing the read text drops the choice: the date it was about is no longer the date on screen.
  assert.match(js, /function onCaptureInput[\s\S]{0,1200}?captureImageChoicePending = false;/,
    'editing the read text must drop the choice');
});

check('a captured reminder is titled by its work, not by its whole sentence', () => {
  // With no model the reading has no title, so the whole sentence was stored as the title:
  // "remind me to call ravi Tomorrow 10 AM". The date and the wrapper are both in the way.
  assert.match(js, /function cleanReminderTitle\(text\)/, 'there is no local title to fall back on');
  const save = js.match(/const title = CAPTURE_MODEL_TITLE_KINDS[\s\S]{0,700}?candidateTitle/);
  assert.ok(save, 'the title is not built where the check can see it');
  assert.match(save[0], /cleanReminderTitle\(text\)/,
    'a model-less reminder still saves the whole sentence as its title');
  // It must be a fallback, never an override: the model's own title is the better one.
  assert.match(save[0], /captureExtraction\?\.title[\s\S]{0,160}?\|\|/,
    'the local title outranks the model');
  // Only a reminder is rewritten. A note keeps the person's own words exactly as written.
  assert.match(save[0], /REMINDER_INTENT_RE\.test\(text\)\s*\?/,
    'a title that is not a reminder must be left alone');
});

check('the reset path always ends in something the person can read', () => {
  // A locked-out person pressing "forgot password" and seeing nothing has nowhere to go next, so
  // every outcome has to say something, and none may claim success falsely.
  assert.match(html, /id="forgotSendBtn"/, 'the send button is missing from the markup');
  const forgot = js.match(/async function authForgotPassword\(\)[\s\S]*?\n\}/);
  assert.ok(forgot, 'authForgotPassword is missing');
  assert.match(forgot[0], /if \(forgotInFlight\) return;/, 'a second tap can send a second reset email');
  assert.match(forgot[0], /withTimeoutMs\(/, 'a request that never answers leaves the button looking dead');
  assert.match(forgot[0], /if \(result\?\.timedOut\)/, 'a timeout is not reported to the person');
  // A failure must never be dressed up as a success.
  assert.match(forgot[0], /if \(error\)[\s\S]{0,400}?var\(--red-fg\)/, 'a failure is not shown as a failure');
  assert.match(forgot[0], /allowed redirect list|URL Configuration/,
    'the one cause the owner can actually fix is not named');
  assert.match(forgot[0], /spam folder/i, 'the mail lands in spam more often than not');
});

check('documents are a kind of item, and the columns are probed rather than assumed', () => {
  /* A document could have been a table of its own. It is not, and that is the whole design: the
     reminder engine, the offline queue, realtime sync, RLS, search, backup and household sharing
     are all built around `items`, so reusing it is what makes documents work on a phone with no
     network and cost nothing to sync. A new table would have needed every one of those again. */
  assert.match(js, /function isDocument\(item\)/, 'there is no document predicate');
  assert.match(js, /item\?\.kind === "document"/, 'a document is not identified by its kind');
  // The view, the nav entry and the kind chip all have to exist, or the feature exists nowhere.
  assert.match(html, /id="view-documents"/, 'the Documents view has no markup');
  assert.match(js, /id: "documents", icon:/, 'Documents is not in the navigation');
  assert.match(js, /if \(id === "documents"\) renderDocuments\(\);/,
    'opening the view does not render it');
  // The reminder is the feature. A document is never given a due date, so a path that required one
  // would show a list of things and never once say anything.
  const reminder = between('function itemReminderTime', 'function rememberNotified');
  assert.match(reminder, /if \(isDocument\(item\)\) return documentReminderTime\(item\);/,
    'a document is not reminded by its expiry');
  // And the reminder must never be scheduled in the past, or it fires again on every single load.
  const fire = between('function documentReminderTime', 'function documentItems');
  assert.match(fire, /Math\.max\(fire\.getTime\(\), now\.getTime\(\)\)/,
    'an expiry inside the lead time schedules a reminder in the past, so it re-fires every load');
  // The row is read as a local day. `new Date('2027-03-04')` is UTC midnight, which in a negative
  // offset is the 3rd, and the chip would then say a document expired a day before it did.
  assert.match(js, /function parseIsoDate/, 'the expiry is not parsed defensively');
  const parse = between('function parseIsoDate', 'function daysUntil');
  assert.match(parse, /new Date\(Number\(match\[1\]\), Number\(match\[2\]\) - 1, Number\(match\[3\]\)\)/,
    'the date is parsed by the Date constructor, which is UTC');
  // A date the browser's own date input cannot produce must be refused, not rolled forward.
  assert.match(parse, /date\.getDate\(\) !== Number\(match\[3\]\)/, '2027-02-30 is not refused');
  // Document fields only go to the server when the database has them: PostgREST rejects an entire
  // upsert over a single unknown column, which would break saving for everyone pre-migration.
  for (const column of ['doc_type', 'issuer', 'doc_number', 'issued_on', 'expires_on']) {
    assert.match(js, new RegExp(`if \\(documentColumns\\.\\w+\\) row\\.${column} =`),
      `${column} is sent whether or not the database has it`);
  }
  // And only a document may carry them, or a task re-typed from a document keeps an issuer.
  assert.match(between('function rowToItem', 'function normaliseDocumentField'),
    /if \(row\.kind === "document"\)/, 'document fields are applied to every kind of item');
});

check('a sync that never ran is never mistaken for an empty account', () => {
  // Every view is filtered by household_id, so a query with no household reads `household_id = null`
  // and returns zero rows *with no error*. The app then looks exactly like a brand-new account,
  // which is the worst possible reading when the person's data is still in the database.
  assert.match(html, /id="syncProblemCard"/, 'there is nowhere to say the sync did not run');
  const content = html.slice(html.indexOf('class="content"'), html.indexOf('id="view-today"'));
  assert.match(content, /id="syncProblemCard"/, 'the banner must be above every view, not inside one');
  // And the sync must actually stop and say so rather than carrying on into an empty workspace.
  // Taken from the household call forward: the lazy form matched an empty span, so the assertions
  // below were reading a slice of zero characters and could never be true.
  const after = js.indexOf('await ensureHousehold(userId);');
  assert.ok(after > -1, 'the sync no longer resolves a household at all');
  const sync = js.slice(after, after + 2000);
  assert.match(sync, /if \(!currentHouseholdId\)/, 'a missing household is not checked for');
  assert.match(sync, /renderSyncProblem\(/, 'a missing household is not reported');
  // The guard has to end the sync, not merely warn and carry on into the empty workspace.
  const guarded = sync.slice(
    sync.indexOf('if (!currentHouseholdId)'),
    sync.indexOf('clearSyncProblem();'),
  );
  assert.match(guarded, /return;/, 'the sync carries on into an empty workspace anyway');
  // It must say what it is not, because "my account was deleted" is the wrong conclusion.
  assert.match(js, /This is not your data being deleted/,
    'the banner does not rule out the one wrong conclusion a person will reach');
  assert.match(js, /function retrySyncSetup\(\)/, 'there is no way to try again');
  assert.match(js, /function clearSyncProblem\(\)/, 'the banner is never cleared on a good load');
  assert.match(css, /\.sync-problem\s*\{/, 'the banner is unstyled and will not read as a warning');
});

check('a re-read of the same sentence cannot wipe an answer being typed', () => {
  // The model is consulted a moment after the local rules, and a second render of the card is what
  // silently threw away whatever the person had already typed into it.
  assert.match(js, /captureDialogue\.shownSlot/, 'the shown slot is not tracked, so a re-read cannot tell a change from a repeat');
  assert.match(js, /shownSlot === captureDialogue\.required\[0\][\s\S]{0,200}?return;/,
    'a repeated render of the same question must be skipped');
  assert.match(css, /\.capture-question-input\s*\{[^}]*font-size:\s*16px/,
    'the reply field must not trigger the iOS focus-zoom');
});

check('an answer goes into the sentence itself, not into a side panel', () => {
  // The answer is words in the capture box — "remind me" becomes "remind me tomorrow" — and the next
  // question lands under it. A separate transcript made the sheet look like two forms competing.
  assert.match(js, /function appendCapturePhrase\(phrase\)/, 'the answer never reaches the sentence');
  assert.match(js, /function answerSlot[\s\S]{0,2500}?appendCapturePhrase\(answer\)/,
    'a resolved answer must be added to the sentence');
  // It must not re-run the reader, which would throw the conversation away and re-open the question.
  const append = js.match(/function appendCapturePhrase\(phrase\)[\s\S]{0,900}?\n}/);
  assert.ok(append, 'appendCapturePhrase is missing');
  assert.doesNotMatch(append[0], /onCaptureInput\(\)/,
    'appending must not restart the reading and lose the conversation');
  // The auto-create compares against the text the reading was made from, so it must be re-registered.
  assert.match(append[0], /captureLastText = next;/, 'the extended sentence must be re-registered');
  // Tapping the same chip twice must not read "tomorrow tomorrow".
  assert.match(append[0], /next === current\) return;/, 'a repeated tap must not duplicate the words');
  // And there is no transcript any more — the box is the record.
  assert.doesNotMatch(js, /captureDialogueLogHtml/, 'the separate transcript still exists');
  assert.doesNotMatch(css, /\.capture-dialogue-log/, 'the transcript is still styled');
  // A refusal is one line of feedback, not a panel.
  assert.match(js, /function answerSlot[\s\S]{0,1400}?setCaptureHint\(/,
    'a refusal must be said in the hint line');
});

check('capture is never blocked by the AI being unavailable', () => {
  // A failed model call must resolve to null rather than rejecting into the capture flow.
  const fn = js.slice(js.indexOf('async function requestModelExtraction'));
  assert.match(fn, /if \(!res\.ok\) return null;/, 'a non-OK response must not throw');
  assert.match(fn, /catch \(error\) \{\s*return null;/, 'a network failure must not throw');
  assert.match(js, /if \(isFileProtocol\(\)\) return null;/, 'a file:// page must not attempt the call');
});

check('the Ask overlay still has an entry point for keyboard users', () => {
  assert.match(js, /openAsk\(\);\s*\n\s*return;/, 'Ctrl+K no longer opens the overlay');
  assert.match(html, /id="askInput"/, 'the overlay input was removed');
  assert.match(js, /function openAsk\(prefill = ""\)/, 'openAsk should accept a prefill');
});

check('the shell never serves a mixed build', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  // Shell files must be network-first: stale CSS/JS beside fresh HTML is what broke the UI.
  assert.match(sw, /function isShellRequest\(/, 'isShellRequest missing');
  assert.match(
    sw,
    /isNavigationRequest\(request\) \|\| isShellRequest\(request\)[\s\S]{0,120}networkFirst/,
    'shell requests must go through networkFirst',
  );
  assert.match(sw, /type === 'SKIP_WAITING'/, 'the worker must accept a SKIP_WAITING message');
});

check('a version mismatch repairs itself instead of staying broken', () => {
  const jsBuild = js.match(/const APP_BUILD = "([^"]+)"/);
  const htmlBuild = html.match(/<meta name="everything-build" content="([^"]+)"/);
  assert.ok(jsBuild, 'APP_BUILD missing from script.js');
  assert.ok(htmlBuild, 'the everything-build meta tag is missing from index.html');
  assert.equal(
    htmlBuild[1],
    jsBuild[1],
    'index.html and script.js disagree on the build, so every load would self-reload',
  );
  assert.match(js, /function repairVersionMismatch\(\)/, 'repairVersionMismatch missing');
  assert.match(js, /repairVersionMismatch\(\);/, 'the repair is never run at startup');
  // The reload must be guarded, or a broken deploy would loop forever.
  assert.match(js, /sessionStorage\.getItem\("everythingBuildRepair"\)/, 'the reload must be guarded by a session flag');
});

check('every script the page loads is precached, and nothing is precached that is not loaded', () => {
  /* The load order lives in index.html; the precache list lives in sw.js. They are two copies of one
     fact, and a part missing from SHELL_FILES fails as a random offline error long after the change
     that caused it — with nothing in the commit that mentions caching. So the agreement is asserted
     rather than remembered. */
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const block = sw.slice(sw.indexOf('const SHELL_FILES = ['), sw.indexOf('];', sw.indexOf('const SHELL_FILES = [')));
  const cached = [...block.matchAll(/'\.\/(js\/[^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(cached, appScriptOrder,
    `sw.js precaches ${cached.length} app scripts and index.html loads ${appScriptOrder.length}, in a different order or set`);
  for (const rel of appScriptOrder) {
    assert.ok(fs.existsSync(path.join(root, rel)), `index.html loads ${rel} but the file is not there`);
  }
});

check('an empty view says why it is empty and offers one next step', () => {
  /* An empty view is the first thing a new person sees on every screen, so it is the app's opening
     line — and it was a line of grey text, which reads as a failed render rather than a state. Two
     things have to be true: a reason, and a way forward.

     The reason matters as much as the styling. "Nothing captured yet" and "nothing matches that
     filter" are different situations wanting opposite things, and drawing the same grey sentence for
     both is how a person concludes the app is broken when they are the one who filtered it. So a
     filtered list is asserted to stay narrow, with no mark and no action button. */
  assert.match(js, /function emptyStateHTML/, 'the empty view has no component');
  assert.match(js, /empty-state-title/, 'an empty view has no title');
  assert.match(js, /function emptyNoteHTML/, 'the narrow form for a filtered list is missing');

  const inbox = between('function renderInbox', 'function renderTasks');
  assert.match(inbox, /query\s*\n?\s*\?\s*emptyNoteHTML/,
    'a filtered inbox must use the narrow form, not the full empty state');
  assert.match(inbox, /:\s*emptyStateHTML/,
    'an unfiltered inbox must use the full empty state');
  assert.match(inbox, /action: "openCapture\(\)"/,
    'a new person landing on the inbox is not told how to start');

  // The mark is the brand, written once. A copy per call site is how a loader ends up looking like
  // the logo at a glance and not being it.
  assert.match(js, /class="empty-mark"/, 'the empty view has no mark');
  assert.match(js, /const EMPTY_TONES = \{ good: "empty-state--good" \}/,
    'tones must be mapped explicitly, so the class names stay visible to the dead-CSS audit');

  // Good news is not an absence. "Nothing is stuck" is an outcome and must not read as a failure.
  assert.match(js, /tone: "good"/, 'a good outcome is still drawn as a plain empty state');
  assert.match(css, /\.empty-state--good/, 'the good tone has no styles');
});

check('an empty view teaches the mechanism, not just the state', () => {
  /* Copy is code here, because it is the app's opening line and it decays silently. The two failures
     worth naming are both invisible to a test that only checks the words exist.

     "No data yet." describes the app's state and stops. What makes somebody press the button is being
     able to picture the result, so every full empty state has to name what the thing *does* — and the
     rule is simply that the body is a sentence, not a label. The old copy passed a length check and
     taught nothing.

     The second failure is a good outcome drawn as a gap. "Nothing is stuck" is a win; making it look
     like every failure state is the one thing a good week must not do. */
  const states = [...js.matchAll(/emptyStateHTML\(\{([\s\S]{0,900}?)\n\s*\}\)/g)].map((m) => m[1]);
  assert.ok(states.length >= 9, `expected the first-run states to be migrated, found ${states.length}`);
  for (const s of states) {
    const title = (s.match(/title: "([^"]*)"/) || [])[1] || '';
    const body = (s.match(/body: "([^"]*)"/) || [])[1] || '';
    assert.ok(title, 'an empty state has no title');
    // A sentence, not a label. Four-word labels are what this replaced.
    const words = body.replace(/—/g, ' ').split(/\s+/).filter(Boolean);
    assert.ok(words.length >= 12,
      `"${title}" explains nothing in ${words.length} words: "${body}"`);
    // The state is named in the person's words, never the app's. "No data yet" is about the
    // database; "Patterns need a little company" is about them.
    assert.doesNotMatch(title, /^(No |Nothing (to show )?yet$|No data)/,
      `"${title}" describes the app's state rather than the person's`);
  }

  // The strongest one has to survive: it teaches the mechanism and removes the two things people
  // actually dread about tracking money, which are the form and the categories.
  const money = js.match(/title: "Your money, without the paperwork"[\s\S]{0,400}/);
  assert.ok(money, 'the Money empty state no longer teaches the receipt/voice route');
  assert.match(money[0], /no forms, no categories/i,
    'the Money copy stopped removing the two things people dread about tracking money');
  assert.match(money[0], /actionLabel: "Record your first expense"/,
    'the Money empty state no longer offers the action it just described');

  assert.match(js, /tone: "good"/, 'a good outcome is no longer marked as one');
  assert.match(css, /\.empty-state--good/, 'the good tone has no styles');
});

check('a wait a person watches shows the brand mark, not a line of text', () => {
  /* The two waits long enough to be stared at. Both were static text, which is indistinguishable
     from a hung app — and unlike a layout bug, removing the loader fails nothing and breaks nothing,
     it just makes the app look broken again with no test noticing. So the wiring is asserted. */
  assert.match(js, /brandLoaderHTML\(\{ label: "Thinking…", size: "md" \}\)/,
    'the Ask overlay went back to a bare "Thinking…" with nothing moving');
  assert.match(js, /function setImageOcrStatus[\s\S]{0,1200}brandLoaderHTML/,
    'reading an image no longer shows the brand loader');
  // The loader is built once, from the logo's own path, rather than copied into each waiting place.
  assert.match(js, /function brandLoaderHTML/, 'the brand loader helper is missing');

  /* The date has to beat the stored status. Every capture made before the capture path stopped
     hardcoding "today" wrote that into the database, and the OR in isTaskToday meant those items
     could never be corrected by a later capture fix — they read as today's work forever. This is
     asserted because nothing else in the suite reaches it: the tests check what a capture reads and
     what it writes, never what an already-stored item reports. */
  const statusFn = between('function taskStatusFromItem', '\n}');
  assert.match(statusFn, /stored === "today" && due && !isArchived\(item\) && !isToday\(due\)/,
    'a task stored as "today" but dated for another day is still reported as today');
  assert.match(js, /pathLength="1"/,
    'the loader stroke is not normalised, so its dash maths depends on the curve length');
});

check('the loader never sits beside a failure message', () => {
  /* Spinning next to "No text was found" is a lie about the state of the app. The busy state is
     chosen by wording, and every other message through that setter — including the error paths —
     must render as plain text. */
  const setter = between('function setImageOcrStatus', '\n}');
  assert.match(setter, /const inFlight =/, 'the setter no longer distinguishes work from failure');
  assert.match(setter, /status\.textContent = message/, 'a non-busy message is no longer plain text');
  assert.match(setter, /escapeHtml\(message\)/,
    'the busy path interpolates the message unescaped');
});

check('the service worker cache is versioned and current', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const version = sw.match(/CACHE_NAME = 'everything-shell-v(\d+)'/);
  assert.ok(version, 'the shell cache is not versioned');
  assert.ok(Number(version[1]) >= 13, `shell cache is v${version[1]}, expected at least v13`);
});

check('secondary surfaces never read the stored due snapshot', () => {
  /* `item.due` is written once at capture by formatDueDisplay and is never refreshed — the exact
     snapshot bug dueLabel was written to end. Any display path that reads it shows yesterday's
     word for the date from tomorrow on. The payload builders and panels must re-derive from
     dueDate via dueLabel() at render time instead. Comment prose is stripped first, so the
     explanation of the rule cannot trip the check. */
  const codeOf = (fn, end) => stripComments(betweenBlock(fn, end));
  const payload = codeOf('function askContextPayload', '/* The single prompt used by both AI paths');
  assert.doesNotMatch(payload, /item\.due(?![\w$])/,
    'askContextPayload reads the stored snapshot instead of re-deriving the label');
  assert.match(payload, /dueLabel\(item\)/,
    'askContextPayload must label from dueDate at send time');
  const notif = codeOf('function renderNotifPanel', 'document.addEventListener("click"');
  assert.doesNotMatch(notif, /\bi\.due\b/,
    'the notification panel reads the stored snapshot instead of re-deriving the label');
  assert.match(notif, /dueLabel\(i\)/,
    'the notification panel must label from dueDate at render time');
  const reminder = codeOf('function reminderPayload', 'function logNotification');
  assert.doesNotMatch(reminder, /item\.due(?![\w$])/,
    'reminderPayload reads the stored snapshot instead of re-deriving the label');
  assert.match(reminder, /dueLabel\(item\)/,
    'reminder bodies must label from dueDate at send time');
});

check('the app re-renders when the calendar day turns over', () => {
  /* Every label is computed from `new Date()` at render time, so an app left open overnight
     keeps yesterday's rows unless something re-renders on the day change. The heartbeat must
     exist, run on boot, detect the change against the local day (never UTC), and re-render
     through the same paths a navigation takes. */
  assert.match(js, /function initDayBoundaryRefresh\(\)/, 'the day-boundary heartbeat is missing');
  assert.match(js, /function refreshForDayBoundary\(\)/, 'the day-boundary refresh is missing');
  assert.match(js, /initDayBoundaryRefresh\(\);/, 'the heartbeat is never started at boot');
  const hb = js.slice(js.indexOf('function initDayBoundaryRefresh'));
  assert.match(hb, /visibilitychange/, 'returning to the tab must re-check the day');
  assert.match(hb, /refreshForDayBoundary\(\)/, 'a detected day change must re-render');
  const refresh = between('function refreshForDayBoundary', '\n}');
  assert.match(refresh, /renderToday\(\)/, 'the Today card must re-render on a day change');
  assert.match(refresh, /renderNotifDot\(\)/, 'the notification dot must re-render on a day change');
  assert.match(refresh, /renderNotifPanel\(\)/, 'an open notification panel must re-render on a day change');
  assert.match(refresh, /runReminderCheck/, 'reminders must be re-checked on a day change');
});

check('CSS braces are balanced', () => {
  const open = (css.match(/{/g) || []).length;
  const close = (css.match(/}/g) || []).length;
  assert.equal(open, close, `unbalanced braces: ${open} open vs ${close} close`);
});

await Promise.all(inflight);
console.log(results.join('\n'));
console.log(process.exitCode ? '\nSOME TESTS FAILED' : `\nALL ${results.length} TESTS PASSED`);
