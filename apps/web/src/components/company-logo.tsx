'use client';
import { useEffect, useState } from 'react';
import { apiRaw } from '@/lib/api';

// Company icon on top of the menu (owner, 15 Dec 2026): the company's
// own logo sits before the company name; a company that has not added
// one gets an empty placeholder place of the same size — never a fake
// logo and never the GoldVault icon.
//
// API contract (API lane, same plan):
//   GET /company/profile -> company.logo_attachment_id (uuid|null),
//                           company.logo_url ('/company/logo'|null)
//   GET    /company/logo  bearer -> image blob (404 when none added)
//   POST   /company/logo  multipart "file", PNG/JPEG/WebP, max 2 MB,
//                         Owner / company_admin.manage only
//   DELETE /company/logo  optional reason
// The image is fetched with the bearer token via apiRaw and shown via
// an object URL; logo_attachment_id cache-busts the fetch so a changed
// icon never serves the old one.

export interface CompanyLogoFields {
  logo_attachment_id?: string | null;
  logo_url?: string | null;
}

export function useCompanyLogoUrl(company: CompanyLogoFields | null | undefined): string | null {
  const attachmentId = company?.logo_attachment_id ?? null;
  const logoUrl = company?.logo_url ?? null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!attachmentId && !logoUrl) return;
    if (!attachmentId && logoUrl && /^https?:\/\//i.test(logoUrl)) {
      setUrl(logoUrl);
      return;
    }
    let live = true;
    let obj: string | null = null;
    const base = (logoUrl ?? '/company/logo').replace(/^\/api(?=\/)/, '');
    const path = attachmentId
      ? `${base}${base.includes('?') ? '&' : '?'}v=${encodeURIComponent(attachmentId)}`
      : base;
    (async () => {
      try {
        const res = await apiRaw(path);
        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) return;
        obj = URL.createObjectURL(blob);
        if (live) setUrl(obj);
        else URL.revokeObjectURL(obj);
      } catch {
        // No readable logo -> the empty placeholder place shows.
      }
    })();
    return () => {
      live = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [attachmentId, logoUrl]);
  return url;
}

/** Company icon, or the empty placeholder place when none is added. */
export function CompanyLogoMark({
  company, companyName, className = '',
}: {
  company: CompanyLogoFields | null | undefined;
  companyName?: string;
  className?: string;
}) {
  const url = useCompanyLogoUrl(company);
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className={`gv-company-logo ${className}`.trim()}
        src={url}
        alt={companyName ? `${companyName} logo` : 'Company logo'}
      />
    );
  }
  return (
    <span
      className={`gv-company-logo gv-company-logo-empty ${className}`.trim()}
      role="img"
      aria-label={companyName ? `${companyName} — no company icon added` : 'No company icon added'}
      title="No company icon added"
    />
  );
}
