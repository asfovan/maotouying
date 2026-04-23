// Thin bridge for running Windows-side build commands from WSL.
// The actual work happens in windows-build.ps1.

import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SUPPORTED_ACTIONS = new Set(["help", "install", "cargo-check", "tauri-dev", "tauri-build"])

function toWindowsPath(inputPath) {
  if (/^[A-Za-z]:\\/.test(inputPath)) {
    return inputPath
  }

  const normalized = inputPath.replace(/\\/g, "/")
  const match = normalized.match(/^\/mnt\/([a-zA-Z])\/(.*)$/)
  if (match) {
    const drive = match[1].toUpperCase()
    const rest = match[2].replace(/\//g, "\\")
    return `${drive}:\\${rest}`
  }

  return normalized.replace(/\//g, "\\")
}

function printUsage() {
  console.log("Windows bridge commands:")
  console.log("  npm run bridge:windows:install")
  console.log("  npm run bridge:windows:cargo:check")
  console.log("  npm run bridge:windows:tauri:dev")
  console.log("  npm run bridge:windows:tauri:build")
}

const action = process.argv[2] || "help"
const extraArgs = process.argv.slice(3)
const scriptPath = toWindowsPath(path.join(__dirname, "windows-build.ps1"))

if (!SUPPORTED_ACTIONS.has(action)) {
  console.error(`Unsupported bridge action: ${action}`)
  printUsage()
  process.exit(1)
}

const child = spawn(
  "powershell.exe",
  [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    action,
    ...extraArgs,
  ],
  {
    stdio: "inherit",
  }
)

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})
