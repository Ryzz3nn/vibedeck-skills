# vibedeck-skills

Skills for coding agents (Claude Code, Codex, Grok), kept in one place with a machine readable index.

The repository is at https://github.com/Ryzz3nn/vibedeck-skills. VibeDeck apps read `catalog.json` from it to list the skills, install them and offer updates. You can also use any skill without an app.

## Layout

- `skills/<id>/` holds one skill: `SKILL.md`, `skill.json` and any extra files.
- `catalog.json` is generated from those folders. Do not edit it by hand.
- `scripts/build-catalog.mjs` validates the skills and writes the catalog.
- `docs/FORMAT.md` describes `catalog.json` and the install marker for app developers.

## Install a skill by hand

1. Download or clone this repository.
2. Copy the whole folder `skills/<id>/` into your agent's skills folder. For Claude Code that is `~/.claude/skills/<id>/`. For other agents, see their documentation.
3. Start a new agent session.

Read `SKILL.md` and any extra files before you install a skill: an agent follows what they say.

A skill installed by hand has no install marker, so the apps will not update or remove it.

## Add a skill

1. Create `skills/<id>/`, where `<id>` is lowercase kebab-case.
2. Add `SKILL.md`, starting with frontmatter whose `name` equals `<id>`:

   ```
   ---
   name: my-skill
   description: What it does and when an agent should use it.
   ---
   ```

3. Add `skill.json`. See [docs/FORMAT.md](docs/FORMAT.md) for every field.
4. Run `node scripts/build-catalog.mjs`, then `node --test "scripts/*.test.mjs"`.
5. Commit the skill and `catalog.json` together. The owner signs the list (`catalog.json.sig`) before it goes to `main`, and the apps refuse a list without a valid signature.

[CONTRIBUTING.md](CONTRIBUTING.md) lists the rules a skill must pass.

## Licence

There is no licence for the repository as a whole. The licence is stated per skill, in the `license` field of its `skill.json`. A value of `NOASSERTION` means no licence has been chosen for that skill yet.
