import { load } from "@tauri-apps/plugin-store"
import { create } from "zustand"
import {
  canPersistPermissionAlways,
  isHighRiskPermission,
  type PermissionTag,
} from "@/lib/permissions"

const STORE_NAME = "app-state.json"
const ALWAYS_ALLOWED_KEY = "aiPermissionAlwaysAllowed"
const ALWAYS_ALLOWED_GRANTED_AT_KEY = "aiPermissionAlwaysAllowedGrantedAt"

export interface PermissionAskContext {
  title: string
  description?: string
  path?: string
}

export interface PendingPermissionAsk {
  id: string
  tag: PermissionTag
  context: PermissionAskContext
  highRisk: boolean
  createdAt: number
}

interface PermissionState {
  alwaysAllowed: PermissionTag[]
  alwaysAllowedGrantedAt: Partial<Record<PermissionTag, number>>
  sessionDenied: PermissionTag[]
  pendingAsks: PendingPermissionAsk[]
  initialized: boolean
  requestPermission: (
    tag: PermissionTag,
    context: PermissionAskContext,
  ) => Promise<"allow" | "reject">
  decide: (askId: string, decision: "allow" | "reject") => void
  revokeAlways: (tag: PermissionTag) => Promise<void>
  clearSessionDenied: () => void
  loadPersisted: () => Promise<void>
}

const permissionResolvers = new Map<string, (decision: "allow" | "reject") => void>()

async function getStore() {
  return load(STORE_NAME, { defaults: {}, autoSave: true })
}

async function saveAlwaysAllowed(tags: PermissionTag[]): Promise<void> {
  const store = await getStore()
  await store.set(ALWAYS_ALLOWED_KEY, tags)
}

async function saveAlwaysAllowedGrantedAt(
  grantedAt: Partial<Record<PermissionTag, number>>,
): Promise<void> {
  const store = await getStore()
  await store.set(ALWAYS_ALLOWED_GRANTED_AT_KEY, grantedAt)
}

function normalizeTags(value: unknown): PermissionTag[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.filter((tag): tag is PermissionTag =>
    tag === "write_new_draft" || tag === "overwrite_draft",
  )
}

async function loadAlwaysAllowed(): Promise<PermissionTag[]> {
  const store = await getStore()
  return normalizeTags(await store.get(ALWAYS_ALLOWED_KEY))
}

function normalizeGrantedAt(value: unknown): Partial<Record<PermissionTag, number>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {}
  }

  const grantedAt: Partial<Record<PermissionTag, number>> = {}
  for (const tag of ["write_new_draft", "overwrite_draft"] as PermissionTag[]) {
    const timestamp = (value as Record<string, unknown>)[tag]
    if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
      grantedAt[tag] = timestamp
    }
  }
  return grantedAt
}

async function loadAlwaysAllowedGrantedAt(): Promise<Partial<Record<PermissionTag, number>>> {
  const store = await getStore()
  return normalizeGrantedAt(await store.get(ALWAYS_ALLOWED_GRANTED_AT_KEY))
}

async function ensureInitialized(): Promise<void> {
  const state = usePermissionStore.getState()
  if (state.initialized) {
    return
  }
  await state.loadPersisted()
}

export const usePermissionStore = create<PermissionState>((set, get) => ({
  alwaysAllowed: [],
  alwaysAllowedGrantedAt: {},
  sessionDenied: [],
  pendingAsks: [],
  initialized: false,

  loadPersisted: async () => {
    const alwaysAllowed = await loadAlwaysAllowed()
    const loadedGrantedAt = await loadAlwaysAllowedGrantedAt()
    const now = Date.now()
    const alwaysAllowedGrantedAt = Object.fromEntries(
      alwaysAllowed.map((tag) => [tag, loadedGrantedAt[tag] ?? now]),
    ) as Partial<Record<PermissionTag, number>>
    set({
      alwaysAllowed,
      alwaysAllowedGrantedAt,
      initialized: true,
    })
  },

  requestPermission: async (tag, context) => {
    if (tag === "read_case") {
      return "allow"
    }

    await ensureInitialized()

    const state = get()
    if (state.alwaysAllowed.includes(tag)) {
      return "allow"
    }
    if (state.sessionDenied.includes(tag)) {
      return "reject"
    }

    const askId = crypto.randomUUID()
    const decisionPromise = new Promise<"allow" | "reject">((resolve) => {
      permissionResolvers.set(askId, resolve)
    })

    set((nextState) => ({
      pendingAsks: [
        ...nextState.pendingAsks,
        {
          id: askId,
          tag,
          context,
          highRisk: isHighRiskPermission(tag),
          createdAt: Date.now(),
        },
      ],
    }))

    return decisionPromise
  },

  decide: (askId, decision) => {
    const ask = get().pendingAsks.find((item) => item.id === askId)
    if (!ask) {
      return
    }

    const resolver = permissionResolvers.get(askId)
    permissionResolvers.delete(askId)

    set((state) => {
      const pendingAsks = state.pendingAsks.filter((item) => item.id !== askId)

      if (decision === "reject") {
        return {
          pendingAsks,
          sessionDenied: state.sessionDenied.includes(ask.tag)
            ? state.sessionDenied
            : [...state.sessionDenied, ask.tag],
        }
      }

      const shouldPersist = canPersistPermissionAlways(ask.tag)
      const alwaysAllowed =
        shouldPersist && !state.alwaysAllowed.includes(ask.tag)
          ? [...state.alwaysAllowed, ask.tag]
          : state.alwaysAllowed
      const alwaysAllowedGrantedAt =
        shouldPersist
          ? { ...state.alwaysAllowedGrantedAt, [ask.tag]: Date.now() }
          : state.alwaysAllowedGrantedAt

      if (shouldPersist) {
        void saveAlwaysAllowed(alwaysAllowed)
        void saveAlwaysAllowedGrantedAt(alwaysAllowedGrantedAt)
      }

      return {
        pendingAsks,
        alwaysAllowed,
        alwaysAllowedGrantedAt,
      }
    })

    resolver?.(decision)
  },

  revokeAlways: async (tag) => {
    const alwaysAllowed = get().alwaysAllowed.filter((item) => item !== tag)
    const { [tag]: _removed, ...alwaysAllowedGrantedAt } = get().alwaysAllowedGrantedAt
    set({ alwaysAllowed, alwaysAllowedGrantedAt })
    await saveAlwaysAllowed(alwaysAllowed)
    await saveAlwaysAllowedGrantedAt(alwaysAllowedGrantedAt)
  },

  clearSessionDenied: () => set({ sessionDenied: [] }),
}))

export function createPermissionDeniedToolResult(tag: PermissionTag): string {
  return JSON.stringify(
    {
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: `user rejected permission: ${tag}`,
        retryable: false,
        hint: "ask user explicitly before retrying",
      },
    },
    null,
    2,
  )
}
