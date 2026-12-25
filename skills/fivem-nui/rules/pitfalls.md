# NUI pitfalls

The failures that turn a working UI into a support ticket. Each one has a one-line rule.

## Focus left on

`SetNuiFocus(true, true)` with no matching release locks the player out of their own game:
no movement, no shooting, no escape.

Release focus on **every** exit path:

```lua
local function closeUi()
    uiOpen = false
    SetNuiFocus(false, false)
    SendNUIMessage({ type = 'close' })
end

RegisterNUICallback('close', function(_, cb) closeUi(); cb({}) end)

AddEventHandler('onResourceStop', function(res)
    if res == GetCurrentResourceName() and uiOpen then SetNuiFocus(false, false) end
end)

-- also on death, on job change, on any state that should dismiss the panel
```

Use `SetNuiFocusKeepInput(true)` only when the player must keep moving while the page has
keyboard focus, and be deliberate about it.

## A callback that never answers

`cb` must be called on every path, including early returns and error paths. A missed `cb`
leaves the page's fetch pending forever, which the player experiences as a frozen UI. When
there is nothing to return, `cb({})`.

## Escape key

Handle escape in the page while it has keyboard focus, and also handle the control in Lua for
when it does not. A panel that cannot be closed with escape gets reported as broken even when
the close button works.

## Stale styles

Old CEF caches aggressively. When a CSS or JS change appears not to apply, bump a version
query string (`app.js?v=12`) before debugging the code. Chasing a phantom CSS bug that was
actually a cached file is a common half-hour.

## Native dialogs are banned

No `alert`, `confirm`, or `prompt`. They block the CEF event loop, which freezes the page and
prevents devtools and CDP from receiving commands. Build an in-page modal or toast for every
confirm, error, and prompt.

## Secrets in the page

Everything in `files{}` is downloaded by the client. No tokens, webhook URLs, connection
strings, admin identifier lists, or authoritative price tables in `html/`. Prices and
permissions may exist there for display, but the server keeps its own copy and uses that.

## Manifest wiring

- Every file the page loads must be in `files{}`, or it 404s in game while working locally.
  `'html/**/*.*'` covers a folder.
- Keep dev-only harness files (a mock server, a dev page) out of `files{}` so they do not ship.
- Reference assets as `https://cfx-nui-<resource>/...`. Relative and root-absolute paths and
  the old `nui://` protocol do not work.

## Message contract drift

The page switches on `event.data.type` and the Lua sends `type`. When they disagree, the DOM
renders once and never updates, which looks like a data problem. Keep the type strings in one
place per side, and check the network view over CDP before reading code.

## Payload discipline

Do not send a whole DB row or the full player list to the page. It exposes other players' data
to anyone with devtools and it is the largest avoidable NUI cost. Send what the UI renders.

## Framework churn

Do not introduce React, Vue, Tailwind, or a build step into a resource that does not have one,
and never as a side effect of another task. If a stack change genuinely looks worthwhile,
raise it as its own piece of work and let the user decide.

## Per-frame updates

A HUD does not need 60 updates a second. Update on change, at the lowest rate that still looks
correct, and batch related fields into one message.
