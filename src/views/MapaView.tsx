import { useMemo, useState } from "react";
import CrimeMap from "./CrimeMap";
import { RedsImportModal } from "../components/RedsImportModal";
import type { AppData, Notify } from "../hooks/useAppData";
import type { InvestigationsApi } from "../hooks/useInvestigations";
import { useReds } from "../hooks/useReds";
import { reportsAsItems } from "../lib/reportItems";

/** Mapa criminal geral: levantamentos, BOs dos cards e REDS importados de planilha. */
export default function MapaView({ data, api, notify }: { data: AppData; api: InvestigationsApi; notify: Notify }) {
  const reds = useReds(data, notify);
  const [importOpen, setImportOpen] = useState(false);
  // Os importados vão por último: se o mesmo REDS já está num levantamento, vale o do levantamento.
  const items = useMemo(() => [...api.items, ...reportsAsItems(data.authorReports), ...reds.items], [api.items, data.authorReports, reds.items]);
  return (
    <>
      <CrimeMap data={data} api={api} items={items} investigations={api.investigations} height="72vh" reds={reds} onImport={() => setImportOpen(true)} />
      <RedsImportModal open={importOpen} onClose={() => setImportOpen(false)} reds={reds} data={data} />
    </>
  );
}
