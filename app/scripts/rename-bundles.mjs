#!/usr/bin/env node
// Legacy bundle-rename helper.
//
// productName in tauri.conf.json is now "maotouying" (ASCII), so Tauri emits
// `maotouying_*.dmg` / `maotouying_*-setup.exe` directly and this script is a
// no-op on current branches. It is retained to keep historical branches whose
// productName is still the Chinese "榛果" buildable — running it there will
// rename `榛果_*.dmg` → `maotouying_*.dmg`.
//
// Idempotent: re-running on already-renamed artifacts is a no-op.

import { readdirSync, renameSync, statSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const ZH_PREFIX = "榛果"
const ASCII_PREFIX = "maotouying"

const __filename = fileURLToPath(import.meta.url)
const APP_ROOT = dirname(dirname(__filename))

// Bundle output directories Tauri may produce. Skip silently if a dir doesn't
// exist (e.g. macOS dirs on a Windows-only build).
const BUNDLE_DIRS = [
  join(APP_ROOT, "src-tauri", "target", "release", "bundle", "nsis"),
  join(APP_ROOT, "src-tauri", "target", "release", "bundle", "dmg"),
  join(APP_ROOT, "src-tauri", "target", "release", "bundle", "macos"),
  join(APP_ROOT, "src-tauri", "target", "x86_64-apple-darwin", "release", "bundle", "dmg"),
  join(APP_ROOT, "src-tauri", "target", "x86_64-apple-darwin", "release", "bundle", "macos"),
]

function dirExists(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

let renamed = 0
let skipped = 0

for (const dir of BUNDLE_DIRS) {
  if (!dirExists(dir)) {
    continue
  }
  for (const entry of readdirSync(dir)) {
    if (!entry.startsWith(ZH_PREFIX)) {
      continue
    }
    const newEntry = ASCII_PREFIX + entry.slice(ZH_PREFIX.length)
    const fromPath = join(dir, entry)
    const toPath = join(dir, newEntry)
    try {
      // If both names exist (e.g. interrupted previous run), prefer the newer
      // ASCII file and remove the leftover Chinese one rather than overwrite.
      const targetExists = statSync(toPath).isFile()
      if (targetExists) {
        skipped++
        console.log(`skip (target exists): ${fromPath}`)
        continue
      }
    } catch {
      // toPath doesn't exist — proceed.
    }
    renameSync(fromPath, toPath)
    renamed++
    console.log(`rename: ${entry} -> ${newEntry}`)
  }
}

console.log(`rename-bundles: ${renamed} renamed, ${skipped} skipped`)
