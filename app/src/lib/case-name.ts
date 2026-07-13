const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const WINDOWS_INVALID_CHARACTERS = /[<>:"/\\|?*]/

export function validateCaseName(input: string): string | null {
  const name = input.trim()
  if (!name) {
    return "请输入案件名称"
  }
  if ([...name].length > 120) {
    return "案件名称不能超过 120 个字符"
  }
  if (name === "." || name === "..") {
    return "案件名称不能是 . 或 .."
  }
  if (/[. ]$/.test(name)) {
    return "案件名称不能以空格或句点结尾"
  }
  if (WINDOWS_INVALID_CHARACTERS.test(name) || [...name].some((character) => /[\u0000-\u001f\u007f]/.test(character))) {
    return "案件名称包含路径分隔符或 Windows 不允许的字符"
  }
  if (WINDOWS_RESERVED_NAMES.test(name)) {
    return "案件名称不能使用 Windows 保留名"
  }
  return null
}
