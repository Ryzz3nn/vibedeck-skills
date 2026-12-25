# The NUI trust boundary

NUI is a browser running on the player's machine, loading files the player downloaded. It is
client code. Two consequences:

1. **Everything arriving from NUI is player-controlled.** A `RegisterNUICallback` handler is
   as untrusted as a net event, because the player can open devtools and post whatever they
   like to `https://<resource>/<callback>`.
2. **Nothing in `html/` is secret.** Every file listed in `files{}` is fetched by the client.
   API tokens, webhook URLs, admin lists, and price tables in JS are public.

## The chain, and where checks belong

```
NUI (untrusted) -> RegisterNUICallback (client, untrusted)
                -> lib.callback / net event (network)
                -> server handler  <- the only place a decision is made
```

A client-side check in the NUI callback is fine as fast feedback. It is never the control.

```lua
-- client: shape check for responsiveness, then hand off
RegisterNUICallback('payInvoice', function(data, cb)
    if type(data.id) ~= 'number' then return cb({ ok = false }) end
    cb(lib.callback.await('billing:payInvoice', false, { id = data.id }))
end)
```

```lua
-- server: the real decision
lib.callback.register('billing:payInvoice', function(source, data)
    local src = source
    if type(data) ~= 'table' or type(data.id) ~= 'number' then return { ok = false } end

    local player = exports.qbx_core:GetPlayer(src)
    if not player then return { ok = false } end

    -- the row decides the amount and proves the addressee, not the payload
    local row = MySQL.single.await(
        'SELECT id, amount, target_cid, paid FROM invoices WHERE id = ? LIMIT 1', { data.id })
    if not row or row.paid == 1 then return { ok = false } end
    if row.target_cid ~= player.PlayerData.citizenid then return { ok = false } end

    if not exports['my-banking']:CanAfford(src, row.amount, 'bank') then
        return { ok = false, reason = 'funds' }
    end
    -- debit and mark paid in one transaction
end)
```

The shape to internalise: **the payload selects a row, the row supplies the values.** Amount,
price, owner, and permission all come from the server's own data.

## Always call `cb`

`RegisterNUICallback` must call `cb` on every path, including early returns. A missed `cb`
leaves the fetch pending forever, which reads to the user as a frozen UI. Return `cb({})` when
there is nothing to say.

## Focus discipline

`SetNuiFocus(false, false)` on every close path: the close button, the escape key, the death
handler, and resource stop (`onResourceStop`). A resource that leaves focus on locks the
player out of their own game, and it is the most common way a working UI becomes a ticket.
Never leave focus on when the UI is not visible.

## Do not ship secrets or authority in the bundle

- Tokens, webhooks, and connection strings belong in server-side config and convars, never in
  `html/`. If one leaked into a UI file, rotate it, because the client already has it.
- Item prices, payouts, and job requirements in JS are for display only. The server keeps its
  own copy and uses that one.
- An admin panel's NUI may hide buttons for convenience. The server still checks ACE on every
  action the panel can trigger.

## Payload hygiene

Send the UI the fields it renders, nothing more. Dumping a full DB row or a full player list
into `SendNUIMessage` exposes other players' identifiers to anyone with devtools, and it is
also the largest avoidable NUI payload cost.
