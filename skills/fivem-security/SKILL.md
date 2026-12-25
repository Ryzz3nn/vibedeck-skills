---
name: fivem-security
description: Harden FiveM/RedM resources against cheaters and exploits - server authority, safe net events, entity and game-event filtering (entityCreating, explosionEvent, weaponDamageEvent), ACE permission checks, state bag validation, oxmysql injection safety, rate limiting, and the NUI trust boundary. Use when writing or reviewing any server_script or client_script that moves money, items, vehicles, jobs, or admin actions, when auditing a resource for exploits, when a player reports something "impossible" happening, or when the user says anti-cheat, exploit, cheater, dupe, injector, or security review.
---

# FiveM security and anti-exploit

One assumption drives every rule here: **the client is fully compromised**. It can call any
net event with any arguments, at any rate, from anywhere on the map, with any resource
unloaded. Nothing that runs on the client is a control. It is a convenience.

So the model is: **the client requests, the server decides**. Every rule below follows from
that sentence.

## The five failures behind almost all real incidents

1. **An amount or price arrives from the client.** `TriggerServerEvent('job:pay', amount)`.
   The server must derive the number from its own config or DB, never accept it.
2. **No state or distance check.** The event is real, but the player was never on the job, or
   is 3 km from the shop. Verify both server-side, every time.
3. **A missing `RegisterNetEvent`, or `source` trusted after a yield.** See `rules/events.md`.
   Capture `source` into a local on the first line of the handler.
4. **Permission decided on the client.** The NUI hides the admin button, so the handler
   assumes only admins call it. Check ACE or job/grade on the server, inside the handler.
5. **No rate limit.** A fully validated handler still takes the server down when it is called
   4000 times a second. See `rules/rate-limits.md`.

## Rule map

Read the file that matches the surface you are touching. Do not preload all of them.

- **rules/events.md** - net events end to end: `RegisterNetEvent` vs `AddEventHandler`,
  capturing `source`, argument type validation, distance and state checks, targeting
  `TriggerClientEvent`, why event-name obfuscation is not security, `GetInvokingResource`.
- **rules/entities-game-events.md** - client-spawned entities and spoofed game events: the
  two-stage `entityCreating` / `entityCreated` guard, attribution by owner and population
  type, then `explosionEvent`, `weaponDamageEvent`, `giveWeaponEvent`,
  `startProjectileEvent`, `ptFxEvent`, `fireEvent`, `CancelEvent`, and entity lockdown.
- **rules/permissions-ace.md** - `IsPlayerAceAllowed`, ACE groups over hardcoded identifier
  lists, job/grade and gang checks server-side, restricted commands, admin immunity.
- **rules/state-bags.md** - which side may write what, validating
  `AddStateBagChangeHandler` input, and why client-set entity state is untrusted input.
- **rules/sql-oxmysql.md** - placeholders over concatenation, the oxmysql API, identifiers
  that cannot be parameterised, row limits.
- **rules/rate-limits.md** - token buckets, per-source keys, cleanup on `playerDropped`,
  cooldowns for NUI callback and interaction spam.
- **rules/nui-client-boundary.md** - NUI is client code: everything arriving from it is
  player-controlled, and nothing secret may ship inside `html/`.
- **rules/audit-checklist.md** - the review pass. Use it when auditing a resource or before
  shipping anything that touches money, items, or admin power.

## Writing versus reviewing

**Writing new code:** apply the rules inline, and state the server-authority boundary in one
line, for example "server computes the payout from `Config.Payout`, verifies clock-in state
and distance to the depot, one claim per 60 s per player".

**Auditing existing code:** run `rules/audit-checklist.md`. Report each finding with
severity, file:line, and the concrete exploit path. A finding with no stated exploit path is
speculation; verify it or drop it.

## Detection, not evasion

This skill defends a server you operate: validation, filtering, logging, alerting, banning.
It is not for building cheats, bypasses, or detection evasion. Auto-punish only on
server-observed certainty and keep heuristics alert-only, because a false positive that bans
a paying player costs more than the exploit did.

## Helper names in the examples

`Flag(src, reason, data, severity)` and `RateOk(src, key, max, windowSec)` are not natives.
They stand for your own logging or alerting helper and your rate limiter
(`rules/rate-limits.md` has a sketch of `RateOk`). If the server already ships such
primitives, reuse them instead of rebuilding them.
