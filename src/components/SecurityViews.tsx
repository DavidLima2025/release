import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, LogOut, MonitorSmartphone, ShieldCheck, Smartphone } from "lucide-react";
import { PmmgShield } from "./Brand";
import { Button } from "./ui/button";
import { Field, Input } from "./ui/input";
import { Modal } from "./ui/modal";
import { qrSvg } from "../lib/qr";

type SessionInfo = { created_at: string; last_seen_at: string | null; user_agent: string | null; ip: string | null; current: boolean };

/** Passo a passo para ativar a verificação em duas etapas (aplicativo autenticador). */
export function TwoFactorSetupForm({ begin, confirm }: {
  begin: () => Promise<{ secret: string; uri: string } | string>;
  confirm: (code: string) => Promise<string | null>;
}) {
  const [info, setInfo] = useState<{ secret: string; uri: string } | null>(null);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    begin().then((r) => { if (typeof r === "string") setError(r); else setInfo(r); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const qr = useMemo(() => (info ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(info.uri, 220))}` : ""), [info]);
  const grouped = info?.secret.replace(/(.{4})/g, "$1 ").trim() || "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.replace(/\D/g, "").length !== 6) return setError("Digite os 6 números que aparecem no aplicativo.");
    setBusy(true); setError("");
    const err = await confirm(code.replace(/\D/g, ""));
    setBusy(false);
    if (err) setError(err);
  };

  if (!info) return error ? <p className="text-sm font-semibold text-status-late">{error}</p> : <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Preparando…</p>;
  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>No celular, instale um aplicativo autenticador: <b>Google Authenticator</b> ou <b>Microsoft Authenticator</b>.</li>
        <li>No aplicativo, toque em <b>+</b> e escolha <b>ler QR code</b>. Aponte para o código abaixo.</li>
        <li>Digite aqui os 6 números que o aplicativo mostrar.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-4">
        <img src={qr} alt="QR code para o aplicativo autenticador" width={180} height={180} className="rounded-sm border border-pm-line bg-white" />
        <div className="min-w-0 flex-1 text-xs text-pm-muted">
          <p>Sem câmera? No aplicativo, escolha <b>inserir chave</b> e digite:</p>
          <p className="mt-1 select-all break-all font-mono text-sm font-bold text-pm-ink">{grouped}</p>
          <a href={info.uri} className="mt-2 inline-flex items-center gap-1 font-bold uppercase text-pm-gold-dark"><Smartphone className="h-3.5 w-3.5" />Abrir no aplicativo (neste aparelho)</a>
        </div>
      </div>
      <Field label="Código de 6 números">
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="h-12 text-center text-2xl font-black tracking-[0.4em]" />
      </Field>
      {error && <p className="rounded-sm border-l-4 border-status-late bg-red-50 px-3 py-2 text-sm font-semibold text-status-late">{error}</p>}
      <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Check />}Ativar</Button>
      <p className="text-xs text-pm-muted">Guarde bem o celular com o aplicativo. Se trocar ou perder o aparelho, o administrador redefine e você cadastra de novo.</p>
    </form>
  );
}

/** Tela cheia: administrador e gestor precisam ativar a verificação em duas etapas para usar o sistema. */
export function ForceTwoFactor({ name, begin, confirm, onLogout }: {
  name: string; begin: () => Promise<{ secret: string; uri: string } | string>; confirm: (code: string) => Promise<string | null>; onLogout: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-pm-black p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-sm bg-pm-cream shadow-2xl">
        <div className="relative flex items-center gap-4 bg-pm-black px-6 py-5 text-white">
          <span className="absolute inset-x-0 bottom-0 h-[3px] bg-pm-gold" />
          <PmmgShield className="h-14 w-auto" />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-pm-gold-light">Proteção da conta</p>
            <h1 className="font-display text-2xl font-black uppercase">Verificação em duas etapas</h1>
          </div>
        </div>
        <div className="p-6">
          <p className="mb-4 text-sm">Olá, <b>{name}</b>. Seu perfil tem acesso a funções de gestão, por isso o sistema exige, além da senha, um código do celular a cada entrada.</p>
          <TwoFactorSetupForm begin={begin} confirm={confirm} />
          <button type="button" onClick={onLogout} className="mt-4 w-full text-center text-xs font-bold uppercase tracking-wider text-pm-muted hover:text-pm-ink">Sair</button>
        </div>
      </div>
    </main>
  );
}

function deviceName(ua: string | null) {
  const s = ua || "";
  const os = /iPad/.test(s) ? "iPad" : /iPhone/.test(s) ? "iPhone" : /Android/.test(s) ? (/Mobile/.test(s) ? "Celular Android" : "Tablet Android") : /Windows/.test(s) ? "Windows" : /Mac OS X/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "Aparelho";
  const br = /Edg\//.test(s) ? "Edge" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "";
  return br ? `${os} · ${br}` : os;
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

/** Minha segurança: sessões abertas e verificação em duas etapas. */
export function SecurityModal({ open, onClose, security, mySessions, endOtherSessions, begin, confirm }: {
  open: boolean; onClose: () => void; security: { totpEnabled: boolean };
  mySessions: () => Promise<SessionInfo[]>; endOtherSessions: () => Promise<void>;
  begin: () => Promise<{ secret: string; uri: string } | string>; confirm: (code: string) => Promise<string | null>;
}) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [setup, setSetup] = useState(false);
  const load = () => mySessions().then(setSessions);
  useEffect(() => { if (open) { setSessions(null); setSetup(false); load(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const others = (sessions || []).filter((s) => !s.current).length;
  return (
    <Modal open={open} onClose={onClose} size="md" eyebrow="Minha conta" title={<span className="inline-flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-pm-gold-light" />Segurança</span>}>
      <section>
        <p className="pm-eyebrow mb-2">Verificação em duas etapas</p>
        {security.totpEnabled && !setup ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-status-done"><Check className="h-4 w-4" />Ativada. O código do celular é pedido a cada entrada.</p>
        ) : setup ? (
          <TwoFactorSetupForm begin={begin} confirm={async (c) => { const e = await confirm(c); if (!e) setSetup(false); return e; }} />
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm"><span>Desativada.</span><Button size="sm" variant="primary" onClick={() => setSetup(true)}><ShieldCheck />Ativar agora</Button></div>
        )}
      </section>
      <section className="mt-6">
        <p className="pm-eyebrow mb-2">Sessões abertas</p>
        {!sessions ? <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p> : (
          <ul className="space-y-2">
            {sessions.map((s, i) => (
              <li key={i} className="flex items-center gap-3 rounded-sm border border-pm-line bg-white px-3 py-2 text-sm">
                <MonitorSmartphone className="h-5 w-5 shrink-0 text-pm-muted" />
                <span className="min-w-0 flex-1"><b>{deviceName(s.user_agent)}</b>{s.current && <span className="ml-2 rounded-sm bg-pm-gold px-1.5 py-0.5 text-[10px] font-black uppercase">este aparelho</span>}
                  <span className="block text-xs text-pm-muted">Entrou {when(s.created_at)} · último uso {when(s.last_seen_at)}{s.ip ? ` · rede ${s.ip}` : ""}</span></span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-pm-muted">A sessão vale no máximo 12 horas e cai depois de 30 minutos sem uso.</p>
        {others > 0 && <Button className="mt-3" onClick={async () => { await endOtherSessions(); load(); }}><LogOut />Encerrar as outras {others} sessão(ões)</Button>}
      </section>
    </Modal>
  );
}
