---
name: fivem-nui
description: FiveM NUI development - ui_page and manifest wiring, SendNUIMessage, SetNuiFocus, RegisterNUICallback, asset references, and the old-CEF rendering limits that make modern CSS silently fail. Use when creating or editing any HTML/CSS/JS for a FiveM resource, wiring a NUI callback, debugging a blank or black panel, or answering questions about NUI focus, messaging, and devtools.
---

# FiveM NUI development

NUI is a Chromium page rendered over the game. Three things decide whether NUI work goes
smoothly: the manifest wiring, the message and callback contract, and the fact that the
embedded browser is **old**, so a large part of modern CSS silently does nothing.

## Read first

- **rules/cef-constraints.md** - what does not work in the embedded browser and what to use
  instead. Read this before writing any CSS, every time.
- **rules/pitfalls.md** - the mistakes that produce a broken NUI: focus left on, missing
  `cb`, cache-stale styles, banned dialogs, secrets in `html/`, framework churn.

## Ground rules

1. **Vanilla HTML, CSS and JS is the default.** An existing resource keeps the stack it ships.
   For a new resource, say in one or two lines which stack you think fits and let the user
   choose. Never migrate a working NUI as a side effect of another task.
2. **Ship the UI files inside the resource.** An external `ui_page` breaks offline and versions
   apart from the code.
3. **Do not add a build step to get types.** TypeScript belongs where a build already exists.
4. **General web advice does not know about CEF.** Every CSS suggestion goes through
   `rules/cef-constraints.md` first.

The official reference for the natives and the page setup is
https://docs.fivem.net/docs/scripting-manual/nui-development/

Never use a `require('client')` module pattern in a FiveM client script, a "protected" callback
that checks nothing, or `alert()` in a NUI handler. If older code has these, they are bugs.

## The contract in one page

```lua
-- fxmanifest.lua: the page, and every file it loads
ui_page 'html/index.html'
files { 'html/**/*.*' }
```

```lua
-- client: open
SetNuiFocus(true, true)
SendNUIMessage({ type = 'open', data = payload })

-- client: close, from every path including death and onResourceStop
SetNuiFocus(false, false)
SendNUIMessage({ type = 'close' })

-- client: callback, always answers
RegisterNUICallback('doThing', function(data, cb)
    if type(data.id) ~= 'number' then return cb({ ok = false }) end
    cb(lib.callback.await('resource:doThing', false, { id = data.id }))
end)
```

```js
// page: receive
window.addEventListener('message', (e) => {
  const { type, data } = e.data;
  if (type === 'open') open(data);
  if (type === 'close') close();
});

// page: send
const res = await fetch(`https://${GetParentResourceName()}/doThing`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  body: JSON.stringify({ id }),
}).then((r) => r.json());

function GetParentResourceName() {
  return window.location.hostname.replace('cfx-nui-', '');
}
```

Assets are referenced as `https://cfx-nui-<resource>/path/file.ext`. The old `nui://` protocol
does not work.

## Security and performance boundaries

NUI is client code, so everything it sends is player-controlled and nothing inside `html/` is
secret. The decision always happens on the server. Load `fivem-security`
(`rules/nui-client-boundary.md`) for the details.

Batch messages, send on change rather than per frame, and send only the fields the UI renders.

## Debugging

CEF devtools are on `http://localhost:13172` while the game runs, or `nui_devtools <resource>`
in F8. The devtools show the live DOM, network, and console without redeploying.

## User-facing strings

No em dash, no en dash, no emoji in any rendered text. Use icons or plain labels, and an
in-page modal instead of a native dialog.
