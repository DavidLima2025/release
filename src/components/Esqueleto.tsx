/** Forma da tela enquanto os dados chegam: a pessoa vê a estrutura na hora, em vez de um círculo girando. */
export function Esqueleto({ label = "Carregando dados" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={`h-20 rounded-sm bg-pm-sand ${i > 1 ? "max-md:hidden" : ""}`} />)}</div>
      {[92, 70, 84, 60].map((w) => (
        <div key={w} className="rounded-sm border border-pm-line bg-white/70 p-4"><div className="h-3 w-24 rounded-sm bg-pm-sand" /><div className="mt-3 h-4 rounded-sm bg-pm-sand" style={{ width: `${w}%` }} /></div>
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}
