---
description: End of session - finish the process log, update motion tokens, then commit and push after an OK
disable-model-invocation: true
---

Wrap up this session. The user is a designer and new to git, so keep every message in plain language. Do the steps in order.

## 1. Process log

Check that today's work has complete entries in `docs/process-log.md`.

- Look at this conversation, `git status`, `git diff` and today's commits (`git log --since=midnight`) to see what changed.
- Each meaningful change needs an entry with every field filled in. Write "None" or "Not recorded" rather than guessing: never invent a reason or an alternative. If the *why* isn't clear, ask.
- Append only. Never edit or delete entries from earlier sessions; correct one with a new entry.
- The log is private: it and `portfolio-assets/` are ignored by git. Never `git add -f` them, and never copy their contents into tracked files or commit messages.

## 2. Motion tokens

If any duration, easing or spring changed in the code, update `docs/motion-tokens.md` to match. If none did, say so.

## 3. Summary, then wait

Look over the actual diff, not just the file names. Stop and say so if it holds anything private (personal details, company names, portfolio or job-search notes, secrets): **the repo is public**. Say which tests ran, and which didn't.

Then show:

- the branch, and that pushing makes this public on GitHub
- each file that will be committed, with one plain sentence about the change
- any changed file you're leaving out, and why
- the commit message you'll use
- the log entries from today, marked "private, not committed"

Ask "OK to commit and push?" and **end your turn**. Commit nothing until the user answers yes. If the answer includes changes, make them, then show the summary and ask again. If there's nothing to commit, say so and stop.

## 4. Commit and push

Only after a yes:

- Stage the listed files by name (never `git add -A` or `git add .`), and check `git diff --cached --stat` matches the summary.
- Commit with a clear message: what changed and why, in a sentence or two.
- Push the current branch. Never force-push. If the push is refused, stop and explain instead of working around it.
- Finish with the commit's short id and one sentence on what is now on GitHub.
