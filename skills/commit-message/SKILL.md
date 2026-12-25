---
name: commit-message
description: Write a clear conventional commit message for staged changes. Use when the user asks for a commit message or is about to commit.
---

# Commit message

Write one commit message that describes the staged changes.

## Steps

1. Read the staged diff with `git diff --staged`. If nothing is staged, say so and stop.
2. Look at recent history with `git log --oneline -10` and follow the style the repository already uses.
3. If the diff holds unrelated changes, suggest splitting it and write one message per part.
4. Write the message. Do not run `git commit` unless the user asks for it.

## Format

```
<type>(<scope>): <summary>

<body>
```

- `type` is one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.
- `scope` names the part of the project that changed. Leave it out if no single part fits.
- `summary` uses the imperative mood ("add", not "added"), has no final period, and keeps the first line within 72 characters.
- `body` is optional. Use it to explain why the change was needed, wrapped near 72 characters.
- For a breaking change, add `!` after the type or scope and a `BREAKING CHANGE:` line that says what callers must do.

## Rules

- Describe only what the diff shows. Do not invent motives, issue numbers or test results.
- Never copy secrets, keys or personal details from the diff into the message.

## Example

```
fix(parser): accept empty config files

An empty file raised an error on startup. Treat it as an empty
object so a fresh install can run without any setup.
```
