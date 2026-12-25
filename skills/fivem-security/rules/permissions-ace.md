# Permissions

A permission check is only real if it runs on the server, inside the handler that performs
the action. A hidden button, a greyed-out menu item, and a client-side `isAdmin` boolean are
presentation, not authorisation.

## ACE for staff power

FiveM ships an ACE system. Use it rather than a hardcoded identifier list, so access is
config-managed and revocable without a code edit.

```cfg
# server.cfg
add_ace group.admin command.givemoney allow
add_principal identifier.license:abc123 group.admin
```

```lua
RegisterNetEvent('admin:server:giveMoney', function(targetId, amount)
    local src = source
    if not IsPlayerAceAllowed(src, 'command.givemoney') then
        Flag(src, 'perm_denied', { action = 'givemoney' }, 2)
        return
    end
    if type(targetId) ~= 'number' or type(amount) ~= 'number' then return end
    -- ...
end)
```

Notes:

- `IsPlayerAceAllowed(src, ace)` is server-only. The client-side equivalent does not exist
  for a reason.
- Register admin commands as restricted so they never appear in a normal player's suggestion
  list: `RegisterCommand(name, fn, true)`, or `lib.addCommand` with `restricted = 'group.admin'`.
- Ace names are hierarchical (`command.givemoney`, `group.admin`). Grant the narrow ace, not
  the wide group, when a resource needs one capability.

## Jobs, grades, and gangs

Job checks belong on the server, read from the framework's player object, and re-read at the
moment of the action. A client that was a police officer when the menu opened may not be one
now, and a modded client simply claims it always was.

```lua
local player = exports.qbx_core:GetPlayer(src)
if not player then return end

local job = player.PlayerData.job
if job.name ~= 'police' or job.grade.level < 3 then return end
if not job.onduty then return end
```

- Never accept a job name, grade, or gang from the client payload. Look it up.
- Check the grade **level**, not the label, for thresholds.
- On-duty state is a separate condition from having the job. Decide which one your action
  needs and check that one.
- Boss-menu actions need both the job and the grade that owns the menu, checked server-side
  per action, not once when the menu opens.

## Ownership checks

Job and ACE are not enough for anything with an owner. Before letting a player act on a
vehicle, property, account, invoice, or stash, confirm ownership or explicit access in the
DB, keyed by their citizen id from the server-side player object.

```lua
local row = MySQL.single.await(
    'SELECT owner FROM player_vehicles WHERE plate = ? LIMIT 1', { plate })
if not row or row.owner ~= player.PlayerData.citizenid then return end
```

The pattern that fails is fetching the list of things the player owns, sending it to the NUI,
and then trusting the id that comes back. The id must be re-checked against the owner on
every mutation.

## Admin immunity

If the server runs an anti-cheat or flagging layer, check staff immunity in every flag path,
so admins spawning test vehicles do not generate alerts, for example through a shared export
such as `exports['my-admin']:IsActionImmune(src)`. Immunity applies to *flagging*, never to
authorisation: an immune player still has to pass the ACE check for the action itself.

## Escalation logging

Log every denied permission check with the player identifier and the attempted action. A
player who trips ten denied admin checks in a minute is enumerating your event names, which
is worth an alert even though nothing succeeded.
