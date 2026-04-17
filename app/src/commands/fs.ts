import { invoke } from "@tauri-apps/api/core"
import type { Case, CaseMetadata, FileNode } from "@/types/case"
import { basename, normalizePath } from "@/lib/path-utils"

export async function readFile(path: string): Promise<string> {
  return invoke<string>("read_file", { path })
}

export async function writeFile(path: string, contents: string): Promise<void> {
  return invoke<void>("write_file", { path, contents })
}

export async function listDirectory(path: string): Promise<FileNode[]> {
  return invoke<FileNode[]>("list_directory", { path })
}

export async function copyFile(
  source: string,
  destination: string
): Promise<void> {
  return invoke("copy_file", { source, destination })
}

export async function copyDirectory(
  source: string,
  destination: string
): Promise<string[]> {
  return invoke<string[]>("copy_directory", { source, destination })
}

export async function preprocessFile(path: string): Promise<string> {
  return invoke<string>("preprocess_file", { path })
}

export async function deleteFile(path: string): Promise<void> {
  return invoke("delete_file", { path })
}

export async function createDirectory(path: string): Promise<void> {
  return invoke<void>("create_directory", { path })
}

export async function createCase(
  parentDir: string,
  name: string,
  caseNumber?: string,
  caseType?: string,
): Promise<Case> {
  const casePath = normalizePath(`${parentDir}/${name}`).replace(/\/+$/, "")

  await createDirectory(casePath)
  await createDirectory(`${casePath}/materials`)
  await createDirectory(`${casePath}/drafts`)
  await createDirectory(`${casePath}/notes`)
  await createDirectory(`${casePath}/exports`)
  await createDirectory(`${casePath}/.zhenguo`)

  const now = new Date().toISOString()
  const metadata: CaseMetadata = {
    name,
    case_number: caseNumber || undefined,
    case_type: caseType || undefined,
    created_at: now,
    updated_at: now,
    version: 1,
  }

  await writeFile(
    `${casePath}/.zhenguo/case.json`,
    JSON.stringify(metadata, null, 2),
  )

  return {
    name,
    path: casePath,
    caseNumber: caseNumber || undefined,
    caseType: caseType || undefined,
    createdAt: now,
  }
}

export async function openCase(path: string): Promise<Case> {
  const normalizedPath = normalizePath(path).replace(/\/+$/, "")
  await listDirectory(normalizedPath)

  try {
    const raw = await readFile(`${normalizedPath}/.zhenguo/case.json`)
    const metadata = JSON.parse(raw) as CaseMetadata
    return {
      name: metadata.name,
      path: normalizedPath,
      caseNumber: metadata.case_number,
      caseType: metadata.case_type,
      createdAt: metadata.created_at,
    }
  } catch {
    return {
      name: basename(normalizedPath),
      path: normalizedPath,
      createdAt: new Date().toISOString(),
    }
  }
}
