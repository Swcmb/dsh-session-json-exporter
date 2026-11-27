/** Export one DeepSeek Harness Session as a portable JSON document. */

import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { resolveDshHome, expandHomePath } from '../packages/util/home-paths/src/index.ts'
import {
  encodeSegment,
  parseGenerationLogFilename,
  type JsonlCompression,
} from '../packages/session/session-persistence-jsonl/src/format.ts'
import { readdir, lstat, mkdir, writeFile } from 'node:fs/promises'
import type { Dirent, Stats } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const USAGE = `Usage: pnpm exec tsx scripts/export-session-json.ts <SESSION_ID> [options]

Export a DSH Session to a standard JSON file without changing the source log.

Options:
  --sessions-dir PATH  Session storage root (default: $DSH_HOME/sessions or ~/.dsh/sessions)
  --output PATH        Output JSON path (default: ./session-<SESSION_ID>.json)
  --help               Show this help
`

interface SessionArtifact {
  readonly compression: JsonlCompression
  readonly version: number
}

interface ExportDocument {
  readonly format: 'deepseek-harness-session'
  readonly schemaVersion: 1
  readonly exportedAt: string
  readonly source: {
    readonly backend: 'dsh-session-persistence-jsonl'
    readonly physicalFormatVersion: number
    readonly compression: JsonlCompression
  }
  readonly session: {
    readonly id: string
    readonly header: unknown
    readonly inheritedEventCount: number
    readonly eventCount: number
    readonly events: readonly unknown[]
  }
}

function defaultSessionsDirectory(): string {
  return join(resolveDshHome(), 'sessions')
}

/** Find the requested Session's physical generation and its encoding. */
async function findSessionArtifact(root: string, id: string): Promise<SessionArtifact> {
  let projects: Dirent[]
  try {
    projects = await readdir(root, { withFileTypes: true })
  } catch (error: unknown) {
    if (isErrno(error, 'ENOENT')) {
      throw new Error(`Session directory does not exist: ${root}`)
    }
    throw error
  }

  const encodedId = encodeSegment(id)
  const matches: SessionArtifact[] = []

  for (const project of projects) {
    if (!project.isDirectory() || project.isSymbolicLink()) continue

    const directory = join(root, project.name, encodedId)
    let metadata: Stats
    try {
      metadata = await lstat(directory)
    } catch (error: unknown) {
      if (isErrno(error, 'ENOENT')) continue
      throw error
    }
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) continue

    const entries = await readdir(directory, { withFileTypes: true })
    const generations: Array<{ version: number; compression: JsonlCompression }> = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const zstdVersion = parseGenerationLogFilename(entry.name, 'zstd')
      const rawVersion = parseGenerationLogFilename(entry.name, 'none')
      if (zstdVersion !== undefined) generations.push({ version: zstdVersion, compression: 'zstd' })
      if (rawVersion !== undefined) generations.push({ version: rawVersion, compression: 'none' })
    }
    if (generations.length === 0) continue

    const encodings = new Set(generations.map(item => item.compression))
    if (encodings.size !== 1) {
      throw new Error(`Session ${JSON.stringify(id)} has mixed JSONL encodings in ${directory}`)
    }

    const latest = generations.reduce((current, candidate) =>
      candidate.version > current.version ? candidate : current,
    )
    matches.push(latest)
  }

  if (matches.length === 0) {
    throw new Error(`Session not found: ${id}`)
  }
  if (matches.length > 1) {
    throw new Error(`Session ID is present in multiple project directories: ${id}`)
  }
  return matches[0]!
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === code
}

function defaultOutputPath(id: string): string {
  return resolve(`session-${encodeSegment(id)}.json`)
}

async function exportSession(id: string, sessionsDir: string, outputPath: string): Promise<void> {
  const artifact = await findSessionArtifact(sessionsDir, id)
  const ctx = new Context()

  try {
    await ctx.plugin(JsonlSessionPersistence, {
      root: sessionsDir,
      compression: artifact.compression,
    })

    const sessionId = brandString<SessionId>(id)
    const handle = await ctx.sessionPersistence.open(sessionId, 'read')
    let snapshot
    try {
      snapshot = await handle.read()
    } finally {
      await handle.close()
    }

    const document: ExportDocument = {
      format: 'deepseek-harness-session',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      source: {
        backend: 'dsh-session-persistence-jsonl',
        physicalFormatVersion: artifact.version,
        compression: artifact.compression,
      },
      session: {
        id,
        header: handle.header,
        inheritedEventCount: handle.inheritedEventCount,
        eventCount: snapshot.events.length,
        events: snapshot.events,
      },
    }

    await mkdir(dirname(outputPath), { recursive: true })
    await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    })

    console.log(`Exported Session: ${id}`)
    console.log(`Physical format: V${artifact.version} (${artifact.compression})`)
    console.log(`Logical format: V${String(handle.header.version)}`)
    console.log(`Events: ${snapshot.events.length}`)
    console.log(`Output: ${outputPath}`)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      'sessions-dir': { type: 'string' },
      output: { type: 'string' },
      help: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  })

  if (values.help) {
    console.log(USAGE)
    return
  }
  if (positionals.length !== 1 || positionals[0] === '') {
    throw new Error(`Exactly one non-empty SESSION_ID is required.\n\n${USAGE}`)
  }

  const id = positionals[0]!
  const sessionsDir = resolve(expandHomePath(values['sessions-dir'] ?? defaultSessionsDirectory()))
  const outputPath = resolve(values.output ?? defaultOutputPath(id))
  await exportSession(id, sessionsDir, outputPath)
}

main().catch((error: unknown) => {
  console.error(`Export failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
