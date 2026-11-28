# DSH Session JSON Exporter

A read-only CLI that exports one DeepSeek Harness Session to a portable JSON document.

This is a **standalone, zero-dependency** rewrite of the original `export-session-json.ts`:
it reads the session's physical JSONL generation directly and decodes Zstandard with
Node.js's built-in `node:zlib`, so no DSH repository checkout, no `pnpm install`,
and no `tsx` are required.

Requirements: Node.js ≥ 24 (built-in zstd support, tested on 24.22).

## Usage

```powershell
node export-session-json.mjs <SESSION_ID> [options]
```

The default session root is `$DSH_HOME/sessions`; when `DSH_HOME` is unset, it is `~/.dsh/sessions`.
The default output is `./session-<SESSION_ID>.json` (a leading `session-` in the id is not duplicated).

Choose a different output path:

```powershell
node export-session-json.mjs <SESSION_ID> --output .\exports\conversation.json
```

Choose a custom session root:

```powershell
node export-session-json.mjs <SESSION_ID> --sessions-dir D:\dsh-data\sessions
```

## JSON structure

```json
{
  "format": "deepseek-harness-session",
  "schemaVersion": 1,
  "exportedAt": "2026-11-28T00:00:00.000Z",
  "source": {
    "backend": "dsh-session-persistence-jsonl",
    "physicalFormatVersion": 4,
    "compression": "zstd"
  },
  "session": {
    "id": "session-...",
    "header": { "type": "session", "version": 4, "...": "..." },
    "inheritedEventCount": 0,
    "eventCount": 8922,
    "events": [
      { "seq": 0, "type": "permission/preset", "time": 0, "data": {} }
    ]
  }
}
```

The `events` array contains the complete logical event log as stored on disk, preserving
event order, sequence numbers, timestamps, payloads, and event-specific fields. It is not
a lossy `role`/`content` transcript. The first line of the log (`{"type":"session",...}`)
is exported as `session.header`; `inheritedEventCount` is always 0 because a raw
generation log has no cross-session inheritance metadata.

## Safety and behavior

- Opens the log read-only and never writes to, repairs, or upgrades the source.
- Reads compressed (`session.v4.jsonl.zstd`) and raw (`session.vN.jsonl`) generations,
  picking the highest generation present.
- Refuses to overwrite an existing output file (`--output` another path).
- Validates that every line parses as JSON and that the first line is a `session` record.

## Differences from the original TS script

The original `export-session-json.ts` used DSH's own persistence provider inside a
repository checkout for zstd decoding, event validation, and historical-format conversion.
This rewrite reads the on-disk generation directly, so for logs of *historical physical
formats other than V4* it may behave differently; for V4 (the current format) the result
is the same event stream.
