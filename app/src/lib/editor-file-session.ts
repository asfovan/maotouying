import {
  getFileFingerprint,
  readFile,
  type FileFingerprint,
} from "@/commands/fs"
import { createAppError } from "@/lib/app-error"

export interface TextFileSnapshot {
  content: string
  fingerprint: FileFingerprint
}

export function fileFingerprintsEqual(
  left: FileFingerprint,
  right: FileFingerprint,
): boolean {
  return (
    left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
}

export async function readStableTextFile(path: string): Promise<TextFileSnapshot> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = await getFileFingerprint(path)
    const content = await readFile(path)
    const after = await getFileFingerprint(path)
    if (fileFingerprintsEqual(before, after)) {
      return { content, fingerprint: after }
    }
  }

  throw createAppError(
    "FILE_CONFLICT",
    "文件在加载期间持续发生变化，已停止打开编辑器。",
    { hint: "请等待外部编辑或同步完成后重试。" },
  )
}
