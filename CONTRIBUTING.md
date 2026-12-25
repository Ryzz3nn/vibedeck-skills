# Contributing

Node 22 is the only requirement. There is nothing to install.

```
node scripts/build-catalog.mjs          # validate and write catalog.json
node scripts/build-catalog.mjs --check  # fail if catalog.json is stale
node --test "scripts/*.test.mjs"                    # test the tooling
```

Only submit work you wrote yourself or have the right to publish, and name its licence in `skill.json`.

## Rules the build enforces

Errors are printed as `file:line: [rule] message`.

### Skills

- The folder name is lowercase kebab-case and equals `id` and the frontmatter `name`.
- `SKILL.md` starts with frontmatter that has `name` and `description`.
- `skill.json` has the fields in [docs/FORMAT.md](docs/FORMAT.md) and no others.
- At most 100 files and 2 MB per skill.
- Allowed file types: `md`, `txt`, `json`, `yaml`, `yml`, `toml`, `csv`, `tsv`, `svg`, `lua`, `luau`, `png`, `jpg`, `jpeg`, `webp`, plus files named `LICENSE` or `NOTICE`. Extensions are lowercase. `lua` and `luau` are only for source templates that are copied, never run on install. Other scripts, executables and binaries are rejected.
- SVG files may not contain scripts or event handlers.
- Names use `A-Z`, `a-z`, `0-9`, `.`, `_` and `-`. No leading or trailing dot, no Windows reserved names, no two names that differ only by case.
- No symlinks, submodules, executable bits or git-ignored files.

### Versions

If any file of a skill changes, raise `version` in its `skill.json`. The build compares with the `catalog.json` of the last commit. CI compares with the state before the push or pull request.

### Privacy and secrets

Every file that git would publish is checked, not only skills. The build fails on:

- home folder paths on Windows or Unix (write `~` or `<name>` instead)
- IP addresses other than localhost and the documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32)
- email addresses
- Discord webhook URLs
- private key blocks
- common token shapes

The matched value is never printed, only the file, line and rule.

You can also keep a `.private-words` file at the top of your clone, one word per line, for names that must never be published. Lines starting with `#` are ignored. Matching ignores letter case and also matches inside longer words. The file is git-ignored, so CI cannot check it: run the build before you push.

The gate is a safety net, not a review. It reads the current files only, not git history or commit metadata, so read your diff and your commit author details before you push.
