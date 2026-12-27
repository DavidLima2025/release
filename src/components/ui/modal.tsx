import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  size?: "md" | "lg" | "xl";
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
};

const STACK: symbol[] = [];
const widths = { md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" };

export function Modal({ open, onClose, title, eyebrow, size = "lg", actions, footer, children }: ModalProps) {
  const id = React.useRef(Symbol("modal"));
  // onClose muda a cada render; guardar em ref evita reabrir o efeito (o que embaralhava a pilha e travava a rolagem da página).
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  React.useEffect(() => {
    if (!open) return undefined;
    const me = id.current;
    STACK.push(me);
    document.body.style.overflow = "hidden";
    // Esc fecha só a janela de cima (quando uma abre por cima da outra).
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && STACK[STACK.length - 1] === me && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const at = STACK.indexOf(me);
      if (at >= 0) STACK.splice(at, 1);
      // A página volta a rolar quando não sobra nenhuma janela aberta.
      if (!STACK.length) document.body.style.overflow = "";
    };
  }, [open]);

  if (!open) return null;
  // Direto no body: dentro da tela, a barra do topo e a do rodapé ficariam por cima da janela no celular.
  return createPortal(
    <div className="anim-fade fixed inset-0 z-[80] flex items-end justify-center bg-pm-black/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && closeRef.current()}>
      <div data-janela role="dialog" aria-modal="true" className={`anim-pop flex max-h-[94dvh] w-full ${widths[size]} flex-col overflow-hidden rounded-t-md bg-pm-cream shadow-2xl sm:rounded-sm`}>
        <div className="relative flex items-start justify-between gap-3 bg-pm-black px-5 py-4 text-white">
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-pm-gold" />
          <div className="min-w-0">
            {eyebrow && <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-pm-gold-light">{eyebrow}</p>}
            <h3 className="font-display text-xl font-bold leading-tight tracking-tight">{title}</h3>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            <button type="button" onClick={onClose} aria-label="Fechar" className="grid h-9 w-9 place-items-center rounded-sm text-white/80 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-pm-line bg-white/60 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 max-sm:[&>button]:min-h-[52px] max-sm:[&>button]:flex-1">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
