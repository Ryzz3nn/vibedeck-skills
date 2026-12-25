# Secure net events

A net event is a public HTTP endpoint with no authentication. Any player can call any
registered event, with any argument types, at any rate. Design every handler on that basis.

## Register, capture, validate, verify

```lua
-- SERVER
local Cooldown = {}

RegisterNetEvent('resource:server:claimPayout', function()
    local src = source                      -- capture FIRST, before any yield
    local player = exports.qbx_core:GetPlayer(src)
    if not player then return end

    -- state: the server's own record, not a client claim
    local job = ActiveJobs[src]
    if not job or not job.finished then return end

    -- distance: the server checks where the ped actually is
    local coords = GetEntityCoords(GetPlayerPed(src))
    if #(coords - Config.DepotCoords) > 15.0 then return end

    -- rate: one claim per minute
    local now = os.time()
    if Cooldown[src] and now - Cooldown[src] < 60 then return end
    Cooldown[src] = now

    -- amount comes from config, never from the client
    ActiveJobs[src] = nil
    exports['my-banking']:AddBank(src, Config.Payout)
end)

AddEventHandler('playerDropped', function()
    Cooldown[source] = nil
    ActiveJobs[source] = nil
end)
```

Four things happen in that order every time: register the event, capture `source`, validate
the arguments, verify state and position server-side.

## `source` and yields

`source` is a global that is only valid synchronously at the top of the handler. After any
yield (`Wait`, `MySQL.await*`, `lib.callback.await`, a `SetTimeout` body) it may belong to a
different player or be `nil`.

```lua
-- WRONG: src is whatever the engine last set by the time the query returns
RegisterNetEvent('shop:buy', function(item)
    MySQL.query('SELECT ...', {}, function(rows)
        GiveItem(source, item)          -- source is unreliable here
    end)
end)

-- RIGHT
RegisterNetEvent('shop:buy', function(item)
    local src = source
    MySQL.query('SELECT ...', {}, function(rows)
        GiveItem(src, item)
    end)
end)
```

## `RegisterNetEvent` vs `AddEventHandler`

- `RegisterNetEvent(name)` makes the event reachable over the network.
- `AddEventHandler(name, fn)` attaches a handler, network-reachable or not.

Two separate mistakes follow:

1. **Registering an internal event.** If a server event only ever fires from other
   server code, do **not** call `RegisterNetEvent` on it. Use `AddEventHandler` alone, and
   clients cannot reach it at all. This is the cheapest security win in the language.
2. **Assuming `AddEventHandler` alone is private on the client.** Client events triggered by
   the server need `RegisterNetEvent` too, and any resource on the client can also fire them
   locally. Never let a client event be the authority for anything.

## Validate argument types before use

Arguments arrive as whatever the caller sent: a table where you expected a number, `nil`,
`inf`, `NaN`, a 4 MB string.

```lua
local function isPositiveInt(v, max)
    return type(v) == 'number' and v == math.floor(v) and v > 0 and v <= max
end

RegisterNetEvent('shop:server:buy', function(itemName, qty)
    local src = source
    if type(itemName) ~= 'string' or #itemName > 64 then return end
    if not isPositiveInt(qty, 100) then return end
    local def = Config.Items[itemName]        -- whitelist lookup, never a free-form key
    if not def then return end
    -- price from def, never from the client
end)
```

Rules that hold generally:

- Look identifiers up in a server-side table. A client string must select from a whitelist,
  never become a table key you then trust, a file path, or SQL.
- Bound every number. `math.floor` integers and reject `NaN` (`v ~= v`) and infinities.
- Cap string length before storing or logging it, so a 4 MB "name" cannot bloat the DB or
  the log file.
- Reject unexpected extra arguments rather than passing them through.

## Trigger back to one player, never to everyone

```lua
TriggerClientEvent('resource:client:update', -1, secretData)   -- WRONG: every client gets it
TriggerClientEvent('resource:client:update', src, data)        -- RIGHT
```

`-1` broadcasts. Any player then reads the payload, including data about other players. It is
also the most common per-frame network cost mistake, so it is a performance bug as well. For
large payloads use `TriggerLatentClientEvent` with a byte-rate cap so one send does not stall
the network thread.

## Obfuscating event names is not security

Event names are visible in the resource files the client downloads. Renaming
`bank:addMoney` to `a7f3:x9` costs an attacker one grep. Spend the effort on validation, not
on hiding names.

## `GetInvokingResource`

For an export or an event that only sibling resources should call, check the caller:

```lua
local Allowed = { ['my-garages'] = true, ['my-cardealer'] = true }

exports('GiveVehicleKey', function(src, plate)
    local invoker = GetInvokingResource()
    if invoker and not Allowed[invoker] then return false end
    -- ...
end)
```

`GetInvokingResource()` returns `nil` when the call comes from the same resource. It
distinguishes resources, not players, so it is not a substitute for validating a net event.

## Logging

Log the refusals that indicate tampering: a distance check failed by hundreds of metres, an
argument of the wrong type, a rate limit tripped repeatedly. Log the player identifier, the
event, and the value. Skip logging expected refusals such as "not enough money" or you will
drown the useful signal, and never log per tick.
