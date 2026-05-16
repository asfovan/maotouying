#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs"
import { access } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const appRoot = resolve(__dirname, "..")

const args = parseArgs(process.argv.slice(2))
const expectedVersion = args.version
const targets = args.targets.length > 0 ? args.targets : ["mac-aarch64", "windows-x64"]

const errors = []
const warnings = []

function main() {
  const packageJson = readJson(join(appRoot, "package.json"))
  const tauriConfig = readJson(join(appRoot, "src-tauri", "tauri.conf.json"))
  const capabilities = readJson(join(appRoot, "src-tauri", "capabilities", "default.json"))
  const cargoToml = readFileSync(join(appRoot, "src-tauri", "Cargo.toml"), "utf8")
  const cargoVersion = readCargoPackageVersion(cargoToml)

  checkVersions({
    packageVersion: packageJson.version,
    tauriVersion: tauriConfig.version,
    cargoVersion,
  })
  checkTauriConfig(tauriConfig)
  checkCapabilities(capabilities)

  if (!args.skipEnv) {
    checkEnv()
  }

  if (!args.skipTools) {
    checkTools()
  }

  if (args.artifacts) {
    // Artifact filenames are renamed to ASCII by scripts/rename-bundles.mjs
    // after the Tauri build so they can be uploaded / referenced over HTTPS
    // safely. productName (`榛果`) stays for OS-visible app naming.
    checkArtifacts("zhenguo", packageJson.version, targets)
  }

  printResults()

  if (errors.length > 0) {
    process.exit(1)
  }
}

function parseArgs(rawArgs) {
  const parsed = {
    artifacts: false,
    publish: false,
    skipEnv: false,
    skipTools: false,
    targets: [],
    version: null,
  }

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index]

    switch (arg) {
      case "--artifacts":
        parsed.artifacts = true
        break
      case "--publish":
        parsed.publish = true
        break
      case "--skip-env":
        parsed.skipEnv = true
        break
      case "--skip-tools":
        parsed.skipTools = true
        break
      case "--target": {
        const value = rawArgs[index + 1]
        if (!value) {
          errors.push("--target requires a value")
          break
        }
        parsed.targets.push(value)
        index += 1
        break
      }
      case "--version": {
        const value = rawArgs[index + 1]
        if (!value) {
          errors.push("--version requires a value")
          break
        }
        parsed.version = value
        index += 1
        break
      }
      case "--help":
        printHelp()
        process.exit(0)
        break
      default:
        errors.push(`Unknown argument: ${arg}`)
    }
  }

  return parsed
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"))
}

function readCargoPackageVersion(cargoToml) {
  let inPackageSection = false

  for (const line of cargoToml.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (/^\[[^\]]+\]$/.test(trimmed)) {
      inPackageSection = trimmed === "[package]"
      continue
    }

    if (!inPackageSection) {
      continue
    }

    const version = trimmed.match(/^version\s*=\s*"([^"]+)"/)?.[1]
    if (version) {
      return version
    }
  }

  errors.push("Could not read src-tauri/Cargo.toml package version")
  return ""
}

function checkVersions({ packageVersion, tauriVersion, cargoVersion }) {
  const versions = [
    ["package.json", packageVersion],
    ["src-tauri/tauri.conf.json", tauriVersion],
    ["src-tauri/Cargo.toml", cargoVersion],
  ]
  const uniqueVersions = new Set(versions.map(([, version]) => version))

  if (uniqueVersions.size !== 1) {
    errors.push(`Version mismatch: ${versions.map(([name, version]) => `${name}=${version}`).join(", ")}`)
  }

  if (expectedVersion && uniqueVersions.size === 1 && packageVersion !== expectedVersion) {
    errors.push(`Expected version ${expectedVersion}, found ${packageVersion}`)
  }
}

function checkTauriConfig(config) {
  const bundle = config.bundle ?? {}
  const targets = Array.isArray(bundle.targets) ? bundle.targets : []
  const missingTargets = ["dmg", "app", "nsis"].filter((target) => !targets.includes(target))

  if (missingTargets.length > 0) {
    errors.push(`bundle.targets is missing: ${missingTargets.join(", ")}`)
  }

  if (targets.includes("msi")) {
    errors.push("bundle.targets still includes msi; P5 expects NSIS updater artifacts")
  }

  if (bundle.createUpdaterArtifacts !== true) {
    errors.push("bundle.createUpdaterArtifacts must be true")
  }

  const nsisInstallMode = bundle.windows?.nsis?.installMode
  if (nsisInstallMode !== "currentUser") {
    errors.push(`bundle.windows.nsis.installMode must be currentUser, found ${String(nsisInstallMode)}`)
  }

  const updater = config.plugins?.updater
  if (!updater?.pubkey || typeof updater.pubkey !== "string") {
    errors.push("plugins.updater.pubkey is missing")
  }

  const endpoints = Array.isArray(updater?.endpoints) ? updater.endpoints : []
  if (endpoints.length === 0) {
    errors.push("plugins.updater.endpoints is missing")
  }

  for (const endpoint of endpoints) {
    for (const token of ["{{target}}", "{{arch}}", "{{current_version}}"]) {
      if (!endpoint.includes(token)) {
        errors.push(`updater endpoint is missing ${token}: ${endpoint}`)
      }
    }
  }

  if (updater?.windows?.installMode !== "passive") {
    errors.push("plugins.updater.windows.installMode must be passive")
  }
}

function checkCapabilities(capabilities) {
  const permissions = Array.isArray(capabilities.permissions) ? capabilities.permissions : []

  for (const permission of ["updater:default", "process:default"]) {
    if (!permissions.includes(permission)) {
      errors.push(`capabilities/default.json is missing ${permission}`)
    }
  }
}

function checkEnv() {
  for (const name of ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"]) {
    if (!hasEnv(name)) {
      errors.push(`${name} is not set`)
    }
  }

  if (args.publish && !hasEnv("ADMIN_TOKEN")) {
    errors.push("ADMIN_TOKEN is not set")
  }
}

function checkTools() {
  for (const tool of ["jq", "ossutil"]) {
    if (!hasCommand(tool)) {
      errors.push(`${tool} is not available in PATH`)
    }
  }

  if (process.platform === "darwin" && !hasCommand("hdiutil")) {
    errors.push("hdiutil is not available in PATH")
  }

  if (isWsl() && !hasCommand("powershell.exe")) {
    errors.push("powershell.exe is not available in PATH")
  }

  if (!hasCommand("gh")) {
    warnings.push("gh is not available; create the release PR manually")
  }
}

function checkArtifacts(productName, version, selectedTargets) {
  const checks = {
    "mac-aarch64": [
      join(appRoot, "src-tauri", "target", "release", "bundle", "dmg", `${productName}_${version}_aarch64.dmg`),
      join(appRoot, "src-tauri", "target", "release", "bundle", "macos", `${productName}.app.tar.gz`),
      join(appRoot, "src-tauri", "target", "release", "bundle", "macos", `${productName}.app.tar.gz.sig`),
    ],
    "mac-x64": [
      join(appRoot, "src-tauri", "target", "x86_64-apple-darwin", "release", "bundle", "dmg", `${productName}_${version}_x64.dmg`),
      join(appRoot, "src-tauri", "target", "x86_64-apple-darwin", "release", "bundle", "macos", `${productName}.app.tar.gz`),
      join(appRoot, "src-tauri", "target", "x86_64-apple-darwin", "release", "bundle", "macos", `${productName}.app.tar.gz.sig`),
    ],
    "windows-x64": [
      join(appRoot, "src-tauri", "target", "release", "bundle", "nsis", `${productName}_${version}_x64-setup.exe`),
      join(appRoot, "src-tauri", "target", "release", "bundle", "nsis", `${productName}_${version}_x64-setup.exe.sig`),
    ],
  }

  for (const target of selectedTargets) {
    const paths = checks[target]
    if (!paths) {
      errors.push(`Unsupported artifact target: ${target}`)
      continue
    }

    for (const artifactPath of paths) {
      if (!existsSync(artifactPath)) {
        errors.push(`Missing artifact: ${artifactPath}`)
      }
    }
  }
}

function hasCommand(command) {
  const result = spawnSync(command, ["--version"], { stdio: "ignore" })
  return result.status === 0 || result.status === 1
}

function hasEnv(name) {
  if (process.env[name]) {
    return true
  }

  if (!isWsl() || !hasCommand("powershell.exe")) {
    return false
  }

  const command = `if ([Environment]::GetEnvironmentVariable('${name}', 'User')) { exit 0 } else { exit 1 }`
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { stdio: "ignore" })
  return result.status === 0
}

function isWsl() {
  try {
    return readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft")
  } catch {
    return false
  }
}

function printResults() {
  if (errors.length === 0) {
    console.log("Release preflight passed.")
  } else {
    console.error("Release preflight failed:")
    for (const error of errors) {
      console.error(`- ${error}`)
    }
  }

  if (warnings.length > 0) {
    console.warn("Warnings:")
    for (const warning of warnings) {
      console.warn(`- ${warning}`)
    }
  }
}

function printHelp() {
  console.log(`Usage:
  node scripts/release-preflight.mjs [options]

Options:
  --version <version>     Assert package, Tauri, and Cargo versions match this value.
  --artifacts             Check release artifact files exist.
  --target <target>       Artifact target to check: mac-aarch64, mac-x64, windows-x64.
                           Can be passed multiple times. Defaults to mac-aarch64 and windows-x64.
  --publish               Also require ADMIN_TOKEN.
  --skip-env              Skip signing/admin environment variable checks.
  --skip-tools            Skip external CLI checks.
  --help                  Show this help.
`)
}

await access(appRoot)
main()
