import { beforeEach, describe, expect, it } from "vitest"
import { useAppStore } from "@/stores/app-store"
import type { MessageReference } from "@/stores/chat-store"
import type { Case } from "@/types/case"

const fileA: MessageReference = {
  title: "材料A.pdf",
  path: "/cases/demo/materials/材料A.pdf",
  kind: "file",
}

const fileB: MessageReference = {
  title: "材料B.pdf",
  path: "/cases/demo/materials/材料B.pdf",
  kind: "file",
}

const caseA: Case = {
  name: "案件 A",
  path: "/cases/demo",
  createdAt: "2026-07-16T00:00:00.000Z",
}

const caseB: Case = {
  name: "案件 B",
  path: "/cases/other",
  createdAt: "2026-07-16T00:00:00.000Z",
}

describe("app-store chat mention selection", () => {
  beforeEach(() => {
    useAppStore.setState({
      currentCase: null,
      pendingChatMentions: [],
      chatMentionMultiSelect: false,
    })
  })

  it("replaces the pending mention with the latest item in single-select mode", () => {
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileB])
  })

  it("appends unique pending mentions in multi-select mode", () => {
    useAppStore.getState().setChatMentionMultiSelect(true)
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)
    useAppStore.getState().addPendingChatMention(fileA)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileA, fileB])
  })

  it("keeps only the last pending mention when multi-select is turned off", () => {
    useAppStore.getState().setChatMentionMultiSelect(true)
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)

    useAppStore.getState().setChatMentionMultiSelect(false)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileB])
  })

  it("keeps references in the same case and clears them only when switching cases", () => {
    useAppStore.getState().setCurrentCase(caseA)
    useAppStore.getState().addPendingChatMention(fileA)

    useAppStore.getState().setCurrentCase({ ...caseA, name: "案件 A（更新）" })
    expect(useAppStore.getState().pendingChatMentions).toEqual([fileA])

    useAppStore.getState().setCurrentCase(caseB)
    expect(useAppStore.getState().pendingChatMentions).toEqual([])
  })
})
