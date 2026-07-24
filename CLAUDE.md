# Dō — project conventions

A to-do / project / calendar PWA. Plain HTML/CSS/JS. **No framework, no build step.**

## Hard constraints — do not violate

**No ES modules.** Files load as classic `<script>` tags. Inline `onclick` handlers in
`index.html` mean every top-level function must live in the global scope. Do not add
`import`/`export`, do not add `type="module"`, do not wrap files in IIFEs that hide
their exports.

**Script load order is load-bearing.** Defined in `index.html`. Current order:

```
do-time.js
do-store.js
do-core.js
app.config.js
app.helpers.js
app.render.js
app.panels.js
app.projects.js
app.ai.js
app.wiring.js
app.fitbit.js
app.init.js      <-- MUST stay last
```

A new file goes after its dependencies and before anything that depends on it.
`app.init.js` stays last, always.

**All dates go through `do-time.js`.** It is timezone- and DST-safe. Never call
`toISOString()`, `new Date()` arithmetic, or raw date math for anything user-facing.
If `do-time.js` lacks a helper you need, add it there rather than working around it.

**All persistence goes through `do-store.js`.** Adapters are swappable. Never call
`localStorage`, `sessionStorage`, or IndexedDB directly from app code.

## Testing

After any change to `do-time.js` or `do-store.js`:

```
npm test        # node tests/run-tests.js
```

Tests must pass before a change is considered done. Do not report success without
having actually run them.

## Working style

- Small, verified changes over large rewrites.
- The app must be runnable at every step — no half-migrated states.
- Read the file before editing it; don't reconstruct from memory.
- When touching `do-time.js` or `do-store.js`, run the tests before *and* after, so a
  pre-existing failure isn't mistaken for a new one.

## Layout

- `do-*.js` — core layer (time, storage, domain logic). Framework-free, no DOM access.
- `app.*.js` — UI layer. May use the core layer; the core layer must not depend on it.
- `harness.js` / `tests/run-tests.js` — test harness and suite.
- `sw.js`, `manifest.json` — PWA service worker and manifest.
- `STRUCTURE.md` — module-by-module breakdown. Read it before adding a new file.
