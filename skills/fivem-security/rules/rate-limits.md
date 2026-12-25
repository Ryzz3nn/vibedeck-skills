# Rate limiting

Validation stops wrong values. It does not stop volume. A correct, fully validated handler
called thousands of times a second still exhausts the DB pool, fills the event queue, and
takes the server down. Every net event and NUI callback reachable by a player needs a bound.

## Token bucket, per player, per action

```lua
local buckets = {}   -- ['src:key'] = { count, windowStart }

local function RateOk(src, key, max, windowSec)
    local k = src .. ':' .. key
    local now = os.time()
    local b = buckets[k]
    if not b or now - b.windowStart >= windowSec then
        buckets[k] = { count = 1, windowStart = now }
        return true
    end
    b.count = b.count + 1
    return b.count <= max
end

AddEventHandler('playerDropped', function()
    local src = tostring(source)
    for k in pairs(buckets) do
        if k:sub(1, #src + 1) == src .. ':' then buckets[k] = nil end
    end
end)
```

The `playerDropped` cleanup is not optional. Without it the table grows for the lifetime of
the process, which is a slow leak that only shows up after a busy evening.

## Choosing the limits

| Action class | Reasonable bound |
|---|---|
| Open a menu, fetch a dashboard | 5 per 10 s |
| Mutate money, items, vehicles | 1 per action, plus the action's own cooldown |
| Interaction spam (target, door, pickup) | 10 per 10 s |
| Anything that writes a DB row per call | 1 per 2 s, hard |
| Search or autocomplete from a text field | debounce in the UI **and** limit on the server |

Set the limit from what a human can actually do. A player cannot legitimately pay an invoice
20 times a second, so the limit is not a guess.

## Cooldowns are not rate limits

They solve different problems, and most handlers need both:

- **Cooldown**: this specific action cannot repeat for N seconds (one payout per minute).
- **Rate limit**: this player cannot call this handler more than N times per window,
  regardless of outcome, including calls that fail validation.

Count the failures too. An attacker probing an event gets refused every time, and a limit
that only counts successes never trips.

## Server-side debounce for streams

For genuinely high-rate legitimate input (a search box, a live position feed), debounce on the
client and still cap on the server, then coalesce: keep the latest value and process it on an
interval rather than processing every message.

## Escalation

A tripped limit returns early and silently. A player tripping the same limit repeatedly is a
signal: flag it, alert staff, and let the action ladder decide. Do not answer a rate-limit
violation with a player-facing error message that tells the attacker the limit's shape.

## Reuse the shared limiter

If the server already ships a central limiter, call it rather than hand-rolling a table per
resource, for example `exports['my-anticheat']:RateOk(src, key, max, windowSec)`. A shared
limiter can also feed the flag stream, so violations end up in one place instead of scattered
prints.
