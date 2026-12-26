/**
 * Short messages about what the page cannot show ("Saved report.pdf"). One at a time: a new toast replaces
 * the old one, which is what you want when actions happen quickly.
 */
import { create } from "zustand";

export interface Toast {
  readonly id: number;
  readonly message: string;
  /** A spoken one confirms an edit everyone else sees on the page, so only screen readers get it. */
  readonly tone: "neutral" | "error" | "spoken";
}

/** How long a toast stays, unless the pointer is over it. */
export const TOAST_MS = 5000;

interface ToastState {
  readonly toast: Toast | null;
  show(message: string, options?: { tone?: Toast["tone"] }): void;
  dismiss(id?: number): void;
}

let nextId = 1;

export const useToast = create<ToastState>((set, get) => ({
  toast: null,
  show: (message, options = {}) => set({ toast: { id: nextId++, message, tone: options.tone ?? "neutral" } }),
  dismiss: (id) => {
    if (id === undefined || get().toast?.id === id) set({ toast: null });
  },
}));
