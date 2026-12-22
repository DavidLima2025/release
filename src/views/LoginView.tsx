import type * as React from "react";
import { useState } from "react";
import { Loader2, Lock, ShieldCheck } from "lucide-react";
import { PmmgShield } from "../components/Brand";
import { Button } from "../components/ui/button";
import { Field, Input } from "../components/ui/input";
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
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Lado esquerdo: capa no estilo do slide de título do modelo */}
      <section className="relative hidden flex-col overflow-hidden lg:flex">
        <div className="relative flex flex-[1.2] items-end justify-center bg-pm-black pb-0">
          <div className="absolute inset-x-0 bottom-0 h-10 bg-[repeating-linear-gradient(110deg,#0b0b0c_0_28px,#1c1b1b_28px_40px,#3a3a3a_40px_42px)]" />
          <PmmgShield className="anim-rise relative z-10 -mb-24 h-80 w-auto" />
        </div>
        <div className="flex flex-1 flex-col items-center justify-end bg-pm-gold px-10 pb-14 text-center">
          <h1 className="anim-rise font-display text-5xl font-black uppercase tracking-tight text-pm-black">SI</h1>
          <p className="anim-rise mt-3 text-sm font-bold uppercase tracking-[0.3em] text-pm-black/80">Observar · Analisar · Antecipar</p>
        </div>
      </section>

      <section className="pm-stripe flex items-center justify-center bg-pm-cream p-6 max-lg:items-start lg:shadow-none">
        <div className="anim-stagger w-full max-w-sm">
          <div className="mb-8 -mx-6 -mt-6 flex flex-col items-center border-b-4 border-pm-gold bg-pm-black px-6 pb-6 pt-9 text-center lg:hidden">
            <PmmgShield className="h-24 w-auto" />
            <p className="mt-3 font-display text-3xl font-black uppercase text-white">SI</p>
            <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.24em] text-pm-gold-light">Observar · Analisar · Antecipar</p>
          </div>
          <p className="pm-eyebrow">Polícia Militar de Minas Gerais</p>
          <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-pm-black">Acesso restrito</h2>
          <p className="mt-1 text-sm text-pm-muted">Controle de demandas da Seção de Inteligência</p>
          <p className="mt-4 text-xs text-pm-muted">Acesso individual e registrado em auditoria. Esqueceu a senha? Procure o administrador do sistema.</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Usuário"><Input name="username" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoFocus className="h-12" /></Field>
            <Field label="Senha" hint="Use o olho para conferir a senha que o navegador preencheu."><PasswordInput name="password" value={password} onChange={setPassword} autoComplete="current-password" className="h-12" /></Field>
            {askOtp && (
              <Field label="Código de verificação" hint="Abra o aplicativo autenticador no celular e digite os 6 números que aparecem para o SI.">
                <Input name="one-time-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={otp} onChange={(e) => setOtp(e.target.value)} autoFocus className="h-12 text-center text-2xl font-black tracking-[0.4em]" />
              </Field>
            )}
            {askOtp && (
              <label className="flex cursor-pointer items-center gap-2 text-sm text-pm-ink">
                <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} className="h-4 w-4 accent-pm-gold" />
                Confiar neste aparelho <span className="text-pm-muted">(não pedir o código por 30 dias)</span>
              </label>
            )}
            {error && <p className="rounded-sm border-l-4 border-status-late bg-red-50 px-3 py-2 text-sm font-semibold text-status-late">{error}</p>}
            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : askOtp ? <ShieldCheck /> : <Lock />}{askOtp ? "Confirmar código" : "Entrar"}</Button>
          </form>
          <InstallApp className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-sm border border-pm-line bg-white text-sm font-bold text-pm-ink" />
          <div className="mt-10 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em]"><span className="shrink-0 whitespace-nowrap">PMMG</span><div className="pm-rule" /></div>
        </div>
      </section>
    </main>
  );
}
