'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, landingPathFor } from '@/lib/api';

interface ModuleRow {
  module_key: string;
  display_name: string;
  granted_to_company: boolean;
  usable_by_me: boolean;
}

// Home: the module registry as this company and this user actually see it —
// a module appears usable only when the company has it AND the role allows it
// (spec section 16). Modules light up here as later phases deliver them.
export default function HomePage() {
  const router = useRouter();
  const [modules, setModules] = useState<ModuleRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // SaaS Admin and Company Admin accounts open on their dashboards, not
    // on this Modules page (owner, 6 Dec 2026) — bounce them on arrival.
    api<{ roles?: string[]; rights?: string[] }>('/auth/me')
      .then((me) => {
        const target = landingPathFor(me);
        if (target !== '/home') { router.replace(target); return; }
        api<ModuleRow[]>('/modules').then(setModules).catch((err) => setError(err.message));
      })
      .catch(() => {
        api<ModuleRow[]>('/modules').then(setModules).catch((err) => setError(err.message));
      });
  }, [router]);

  if (error) return <p className="gv-error">{error}</p>;
  if (!modules) return <p className="gv-muted">Loading modules…</p>;

  const usable = modules.filter((m) => m.usable_by_me);
  const granted = modules.filter((m) => m.granted_to_company && !m.usable_by_me);
  const notGranted = modules.filter((m) => !m.granted_to_company);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Modules</h1>
      {usable.length === 0 && granted.length === 0 && (
        <p className="gv-muted">No modules are enabled for your company yet. Your SaaS administrator enables them from the admin portal.</p>
      )}
      <div className="gv-grid">
        {usable.map((m) => (
          <div key={m.module_key} className="gv-card gv-module">
            <h3>{m.display_name}</h3>
            <span className="gv-muted">Enabled for your company and your role</span>
          </div>
        ))}
        {granted.map((m) => (
          <div key={m.module_key} className="gv-card gv-module">
            <h3>{m.display_name}</h3>
            <span className="gv-muted">Enabled for your company — your role does not include it</span>
          </div>
        ))}
        {notGranted.map((m) => (
          <div key={m.module_key} className="gv-card gv-module" style={{ opacity: 0.55 }}>
            <h3>{m.display_name}</h3>
            <span className="gv-muted">Not in your company’s subscription</span>
          </div>
        ))}
      </div>
    </div>
  );
}
