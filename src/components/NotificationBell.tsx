import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Bell, CheckCircle2, Clock, Gavel, Inbox, ListChecks, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "./ui/button";
import type { Notice, NoticeKind, NoticePrefs, NotificationsApi } from "../hooks/useNotifications";

const ICON: Record<NoticeKind, [any, string]> = {
  atribuida: [ListChecks, "text-status-todo"], concluida: [CheckCircle2, "text-status-done"], amanha: [Clock, "text-status-risk"], hoje: [Clock, "text-status-late"],
  atrasada: [AlertTriangle, "text-status-late"], audiencia: [Gavel, "text-pm-gold-dark"], externo: [Inbox, "text-status-todo"], justica: [Gavel, "text-status-late"], pje: [RefreshCw, "text-pm-gold-dark"],
};
function ago(iso: string) {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.floor(min / 60)} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** Sino com os avisos da pessoa e a opção de receber por e-mail. */
export function NotificationBell({ api, onOpen, isAdmin, dark = false }: { api: NotificationsApi; onOpen: (n: Notice) => void; isAdmin: boolean; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<NoticePrefs | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    api.loadPrefs().then(setPrefs);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (n: Notice) => { if (!n.read) api.markRead([n.id]); setOpen(false); onOpen(n); };
  const toggle = async (on: boolean) => { setPrefs((p) => (p ? { ...p, emailOn: on } : p)); if (!(await api.setEmailOn(on))) setPrefs((p) => (p ? { ...p, emailOn: !on } : p)); };
  const test = async () => { setTesting(true); await api.testEmail(); setPrefs(await api.loadPrefs()); setTesting(false); };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={api.unread ? `Avisos: ${api.unread} não lidos` : "Avisos"} title="Avisos"
        className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-sm ${dark ? "text-white hover:bg-white/10" : "border border-pm-line bg-white text-pm-ink hover:border-pm-gold"}`}>
        <Bell className="h-5 w-5" />
        {api.unread > 0 && <span className="absolute -right-1 -top-1 min-w-5 rounded-sm bg-status-late px-1 text-center text-[11px] font-bold leading-5 text-white">{api.unread > 49 ? "49+" : api.unread}</span>}
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[75]">
          <div className="anim-fade absolute inset-0 bg-pm-black/40" onClick={() => setOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Avisos" className="anim-pop absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-md bg-pm-cream shadow-2xl sm:inset-x-auto sm:bottom-auto sm:right-6 sm:top-6 sm:w-[400px] sm:rounded-sm">
            <div className="flex items-center gap-2 bg-pm-black px-4 py-3 text-white"><p className="flex-1 font-bold">Avisos</p>
              {api.unread > 0 && <button type="button" className="pm-tap px-1 text-sm font-bold text-pm-gold-light hover:underline" onClick={() => api.markRead(null)}>Marcar todos como lidos</button>}
              <button type="button" aria-label="Fechar avisos" className="grid h-10 w-10 place-items-center" onClick={() => setOpen(false)}><X className="h-5 w-5" /></button></div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {!api.list.length && <p className="px-4 py-8 text-center text-sm text-pm-muted">Nenhum aviso ainda. Prazos, audiências, demandas novas, cadastros externos e decisões judiciais aparecem aqui.</p>}
              {api.list.map((n) => {
                const [Icon, tone] = ICON[n.kind] || [Bell, ""];
                return (
                  <button key={n.id} type="button" onClick={() => pick(n)} className={`flex w-full items-start gap-3 border-b border-pm-line px-4 py-3 text-left hover:bg-pm-gold/10 ${n.read ? "" : "bg-white"}`}>
                    <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${tone}`} />
                    <span className="min-w-0 flex-1"><span className={`block text-sm ${n.read ? "" : "font-bold"}`}>{n.title}</span><span className="block break-words text-sm text-pm-muted">{n.body}</span></span>
                    <span className="shrink-0 text-xs text-pm-muted">{ago(n.createdAt)}</span>
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-status-late" aria-label="não lido" />}
                  </button>
                );
              })}
            </div>
            <div className="border-t border-pm-line bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-sm">
              {!prefs ? <Loader2 className="h-4 w-4 animate-spin text-pm-muted" /> : <>
                <label className="flex items-center gap-2 font-bold"><input type="checkbox" className="h-4 w-4 accent-[#7A6C45]" checked={prefs.emailOn && Boolean(prefs.email)} disabled={!prefs.email} onChange={(e) => toggle(e.target.checked)} />Receber também por e-mail</label>
                <p className="mt-1 break-words text-pm-muted">{!prefs.email ? "Seu e-mail não está cadastrado. Peça ao administrador para incluir em Usuários."
                  : prefs.mailError ? prefs.mailError : !prefs.mailReady ? `O envio por e-mail ainda não foi ativado${isAdmin ? "." : " pelo administrador."}` : `Vai para ${prefs.email}, só com a quantidade de avisos, sem títulos nem nomes.`}</p>
                {isAdmin && prefs.email && <Button size="sm" className="mt-2" onClick={test} disabled={testing}>{testing && <Loader2 className="animate-spin" />}Enviar e-mail de teste</Button>}
              </>}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
