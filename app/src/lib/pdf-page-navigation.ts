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

export interface PdfCarouselWindow {
  pages: number[]
  selectedIndex: number
}

export function buildPdfCarouselWindow(
  currentPage: number,
  numPages: number,
): PdfCarouselWindow {
  if (numPages < 1) {
    return { pages: [], selectedIndex: 0 }
  }

  const normalizedPage = Math.min(Math.max(1, currentPage), numPages)
  const pages = [normalizedPage - 1, normalizedPage, normalizedPage + 1]
    .filter((page) => page >= 1 && page <= numPages)

  return {
    pages,
    selectedIndex: pages.indexOf(normalizedPage),
  }
}
