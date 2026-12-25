# State bags

State bags replicate key/value data attached to an entity, a player, or the global scope.
They are convenient, and they are a trust boundary that is easy to miss: a client can write
to bags it owns, and those writes replicate to the server and to every other client.

## Who can write what

- **Server** can write any bag: `Entity(ent).state:set(k, v, true)`,
  `Player(src).state:set(k, v, true)`, `GlobalState.k = v`.
- **Client** can write to bags of entities it owns, and to its own player bag. Those values
  arrive at your server as **untrusted input**.

The third argument of `:set` is replication. `true` replicates to clients; `false` keeps the
value server-side, which is what you want for anything a client should not read.

```lua
-- server: authoritative flag other resources read
Entity(veh).state:set('spawnedBy', GetCurrentResourceName(), true)

-- server: secret, do not replicate
Player(src).state:set('pendingBanReason', reason, false)
```

## Validate every handler

`AddStateBagChangeHandler(keyFilter, bagFilter, handler)` fires on replicated changes. On the
server, the value may have come from a player.

```lua
AddStateBagChangeHandler('isCuffed', nil, function(bagName, key, value)
    local ply = GetPlayerFromStateBagName(bagName)
    if ply == 0 then return end                     -- entity/global bag, not a player

    if type(value) ~= 'boolean' then return end     -- type first

    -- a player must not cuff themselves free; the server decides
    local authoritative = CuffState[ply] or false
    if value ~= authoritative then
        Player(ply).state:set('isCuffed', authoritative, true)   -- overwrite the lie
        Flag(ply, 'statebag_tamper', { key = key, value = value }, 2)
    end
end)
```

Rules:

- Use `GetPlayerFromStateBagName(bagName)` to resolve the source, and bail on `0`.
- Validate the type and range before use, exactly as for a net event argument.
- If the key is security-relevant (cuffed, dead, invisible, job, permissions, money), the
  server owns it. Keep the authoritative copy server-side and treat any divergent client
  write as tampering: overwrite it and flag.
- Pass a `keyFilter` and, where possible, a `bagFilter`. A handler with both filters `nil`
  fires on every state change on the server, which is a performance problem of its own.

## Do not use bags for secrets or for authorisation

A replicated bag is readable by every client. Do not put prices, other players' data, ban
reasons, tokens, or admin flags in a replicated bag. And never read a replicated bag as the
basis for a server-side authorisation decision: read the server's own table or the DB.

Bags are excellent for the opposite direction: the server publishing derived, non-secret
state that clients need for presentation, such as "this vehicle belongs to a job" or "this
door is locked".

## Cleanup

Entity bags disappear with the entity. Player bags persist for the session, so clear
per-session keys on `playerDropped` if a stale value would confuse a later check.
