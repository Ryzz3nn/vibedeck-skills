# Entities and game events

Two attack surfaces that net-event validation never touches: entities a client creates
directly, and OneSync game events a client fabricates. Both are handled server-side, with
engine events, and both are where a modded client does its most visible damage.

## Client-created entities

A compromised client can create networked peds, vehicles, and objects without triggering any
of your events. The server sees them through two engine events:

- `entityCreating(handle)` - fires before the entity exists. `CancelEvent()` here stops it.
  Only a few properties are readable this early, and statebags are not set yet.
- `entityCreated(handle)` - fires after. Full read access, and deletion is still possible.

The reliable pattern is two stages: cancel what is certainly forbidden at creation, then
sweep on a short delay for what needs attribution.

```lua
-- stage 1: certainty only, cancel immediately
AddEventHandler('entityCreating', function(handle)
    if Config.BlacklistModels[GetEntityModel(handle)] then
        CancelEvent()
    end
end)

-- stage 2: attribution sweep, after replication has settled
AddEventHandler('entityCreated', function(handle)
    SetTimeout(1000, function()
        if not DoesEntityExist(handle) then return end

        local owner = NetworkGetEntityOwner(handle)
        if owner < 1 then return end                    -- server-created, trusted

        local pop = GetEntityPopulationType(handle)
        if pop ~= 7 and pop ~= 8 then return end        -- 7 mission, 8 script; ignore ambient

        if Entity(handle).state.spawnedBy then return end -- a known resource created it
        if Config.AllowModels[GetEntityModel(handle)] then return end

        Flag(owner, 'entity_spawn', {
            model = GetEntityModel(handle),
            coords = GetEntityCoords(handle),
        }, 2)
    end)
end)
```

Why the delay and the population check matter:

- A statebag written at creation time replicates **after** the entity exists, so an immediate
  read races your own legitimate spawner and produces false positives.
- Population types 7 (mission) and 8 (script) are the scripted ones. Ambient traffic and
  pedestrians are engine-created and must be ignored or every flag is noise.
- **"Untagged" is not proof.** Stock resources (framework spawners, appearance systems,
  inventory props) create legitimate untagged entities. Untagged plus player-owned plus
  not-allowed-model is *suspicion*. Auto-delete only on a blacklisted model, which is
  certainty. Everything else stays alert-only until the flag stream is quiet in normal play.

Spawn your own vehicles server-side (`CreateVehicle` / `CreateVehicleServerSetter` in a
server script, or the framework's server-side spawn) so they are owner `0` and never trip
the sweep, and so no client decides what exists.

## Entity lockdown and control requests

Convars that shrink the surface, set in `server.cfg`:

- `sv_filterRequestControl` - reject network control requests for entities a client should
  not own. Modes range from off to strict; strict blocks control of player-owned and
  server-owned entities.
- Entity lockdown (`inactive` / `relaxed` / `strict`) governs whether clients may create
  networked entities at all. `strict` is the strongest setting: no client-created networked
  entities. Turn it up only after your own resources spawn server-side, or legitimate spawns
  break. Set it per routing bucket with `SetRoutingBucketEntityLockdownMode`.

Check what the server currently runs before assuming a mode, and change it as its own piece
of work, not as a side effect.

## Fabricated game events

OneSync surfaces game events on the server, with the sender's server id. A modded client can
fire them with arbitrary payloads, so treat each as an untrusted request and `CancelEvent()`
on violation.

```lua
AddEventHandler('explosionEvent', function(sender, ev)
    if Config.ExplosionBlacklist[ev.explosionType] or not RateOk(sender, 'explosion', 5, 60) then
        CancelEvent()
        Flag(sender, 'explosion', { type = ev.explosionType, x = ev.posX, y = ev.posY }, 3)
    end
end)

AddEventHandler('weaponDamageEvent', function(sender, ev)
    if ev.weaponDamage and ev.weaponDamage > Config.MaxWeaponDamage then
        CancelEvent()
        Flag(sender, 'weapon_damage', { dmg = ev.weaponDamage, weapon = ev.weaponType }, 3)
    end
end)

AddEventHandler('giveWeaponEvent', function(sender)
    -- weapons come from the inventory system only, so any client-side give is a violation
    CancelEvent()
    Flag(sender, 'give_weapon', {}, 2)
end)
```

The events worth handling: `explosionEvent`, `weaponDamageEvent`, `giveWeaponEvent`,
`removeWeaponEvent`, `startProjectileEvent`, `fireEvent`, `ptFxEvent`,
`clearPedTasksEvent`, `removeAllWeaponsEvent`.

Two constraints on these handlers:

- They run hot, on every gunshot in a firefight. Keep them allocation-light, do no DB work
  inline, and queue flags for batch insert. A handler that queries MySQL per damage event is
  itself the outage.
- Tune thresholds against a real firefight before enabling auto-action. Legitimate high
  damage exists (explosives, vehicle collisions), and a 30-minute tester gunfight should
  produce zero flags before you turn punishment on.

## Weapon and inventory reconciliation

The inventory system is the truth for what a player has. Periodically compare the ped's
actual weapon (`GetSelectedPedWeapon`) against inventory contents server-side, and flag the
mismatch. Do it on an interval measured in tens of seconds, not per tick, and only strip on
certainty.

## What not to build

No client-side native scanning, no "am I cheating" heartbeat, no client-reported integrity
check. Anything running on the client can be unloaded or lied to, so it produces confidence
without protection. Every guard in this file runs server-side on server-visible data, which
is the only reason any of it holds.
