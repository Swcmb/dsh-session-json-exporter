# DSH Session JSON Exporter

A read-only CLI that exports one DeepSeek Harness Session to a portable JSON document.
It uses DSH's own JSONL persistence provider, so Zstandard decoding, event validation,
and supported historical-format conversion remain owned by DSH.

## Requirements

- Run inside a checkout of `deepseek-ai/deepseek-harness`.
- Use the Node.js version supported by the checkout (currently Node 24.22.3+ or 26.13.1+).
- Install the repository dependencies with `pnpm install`.

## Install

Copy `export-session-json.ts` to the DSH repository's `scripts/` directory.

## Usage

```powershell
pnpm exec tsx scripts/export-session-json.ts <SESSION_ID>
```

The default session root is `$DSH_HOME/sessions`; when `DSH_HOME` is unset, it is `~/.dsh/sessions`.
The default output is `./session-<SESSION_ID>.json`.

Choose a different output path:

```powershell
pnpm exec tsx scripts/export-session-json.ts <SESSION_ID> --output .\exports\conversation.json
```

Choose a custom session root:

```powershell
pnpm exec tsx scripts/export-session-json.ts <SESSION_ID> --sessions-dir D:\dsh-data\sessions
```

## JSON structure

```json
{
  "format": "deepseek-harness-session",
  "schemaVersion": 1,
  "exportedAt": "2026-11-27T12:00:00.000Z",
  "source": {
    "backend": "dsh-session-persistence-jsonl",
    "physicalFormatVersion": 4,
    "compression": "zstd"
  },
  "session": {
    "id": "...",
    "header": {},
    "inheritedEventCount": 0,
    "eventCount": 2,
    "events": [
      { "type": "user/message", "seq": 0, "time": 0, "data": {} },
      { "type": "assistant/message", "seq": 1, "time": 1, "data": {} }
    ]
  }
}
```

The `events` array contains the complete logical event log returned by DSH, preserving event
order, sequence numbers, timestamps, payloads, and event-specific fields. It is not a lossy
`role`/`content` transcript. `header.version` is the logical format version exposed by DSH;
`source.physicalFormatVersion` records the selected on-disk generation.

## Safety and behavior

- Opens the Session with `open(id, 'read')` and closes the read handle.
- Does not create an Agent, call a model, or require an API key.
- Does not write to, repair, or upgrade the source Session log.
- Reads compressed V4 logs such as `session.v4.jsonl.zstd` and raw JSONL logs.
- Uses DSH's persistence reader for supported historical generations.
- Refuses to overwrite an existing output file. Select another `--output` path.
