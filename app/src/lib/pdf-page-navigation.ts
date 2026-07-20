export function resolvePdfPageInput(
  input: string,
  currentPage: number,
  numPages: number,
): number {
  if (numPages < 1) {
    return 1
  }

  const normalized = input.trim()
  if (!/^\d+$/.test(normalized)) {
    return Math.min(Math.max(1, currentPage), numPages)
  }

  const requestedPage = Number(normalized)
  if (!Number.isSafeInteger(requestedPage)) {
    return numPages
  }

  return Math.min(Math.max(1, requestedPage), numPages)
}
