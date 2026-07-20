let persistenceTail: Promise<void> = Promise.resolve()

export function enqueueWorkspacePersistence(task: () => Promise<void>): Promise<void> {
  const result = persistenceTail.then(task)
  persistenceTail = result.catch(() => {})
  return result
}

export async function flushWorkspacePersistence(): Promise<void> {
  await persistenceTail
}

export function resetWorkspacePersistenceQueueForTests(): void {
  persistenceTail = Promise.resolve()
}
