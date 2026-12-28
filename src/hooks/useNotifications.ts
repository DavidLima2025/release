import { useCallback, useEffect, useRef, useState } from "react";
import { SUPABASE_ANON_KEY, SUPABASE_URL, getSessionToken, supabase } from "../supabase";
import type { Notify } from "./useAppData";

export type NoticeKind = "atribuida" | "concluida" | "amanha" | "hoje" | "atrasada" | "audiencia" | "externo" | "justica" | "pje";
export type Notice = { id: string; kind: NoticeKind; title: string; body: string; demandId: string; createdAt: string; read: boolean; key: string };
export type NoticePrefs = { email: string; emailOn: boolean; mailReady: boolean; mailError: string };

const norm = (r: any): Notice => ({ id: r.id, kind: r.kind, title: r.title, body: r.body || "", demandId: r.demand_id || "", createdAt: r.created_at, read: Boolean(r.read_at), key: r.dedup_key || "" });

/** Avisos da pessoa logada: busca a cada minuto e quando a tela volta a ficar visível. */
export function useNotifications(userId: string | undefined, notify: Notify) {
  const [list, setList] = useState<Notice[]>([]);
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    if (!userId || document.hidden) return;
    const { data, error } = await supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(50);
    if (error) { console.error(error); return; }
    const next = (data || []).map(norm);
    // Avisa na tela só o que chegou com o site aberto (na primeira busca, fica no sino).
    if (seen.current) {
      const fresh = next.filter((n) => !n.read && !seen.current!.has(n.id));
      if (fresh.length === 1) notify(`${fresh[0].title}: ${fresh[0].body}`, "info");
      else if (fresh.length) notify(`${fresh.length} avisos novos no sino.`, "info");
    }
    seen.current = new Set(next.map((n) => n.id));
    setList(next);
  }, [userId, notify]);

  useEffect(() => {
    seen.current = null; setList([]);
    if (!userId) return undefined;
    load();
    const t = window.setInterval(load, 60000);
    document.addEventListener("visibilitychange", load);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [userId, load]);

  async function markRead(ids: string[] | null) {
    setList((l) => l.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)));
    const { error } = await supabase.rpc("notifications_read", { p_ids: ids });
    if (error) { console.error(error); load(); }
  }
  async function loadPrefs(): Promise<NoticePrefs | null> {
    const { data, error } = await supabase.rpc("my_notification_prefs");
    if (error || !data) { if (error) console.error(error); return null; }
    return { email: data.email || "", emailOn: data.email_on !== false, mailReady: Boolean(data.mail_ready), mailError: data.mail_error || "" };
  }
  async function setEmailOn(on: boolean) {
    const { error } = await supabase.rpc("set_notification_email", { p_on: on });
    if (error) { console.error(error); notify("Não foi possível salvar a preferência.", "error"); return false; }
    return true;
  }
  async function testEmail() {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/notificar`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, "x-session-token": getSessionToken() }, body: JSON.stringify({ action: "teste" }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { notify(out.error || "Não foi possível enviar o teste.", "error"); return false; }
      notify(`E-mail de teste enviado para ${out.to}.`);
      return true;
    } catch (error) { console.error(error); notify("Não foi possível enviar o teste.", "error"); return false; }
  }
  return { list, unread: list.filter((n) => !n.read).length, markRead, loadPrefs, setEmailOn, testEmail };
}
export type NotificationsApi = ReturnType<typeof useNotifications>;
