import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

// Safari does not focus a clicked button by default. Remember the real opener
// before showModal moves focus, without moving either scroll container.
export const dialogTrigger = {
  "aria-haspopup": "dialog",
  onClickCapture(event: MouseEvent<HTMLButtonElement>) {
    event.currentTarget.focus({ preventScroll: true });
  },
} as const;

type Props = {
  children: ReactNode;
  label?: string;
  labelledBy?: string;
  finance?: boolean;
  confirmation?: boolean;
  busy?: boolean;
  onClose: () => void;
};

// Keep the existing sheet and form layout. The native top layer handles
// tab containment, nested previews and making the workspace inert.
export function WorkspaceDialog({ children, label, labelledBy, finance, confirmation, busy, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    const initial = dialog.querySelector<HTMLElement>("[data-initial-focus], .dialogFields :is(input, select, textarea)");
    initial?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={ref} className={finance ? "financeModalScrim" : "dialogScrim"}
    role={confirmation ? "alertdialog" : undefined} aria-modal="true" aria-label={label} aria-labelledby={labelledBy}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => {
      if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]',
      )).filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (!first || !last) { event.preventDefault(); return; }
      if (document.activeElement === event.currentTarget || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }}
    onPointerDown={event => { outside.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (outside.current && event.target === event.currentTarget && !confirmation && !busy) onClose();
      outside.current = false;
    }}>
    {children}
  </dialog>;
}
