#!/usr/bin/env node
/**
 * Export one DeepSeek Harness Session as a portable JSON document.
 *
 * Standalone, zero-dependency rewrite of scripts/export-session-json.ts:
 * reads the session's physical JSONL generation directly (zstd via node:zlib),
 * keeping the same output document shape.
 *
 * Usage:
 *   node export-session-json.mjs <SESSION_ID> [options]
 *
 * Options:
 *   --sessions-dir PATH  Session storage root (default: $DSH_HOME/sessions or ~/.dsh/sessions)
 *   --output PATH        Output JSON path (default: ./session-<SESSION_ID>.json)
 *   --help               Show this help
 */

import { readdir, lstat, mkdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { zstdDecompressSync } from 'node:zlib'

const USAGE = `Usage: node export-session-json.mjs <SESSION_ID> [options]

Export a DSH Session to a standard JSON file without changing the source log.

Options:
  --sessions-dir PATH  Session storage root (default: $DSH_HOME/sessions or ~/.dsh/sessions)
  --output PATH        Output JSON path (default: ./session-<SESSION_ID>.json)
  --help               Show this help
`

/** Find the requested Session's physical generation log file. */
async function findSessionLog(root, id) {
  let projects
  try {
    projects = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`Session directory does not exist: ${root}`)
    throw error
  }

  const matches = []
  for (const project of projects) {
    if (!project.isDirectory() || project.isSymbolicLink()) continue

    const directory = join(root, project.name, id)
    let metadata
    try {
      metadata = await lstat(directory)
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) continue

    const entries = await readdir(directory, { withFileTypes: true })
    const generations = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const match = /^session\.v(\d+)\.jsonl(\.zstd)?$/.exec(entry.name)
      if (match) {
        generations.push({
          file: join(directory, entry.name),
          version: Number(match[1]),
          compression: match[2] === '.zstd' ? 'zstd' : 'none',
        })
      }
    }
    if (generations.length === 0) continue
    const latest = generations.reduce((a, b) => (b.version > a.version ? b : a))
    matches.push(latest)
  }

  if (matches.length === 0) throw new Error(`Session not found: ${id}`)
  if (matches.length > 1) {
    throw new Error(`Session ID is present in multiple project directories: ${id}`)
  }
  return matches[0]
}

function defaultSessionsDirectory() {
  const dshHome = process.env.DSH_HOME
    ? resolve(dshHomeExpand(process.env.DSH_HOME))
    : join(homedir(), '.dsh')
  return join(dshHome, 'sessions')
}

function dshHomeExpand(p) {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2))
  return p
}

function defaultOutputPath(id) {
  const bare = id.startsWith('session-') ? id.slice('session-'.length) : id
  return resolve(`session-${bare}.json`)
}

async function runExport(id, sessionsDir, outputPath) {
  const log = await findSessionLog(sessionsDir, id)
  const raw = readFileSync(log.file)
  const text = log.compression === 'zstd' ? zstdDecompressSync(raw).toString('utf8') : raw.toString('utf8')
  const lines = text.split('\n').filter(line => line.trim() !== '')
  if (lines.length === 0) throw new Error(`Session log is empty: ${log.file}`)

  let header
  const events = []
  for (let i = 0; i < lines.length; i++) {
    let parsed
    try {
      parsed = JSON.parse(lines[i])
    } catch (error) {
      throw new Error(`Invalid JSON on line ${i + 1} of ${log.file}: ${error.message}`)
    }
    if (i === 0) header = parsed
    else events.push(parsed)
  }
  if (header?.type !== 'session') {
    throw new Error(`Unexpected log header in ${log.file}: first line is not a "session" record`)
  }

  const document = {
    format: 'deepseek-harness-session',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    source: {
      backend: 'dsh-session-persistence-jsonl',
      physicalFormatVersion: log.version,
      compression: log.compression,
    },
    session: {
      id,
      header,
      inheritedEventCount: 0,
      eventCount: events.length,
      events,
    },
  }

  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })

  console.log(`Exported Session: ${id}`)
  console.log(`Physical format: V${log.version} (${log.compression})`)
  console.log(`Logical format: V${header.version ?? '?'}`)
  console.log(`Events: ${events.length}`)
  console.log(`Output: ${outputPath}`)
}

function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        'sessions-dir': { type: 'string' },
        output: { type: 'string' },
        help: { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (error) {
    console.error(`Invalid arguments: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
    process.exitCode = 2
    return
  }

  const { values, positionals } = parsed

  if (values.help) {
    console.log(USAGE)
    return
  }
  if (positionals.length !== 1 || positionals[0] === '') {
    console.error(`Exactly one non-empty SESSION_ID is required.\n\n${USAGE}`)
    process.exitCode = 2
    return
  }

  const id = positionals[0]
  const sessionsDir = resolve(dshHomeExpand(values['sessions-dir'] ?? defaultSessionsDirectory()))
  const outputPath = resolve(values.output ?? defaultOutputPath(id))
  runExport(id, sessionsDir, outputPath).catch((error) => {
    console.error(`Export failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

main()
