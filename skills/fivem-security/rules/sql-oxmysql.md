# SQL safety with oxmysql

Every value that reaches a query must be a placeholder parameter. String concatenation of a
player-supplied value into SQL is an injection, and in a FiveM server the player supplies far
more than login forms: character names, plates, invoice notes, phone messages, search boxes,
and any NUI text field.

## Placeholders, always

```lua
-- WRONG: the plate comes from the client
MySQL.query('SELECT * FROM player_vehicles WHERE plate = "' .. plate .. '"')

-- WRONG: string.format is still concatenation
MySQL.query(('SELECT * FROM users WHERE cid = "%s"'):format(cid))

-- RIGHT
MySQL.query('SELECT * FROM player_vehicles WHERE plate = ?', { plate })

-- RIGHT: named placeholders
MySQL.query('SELECT * FROM users WHERE cid = :cid AND active = :active',
    { cid = cid, active = 1 })
```

## The API

Callback form and awaited form of the same calls:

| Call | Returns |
|---|---|
| `MySQL.query` / `MySQL.query.await` | array of rows |
| `MySQL.single` / `.await` | first row or `nil` |
| `MySQL.scalar` / `.await` | first column of the first row |
| `MySQL.insert` / `.await` | inserted id |
| `MySQL.update` / `.await` | affected row count |
| `MySQL.prepare` / `.await` | prepared statement, good for repeated writes |
| `MySQL.transaction` / `.await` | all-or-nothing batch |

Use the awaited form inside `lib.callback.register` handlers and `CreateThread`, so the code
reads sequentially. Use `MySQL.transaction` when two writes must both land, such as debiting
one account and crediting another; a failed second write with no transaction is how money
gets created.

## Identifiers cannot be parameterised

Placeholders bind values, not table or column names. If a query needs a dynamic column or
sort order, map the client's input through a whitelist:

```lua
local SortColumns = { date = 'created_at', amount = 'amount', name = 'sender_name' }

local column = SortColumns[data.sortBy]
if not column then return end
local dir = data.desc and 'DESC' or 'ASC'

MySQL.query(('SELECT * FROM invoices WHERE owner = ? ORDER BY %s %s LIMIT 50')
    :format(column, dir), { cid })
```

The formatted parts are values you wrote, selected by a key lookup. The client never
contributes a substring of the SQL.

## Bound the result set

- `LIMIT` every list query, and paginate rather than returning a whole table. A query that
  returns 40 000 rows to build a UI list is a self-inflicted outage.
- Never send a whole row to the NUI when it contains fields the UI does not display,
  especially not other players' identifiers.
- Index the columns you filter on (`identifier`, `citizenid`, `plate`, owner columns).
  A missing index turns a fast query into a table scan under load.
- Enable slow-query logging (`set mysql_slow_query_warning 200`) and treat what it prints as
  a bug list, not noise.

## Errors and shape

Check the shape of what came back before indexing it. A failed query returns `nil` or an
empty array, and `rows[1].amount` on `nil` kills the handler mid-transaction, sometimes after
money has already left an account. Order writes so the debit and the credit are in one
transaction, and validate before either.
