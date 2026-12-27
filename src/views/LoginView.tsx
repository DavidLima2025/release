import type * as React from "react";
import { useState } from "react";
import { Loader2, Lock, ShieldCheck } from "lucide-react";
import { SiShield } from "../components/Brand";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Modal } from "../components/ui/modal";
import { CapaSerra } from "../components/CapaSerra";
import { InstallApp } from "../components/InstallApp";
import { PasswordInput } from "../components/PasswordForm";

type LoginResult = { message?: string; otp?: boolean };

export function LoginView({ onLogin }: { onLogin: (login: string, password: string, otp?: string, trust?: boolean) => Promise<LoginResult> }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [askOtp, setAskOtp] = useState(false);
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(false);
  // No celular o teclado não abre sozinho: a pessoa vê a tela antes.
  const comMouse = window.matchMedia("(pointer: fine)").matches;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!login.trim() || !password) return setError("Informe usuário e senha.");
    if (askOtp && otp.replace(/\D/g, "").length !== 6) return setError("Digite os 6 números do aplicativo autenticador.");
    setBusy(true);
    setError("");
    const r = await onLogin(login.trim(), password, askOtp ? otp.replace(/\D/g, "") : undefined, askOtp ? trust : undefined);
    setBusy(false);
    if (r.otp) { setAskOtp(true); setOtp(""); if (r.message) setError(r.message); return; }
    if (r.message) { setError(r.message); setPassword(""); setOtp(""); setAskOtp(false); }
  };

  return (
    <main className="relative grid min-h-screen min-h-dvh items-end justify-items-center overflow-hidden bg-pm-black px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[46dvh] text-white">
      <CapaSerra className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0 bg-[linear-gradient(transparent_38dvh,#0b0b0cd9_54dvh,#0b0b0c_72dvh)]" />
      {/* Centro da lua: acompanha a escala do desenho (300 de 1000 na altura, 1600 de largura). */}
      <div className="pointer-events-none absolute inset-x-0 top-[max(18.75vw,30dvh)] flex -translate-y-1/2 justify-center"><SiShield className="anim-rise h-[29dvh] w-auto" /></div>
      <div className="relative w-full max-w-sm">
        <h1 className="text-center font-display text-2xl font-black tracking-tight">Seção de Inteligência</h1>
        <form onSubmit={submit} className="mt-5 space-y-3.5">
          <Campo label="Usuário"><Input name="username" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus={comMouse} className={campo} /></Campo>
          <Campo label="Senha"><PasswordInput name="password" value={password} onChange={setPassword} autoComplete="current-password" className={campo} /></Campo>
          {askOtp && (
            <Campo label="Código de verificação" hint="Abra o aplicativo autenticador e digite os 6 números que aparecem para o SI.">
              <Input name="one-time-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={otp} onChange={(e) => setOtp(e.target.value)} autoFocus className={`${campo} text-center !text-2xl font-black tracking-[0.4em]`} />
            </Campo>
          )}
          {askOtp && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} className="h-5 w-5 accent-pm-gold" />
              <span>Confiar neste aparelho <span className="text-white/75">(não pedir o código por 30 dias)</span></span>
            </label>
          )}
          {error && <p role="alert" className="rounded-lg bg-status-late px-3 py-2.5 text-sm font-semibold">{error}</p>}
          <Button type="submit" variant="gold" size="lg" className="!h-14 w-full !rounded-xl !text-base" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : askOtp ? <ShieldCheck /> : <Lock />}{askOtp ? "Confirmar código" : "Entrar"}</Button>
        </form>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 text-sm font-semibold text-pm-gold-light">
          <InstallApp className="inline-flex min-h-11 items-center gap-2 underline decoration-pm-gold underline-offset-4" />
          <button type="button" onClick={() => setInfo(true)} className="min-h-11 underline decoration-pm-gold underline-offset-4">Privacidade e uso</button>
        </div>
      </div>
      <Modal open={info} onClose={() => setInfo(false)} size="md" title="Privacidade e uso">
        <div className="space-y-3 text-sm leading-relaxed text-pm-ink">
          <p><b>Uso restrito.</b> O acesso é individual. Não empreste seu usuário nem sua senha.</p>
          <p><b>Registro.</b> Entradas, consultas e alterações ficam registradas em auditoria.</p>
          <p><b>Dados.</b> As informações servem só à produção de conhecimento de inteligência. Não copie nem compartilhe fora do serviço.</p>
          <p><b>Aparelho.</b> Use só em aparelho com bloqueio de tela e saia do sistema ao terminar.</p>
          <p><b>Esqueceu a senha?</b> Procure o administrador do sistema.</p>
        </div>
      </Modal>
    </main>
  );
}

const campo = "!h-[52px] !rounded-xl !border-pm-gold !bg-pm-black/70 !text-white";

function Campo({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="pm-campo-escuro block"><span className="mb-1.5 block text-sm font-bold">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-white/75">{hint}</span>}</label>;
}
