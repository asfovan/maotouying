import { create } from "zustand"

export type ToastVariant = "success" | "error" | "info" | "warning"

export interface ToastItem {
  id: number
  message: string
  variant: ToastVariant
}

interface ToastState {
  toasts: ToastItem[]
  pushToast: (message: string, variant?: ToastVariant) => number
  dismissToast: (id: number) => void
}

let toastCounter = 0

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  pushToast: (message, variant = "info") => {
    toastCounter += 1
    const id = toastCounter

    set((state) => ({
      toasts: [...state.toasts, { id, message, variant }],
    }))

    window.setTimeout(() => {
      useToastStore.getState().dismissToast(id)
    }, 3000)

    return id
  },
  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    })),
}))

export function showToast(message: string, variant: ToastVariant = "info") {
  return useToastStore.getState().pushToast(message, variant)
}
