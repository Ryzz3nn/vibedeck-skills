# Format

For developers of apps that read this repository.

## Fetching

Everything is plain https, with no authentication:

```
https://raw.githubusercontent.com/Ryzz3nn/vibedeck-skills/main/catalog.json
https://raw.githubusercontent.com/Ryzz3nn/vibedeck-skills/main/catalog.json.sig
https://raw.githubusercontent.com/Ryzz3nn/vibedeck-skills/main/skills/<id>/<path>
```

`catalog.json.sig` is a minisign signature of `catalog.json`, base64 encoded, and `catalog.pub` is the public key. Embed the key in your app, check the signature over the exact bytes before parsing, and refuse a list that fails. Because the list holds the hash of every file, this covers the skills too. Also refuse a list with an older `generatedAt` than the one you have.

The raw host caches for a few minutes, so a catalog and a file can briefly disagree. Verify every download against its `sha256`. On a mismatch, install nothing and try again later.

## catalog.json

```json
{
  "schema": 1,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "skills": [
    {
      "id": "my-skill",
      "title": "My skill",
      "summary": "One line about what it does.",
      "category": "other",
      "tags": ["example"],
      "version": "1.0.0",
      "author": "Author name",
      "license": "MIT",
      "homepage": "https://example.com/my-skill",
      "agents": ["claude", "codex"],
      "files": [
        { "path": "SKILL.md", "size": 120, "sha256": "<64 hex characters>" }
      ],
      "size": 120
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `schema` | Format version, currently `1`. If it is a number you do not know, do not install or update. |
| `generatedAt` | ISO 8601 time of the last content change. |
| `skills` | Sorted by `id`. |
| `id` | Lowercase kebab-case. Also the folder name, both here and when installed. |
| `title` | Display name. |
| `summary` | At most 140 characters. |
| `category` | One of `CATEGORIES` in `scripts/build-catalog.mjs`. Show an unknown value as `other`. |
| `tags` | Lowercase kebab-case strings, possibly none. |
| `version` | Semver. It goes up whenever a file of the skill changes. |
| `author` | Free text. |
| `license` | Licence name of this skill, usually an SPDX identifier. `NOASSERTION` means none has been chosen. |
| `homepage` | Optional https URL. |
| `agents` | Agents the skill is meant for: `claude`, `codex`, `grok`. |
| `files` | Every file of the skill, sorted by `path`. Install exactly these. |
| `files[].path` | Relative to the skill folder, with `/` separators. |
| `files[].size`, `files[].sha256` | Of the bytes served. Text files are served with LF line endings. |
| `size` | Sum of the file sizes. |

`skill.json` in a skill folder holds the fields from `id` to `agents`. The build adds `files` and `size`.

Do not trust the catalog blindly. Before writing anything, reject an `id` that is not kebab-case and any `path` that is absolute, contains `..` or a backslash, or would resolve outside the skill folder.

## Install marker

An app that installs a skill writes `.vibedeck-skill.json` in the installed skill's folder:

```json
{
  "id": "my-skill",
  "version": "1.0.0",
  "files": [
    { "path": "SKILL.md", "sha256": "<64 hex characters>" }
  ]
}
```

`files` lists what the app wrote, with the hashes from the catalog. A skill in this repository can never ship a file with that name, because names starting with a dot are rejected.

### Rules

1. Never touch a folder without the marker. It belongs to the user. If a folder with the same `id` already exists without one, do not install over it.
2. An update is available when the catalog `version` is higher than the marker `version`, compared as semver.
3. Before updating, hash each file listed in the marker, byte for byte. If one no longer matches its recorded hash (or is gone), the user edited the skill: ask before updating.
4. Files that are not listed in the marker are the user's. Never delete them. If a new version would overwrite one, ask first.
5. A file that the new version no longer has may be removed only if it still matches its recorded hash, or the user agreed.
6. Download and verify every file before changing the installed folder. Write the marker last.
7. Both VibeDeck apps use the same marker, so either one can update what the other installed. Read the marker again right before changing anything, and keep its shape exactly as above.
