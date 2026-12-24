/** Análises do mapa criminal: área desenhada, comparação de períodos, dia × hora e repetição próxima. */
import { centroid, distance, type LatLng } from "./geo";

export type Fact = LatLng & { id: string; crime: string; date: string; time: string; hour: number | null; weekday: number | null; place: string; reference: string };

export function insidePolygon(p: LatLng, poly: LatLng[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]; const b = poly[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}

// ---------- Datas (AAAA-MM-DD, sem fuso) ----------
export const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// ---------- Comparar períodos ----------
export type Period = { from: string; to: string };
export type Compare = { a: Period; b: Period };
export type CompareCell = { center: LatLng; a: number; b: number; place: string };
/** A = período atual, B = anterior. Conta por quadrado de `meters` e por natureza. */
export function comparePeriods(facts: Fact[], c: Compare, meters = 700) {
  const inP = (f: Fact, p: Period) => Boolean(f.date) && f.date >= p.from && f.date <= p.to;
  const cells = new Map<string, { pts: Fact[]; a: number; b: number }>();
  const crimes = new Map<string, { a: number; b: number }>();
  let a = 0; let b = 0;
  for (const f of facts) {
    const inA = inP(f, c.a); const inB = inP(f, c.b);
    if (!inA && !inB) continue;
    const key = `${Math.floor((f.lat * 111320) / meters)}:${Math.floor((f.lng * 111320 * Math.cos((f.lat * Math.PI) / 180)) / meters)}`;
    const cell = cells.get(key) || { pts: [], a: 0, b: 0 };
    const crime = crimes.get(f.crime) || { a: 0, b: 0 };
    cell.pts.push(f);
    if (inA) { a += 1; cell.a += 1; crime.a += 1; }
    if (inB) { b += 1; cell.b += 1; crime.b += 1; }
    cells.set(key, cell); crimes.set(f.crime, crime);
  }
  const list: CompareCell[] = [...cells.values()].map((x) => ({ center: centroid(x.pts)!, a: x.a, b: x.b, place: x.pts.find((p) => p.place)?.place || "" }))
    .filter((x) => x.a !== x.b).sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b));
  return { a, b, cells: list, crimes: [...crimes].map(([crime, v]) => ({ crime, ...v })).sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b) || y.a - x.a) };
}
/** "+3 (+25%)". Com menos de 5 fatos na base, o percentual engana: mostra só a diferença. */
export function variation(a: number, b: number) {
  const d = a - b;
  const s = d > 0 ? `+${d}` : String(d);
  return b >= 5 ? `${s} (${d > 0 ? "+" : ""}${Math.round((d / b) * 100)}%)` : s;
}

// ---------- Dia × hora ----------
/** grid[dia][hora]; só entram fatos com data e hora. */
export function dayHourGrid(facts: Fact[]) {
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let total = 0;
  for (const f of facts) if (f.weekday !== null && f.hour !== null && f.hour >= 0 && f.hour < 24) { grid[f.weekday][f.hour] += 1; total += 1; }
  return { grid, total, max: Math.max(0, ...grid.flat()) };
}

// ---------- Repetição próxima ----------
export type Series<T> = { items: T[]; center: LatLng; radius: number; crime: string };
/** Junta fatos da mesma natureza a até `meters` e `days` um do outro. Pares se encadeiam numa série. */
export function nearRepeats<T extends Fact>(facts: T[], meters: number, days: number): Series<T>[] {
  const byCrime = new Map<string, T[]>();
  for (const f of facts) if (f.date) { const l = byCrime.get(f.crime); if (l) l.push(f); else byCrime.set(f.crime, [f]); }
  const out: Series<T>[] = [];
  for (const [crime, list] of byCrime) {
    list.sort((x, y) => x.date.localeCompare(y.date) || x.time.localeCompare(y.time));
    const day = list.map((f) => Date.parse(`${f.date}T12:00:00Z`) / 86400000);
    const parent = list.map((_, i) => i);
    const root = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const dLat = meters / 110000;
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length && day[j] - day[i] <= days; j += 1) {
      if (Math.abs(list[i].lat - list[j].lat) <= dLat && distance(list[i], list[j]) <= meters) parent[root(j)] = root(i);
    }
    const groups = new Map<number, T[]>();
    list.forEach((f, i) => { const r = root(i); const g = groups.get(r); if (g) g.push(f); else groups.set(r, [f]); });
    for (const items of groups.values()) if (items.length > 1) { const center = centroid(items)!; out.push({ items, center, radius: Math.max(60, ...items.map((p) => distance(center, p))), crime }); }
  }
  return out.sort((a, b) => b.items.length - a.items.length || b.items[b.items.length - 1].date.localeCompare(a.items[a.items.length - 1].date));
}
