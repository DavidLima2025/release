import { useState } from "react";
import { Smartphone } from "lucide-react";
import { useInstall } from "../lib/install";
import { Modal } from "./ui/modal";

/** Botão "Instalar aplicativo": some quando o site já está instalado ou o navegador não instala. */
export function InstallApp({ className = "" }: { className?: string }) {
  const { mode, install } = useInstall();
  const [help, setHelp] = useState(false);
  if (!mode) return null;
  const steps = mode === "ios"
    ? ["Abra este site no Safari.", "Toque em Compartilhar (quadrado com a seta para cima).", "Escolha “Adicionar à Tela de Início” e toque em Adicionar."]
    : ["Abra este site no Chrome.", "Toque nos três pontinhos, no canto de cima.", "Escolha “Instalar app” ou “Adicionar à tela inicial”."];
  return (
    <>
      <button type="button" onClick={() => (mode === "agora" ? install() : setHelp(true))} className={className}><Smartphone className="h-4 w-4 shrink-0" />Instalar aplicativo</button>
      <Modal open={help} onClose={() => setHelp(false)} size="md" title="Instalar no aparelho">
        <ol className="space-y-3">
          {steps.map((s, i) => <li key={s} className="flex items-start gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-sm bg-pm-black text-sm font-black text-pm-gold-light">{i + 1}</span><span className="pt-0.5">{s}</span></li>)}
        </ol>
        <p className="mt-4 text-sm text-pm-muted">Use só em aparelho com bloqueio de tela.</p>
      </Modal>
    </>
  );
}
