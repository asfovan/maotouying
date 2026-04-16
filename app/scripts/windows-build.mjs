import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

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

const action = process.argv[2] ?? "help"
const extraArgs = process.argv.slice(3)
const scriptPath = toWindowsPath(path.join(__dirname, "windows-build.ps1"))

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
