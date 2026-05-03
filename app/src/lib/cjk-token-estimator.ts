function isCjkLike(char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  )
}

function estimateNonCjkTokens(segment: string): number {
  const normalized = segment.trim()
  if (!normalized) {
    return 0
  }

  const words = normalized.match(/[A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)*/g) ?? []
  const punctuation = normalized.match(/[^\sA-Za-z0-9]/g) ?? []
  return words.length * 1.3 + punctuation.length * 0.35
}

export function estimateTokens(text: string): number {
  let tokens = 0
  let nonCjkBuffer = ""

  for (const char of text) {
    if (isCjkLike(char)) {
      tokens += estimateNonCjkTokens(nonCjkBuffer)
      nonCjkBuffer = ""
      tokens += 0.8
      continue
    }

    nonCjkBuffer += char
  }

  tokens += estimateNonCjkTokens(nonCjkBuffer)
  return Math.max(1, Math.ceil(tokens))
}
