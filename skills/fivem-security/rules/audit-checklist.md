# Security audit pass

Use this when reviewing a resource, not when writing one. Work through it file by file and
report findings with file:line, the exploit path, severity, and the fix. If you cannot state
what a compromised client sends and what it gets back, it is not a finding.

## Severity

| Level | Meaning |
|---|---|
| **certain** | A working exploit exists today: money, items, or admin power obtainable. |
| **probable** | Exploitable given a condition you could not verify (a config value, a sibling resource). Say which condition. |
| **hardening** | No exploit path found, but the pattern removes a class of future bug. |

## Server files

- [ ] Every `RegisterNetEvent` handler captures `source` into a local on the first line, and
      uses that local after any yield.
- [ ] Internal-only events use `AddEventHandler` **without** `RegisterNetEvent`, so clients
      cannot reach them.
- [ ] No amount, price, payout, item price, or duration is read from the client payload.
      Values come from `Config`, a DB row, or a server table.
- [ ] Client-supplied identifiers select from a whitelist or a `WHERE` clause. None becomes a
      table key, a file path, or SQL text that is trusted.
- [ ] Every argument type is validated: numbers bounded and integer-checked where relevant,
      strings length-capped, tables shape-checked, `NaN` and infinity rejected.
- [ ] Position-dependent actions check server-side distance with a latency margin.
- [ ] State-dependent actions re-verify the state server-side (on the job, on duty, alive, in
      the vehicle, owns the row) at the moment of the action.
- [ ] Ownership is proved from the DB against the server-side citizen id, on every mutation
      and not only when the list was fetched.
- [ ] Staff actions check `IsPlayerAceAllowed` or a server-side group check inside the
      handler. Admin commands are registered restricted.
- [ ] Money and item moves go through the framework or the server's economy resource, in a
      transaction where two writes must both land.
- [ ] Every player-reachable handler has a rate limit or cooldown, counting failed calls too.
- [ ] Cooldown, session, and bucket tables are cleared on `playerDropped`.
- [ ] All SQL uses `?` or named placeholders. Dynamic columns come from a whitelist map.
      List queries have `LIMIT`.
- [ ] `TriggerClientEvent` targets a specific source. No `-1` broadcast of per-player or
      sensitive data.
- [ ] Statebag handlers validate type and resolve the player with
      `GetPlayerFromStateBagName`. Security-relevant keys are server-owned, and divergent
      client writes are overwritten and flagged.
- [ ] Exports that only sibling resources should call check `GetInvokingResource()`.
- [ ] Suspicious refusals are logged with identifier, event, and value. No per-tick logging.

## Client files

- [ ] No client-side check is the only barrier for a server action.
- [ ] Every `RegisterNUICallback` calls `cb` on all paths.
- [ ] `SetNuiFocus(false, false)` on every close path, including death and `onResourceStop`.
- [ ] No token, webhook, connection string, or admin identifier list appears anywhere under
      `html/` or in a client script.
- [ ] `SendNUIMessage` payloads contain only what the UI renders. No full DB rows, no other
      players' identifiers.

## Entity and game-event surface (if the resource spawns or damages anything)

- [ ] Vehicles, peds, and props the resource owns are created server-side, not requested from
      a client.
- [ ] Spawned entities are attributed (a `spawnedBy`-style statebag or equivalent) so the
      guard layer can tell them from injected ones.
- [ ] Nothing auto-deletes or auto-punishes on "untagged entity" alone. Certainty only.
- [ ] Game-event handlers (`explosionEvent`, `weaponDamageEvent`, ...) are allocation-light,
      do no inline DB work, and have thresholds tuned against a real firefight.

## Report format

```
certain  server/main.lua:212  payout amount taken from client
  A modded client sends TriggerServerEvent('job:claim', 9999999) and the handler passes
  the argument to AddMoney, so any player mints money at will.
  Fix: drop the argument, read Config.Payout, verify ActiveJobs[src].finished first.
```

End with the two or three fixes that remove the most risk, and ask which to apply. Do not
apply fixes during an audit unless asked.
