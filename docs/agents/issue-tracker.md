# Issue tracker

Issues and specs live in GitHub Issues for `SGreeley/ai-coding-crash-course-sg`.
Use `gh` from this clone and pass `--repo SGreeley/ai-coding-crash-course-sg`
to issue commands.

- Publish a spec or ticket with `gh issue create --title "<title>" --body-file <file>`.
- Fetch a ticket with `gh issue view <number> --json number,title,body,labels,comments`.
- List tickets with `gh issue list`, using `--state` and `--label` as needed.
- Apply or remove labels with `gh issue edit --add-label` or `--remove-label`.
- Post updates with `gh issue comment <number> --body-file <file>`. To close a
  ticket, post the resolution first, then run `gh issue close <number>`.
- Use native GitHub sub-issues for parent-child relationships and native issue
  dependencies for blockers. Where those features are unavailable, use
  `Part of #<parent>` and `Blocked by: #<issue>` in the child body. A ticket
  becomes unblocked when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Wayfinding

Use a GitHub issue labeled `wayfinder:map` for the map and link tickets as
sub-issues. If sub-issues are unavailable, list the tickets in the map body
and add `Part of #<map>` to each ticket. Label tickets `wayfinder:research`,
`wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`.

Choose the first open, unassigned ticket in map order with no open blockers.
Claim it with `gh issue edit <number> --add-assignee @me`. When it is resolved,
post the result, close the ticket, and add a short summary and link to the
map's Decisions-so-far section.
