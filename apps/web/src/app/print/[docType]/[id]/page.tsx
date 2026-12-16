'use client';

// Print preview route (owner, 14 Dec 2026; paper tabs 16 Dec 2026).
// Standalone route outside the shell. Opens the same print pop-up as
// every in-app Print action: Thermal tab selected by default, A5
// beside it, A4 retained third. Each tab renders the document at
// that paper size via GET /print/voucher/:docType/:id?paper=… — the
// server resolves the branch template (company fallback, then
// platform default) and frames it for the chosen paper.
import { useParams } from 'next/navigation';
import { apiRaw } from '@/lib/api';
import { PrintPopup, type PrintPaper } from '@/components/print-popup';

export default function PrintPreviewPage() {
  const params = useParams<{ docType: string; id: string }>();
  const docType = String(params?.docType ?? '');
  const id = String(params?.id ?? '');

  return (
    <main style={{ minHeight: '100vh', background: 'var(--gv-surface-2, #f4f4f5)' }}>
      <PrintPopup
        title="Print preview"
        papers={['thermal80', 'A5', 'A4']}
        onClose={() => window.close()}
        loadHtml={async (paper: PrintPaper) => {
          const res = await apiRaw(
            `/print/voucher/${encodeURIComponent(docType)}/${encodeURIComponent(id)}?paper=${paper}`,
          );
          return res.text();
        }}
      />
    </main>
  );
}
