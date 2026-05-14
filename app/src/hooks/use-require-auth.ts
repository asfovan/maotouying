import { useCallback } from "react"
import { useAuthStore } from "@/stores/auth-store"

export function useRequireAuth() {
  const ensureAuthenticated = useAuthStore((state) => state.ensureAuthenticated)

  return useCallback(
    (reason?: string): Promise<boolean> => ensureAuthenticated(reason),
    [ensureAuthenticated],
  )
}
