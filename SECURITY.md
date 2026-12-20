# Security

## Reporting a vulnerability

Please report it privately, through
[GitHub's private vulnerability reporting](https://github.com/HeyAnurAI/voice/security/advisories/new),
not in a public issue. Say what it affects, how to reproduce it, and what it lets someone do.
You'll hear back within three working days, and a fix goes out as a patch release.

## Supported versions

Fixes go into the latest release. Before 1.0, that is the only supported version.

## What the library guards

- The server (`serve`, `npx voice`) listens on `127.0.0.1` unless given a `host`, takes calls
  only with its per-run key, and refuses other websites and names pointed at it from outside.
- Model files are fetched from a pinned revision and checked by hash before they are used.
- Nothing you say leaves your computer unless your agent sends it.
