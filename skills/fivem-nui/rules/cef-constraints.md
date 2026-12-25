# CEF rendering constraints

FiveM renders NUI in an embedded Chromium build that lags the browser you test in. Modern CSS
does not error, it **silently does nothing**, so a layout that looks right in Chrome can be a
black box in game. Design inside these limits from the start rather than debugging them later.

## Silently broken, do not use

| Feature | What happens | Use instead |
|---|---|---|
| `backdrop-filter`, blur on a panel | no-op | low-alpha gradient surfaces plus `text-shadow` for legibility |
| `color-mix()`, `oklch()`, relative color syntax | invalid, the whole declaration drops | precompute shades in JS and inject as CSS custom properties |
| `rgb(var(--x) / a)` slash syntax | invalid | store RGB triplets and use `rgba(var(--x), a)` |
| `:has()`, `@container`, `@layer`, subgrid | unsupported | restructure the DOM, or toggle classes from JS |
| `gap` in older flex contexts | inconsistent | margins on children |
| `aspect-ratio` | unreliable | padding-ratio box or explicit sizes |
| Nested CSS | not parsed | flat selectors |
| `dvh` / `svh` units | unsupported | `vh` |

Verify anything modern in game before building on it. Chrome behaviour proves nothing here.

## The black box problem

An opaque panel where translucency was intended is the most common CEF symptom. It is usually
one of four things, in this order:

1. **Stale cache.** Old CEF caches aggressively. Bump a query string (`style.css?v=7`) before
   assuming the CSS is wrong.
2. **An opaque child** painting over the translucent parent. Make children transparent
   explicitly.
3. **Specificity.** A base rule wins; `!important` on the surface declaration settles it.
4. **A dropped declaration.** One invalid modern color function invalidates its declaration,
   so the fallback background shows.

## Fake glass, do not blur

Blur behind a panel is not available. What reads as glass:

- A translucent near-black gradient surface, roughly alpha 0.20 to 0.40.
- A 1 px hairline border at low white alpha.
- `text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8)` on any text sitting over the live game.

## The game view element

For a menu that dims the world, the sanctioned approach keeps the game view mounted and masks
it, rather than blurring the whole screen:

- Scrim: one even left-to-right fade where darkening and blur end together, for example
  `linear-gradient(to right, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.5) 70%, transparent 100%)` over
  the covered width.
- The `application/x-cfx-game-view` element can take `filter: blur(10px)` with a
  `-webkit-mask-image` fade so the rest of the screen stays sharp.
- **Never `display: none` the game-view element.** The plugin re-instantiates on remount and
  stalls the compositor for roughly 700 ms. Keep it mounted and hide it with
  `clip-path: inset(0 100% 100% 0)`.

## Performance inside the page

The embedded browser is also slower than your desktop browser:

- Prefer CSS transitions and keyframes over JS timers driving styles.
- Build lists with a `DocumentFragment` and one insertion, not `appendChild` per row.
- Avoid layout thrash: read all measurements, then write all styles.
- Do not animate `width`, `height`, `top`, or `left`. Animate `transform` and `opacity`.
- Keep the DOM small. Virtualise or paginate long lists rather than rendering 500 rows.
- Large or frequent `SendNUIMessage` payloads cost real time crossing into the page. Batch.

## Fonts and icons

Bundle fonts inside the resource and reference them with the `cfx-nui-` URL. There is no
guarantee of outbound network access from the page, so a CDN font or icon set may simply not
load. Inline SVG icons are the safe choice, and no emoji.
