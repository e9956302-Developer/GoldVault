'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { hasGoldCashDirection } from '@/components/gold-cash-page';
import { WaitState } from '@/components/vault-wheel';

// Old combined /gold-cash (owner, 16 Dec 2026): Receive and Payment are
// separate pages now. This route only redirects — to Receive when that
// grant is held, else Payment, else refused. Query string (visit /
// party deep links) is preserved.
export default function GoldCashRedirectPage() {
  const router = useRouter();
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let alive = true;
    api<{ rights?: string[]; revokedRights?: string[] }>('/auth/me')
      .then((me) => {
        if (!alive) return;
        const qs = window.location.search;
        if (hasGoldCashDirection(me.rights, me.revokedRights, 'receive')) router.replace(`/gold-cash/receive${qs}`);
        else if (hasGoldCashDirection(me.rights, me.revokedRights, 'payment')) router.replace(`/gold-cash/payment${qs}`);
        else setDenied(true);
      })
      .catch(() => { if (alive) setDenied(true); });
    return () => { alive = false; };
  }, [router]);
  if (denied) {
    return (
      <div className="gv-card" style={{ padding: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>Access not granted</h2>
        <p className="gv-muted">This page is not assigned to your account.</p>
      </div>
    );
  }
  return <WaitState size="md" />;
}
