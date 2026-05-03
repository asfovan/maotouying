import { beforeEach, describe, expect, it } from "vitest"
import { useAppStore } from "@/stores/app-store"
import type { MessageReference } from "@/stores/chat-store"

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

describe("app-store chat mention selection", () => {
  beforeEach(() => {
    useAppStore.setState({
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
})
