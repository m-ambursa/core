'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Page } from '@/components/Page';
import { QuoteEditor } from '@/components/QuoteEditor';

// NewQuote: a blank quotation, for a client if one is in the address.
function NewQuote() {
  const params = useSearchParams();
  return (
    <Page title="New quotation" crumbs={[{ label: 'Quotations', href: '/quotations' }, { label: 'New' }]}>
      <QuoteEditor clientId={params.get('clientId') ?? undefined} />
    </Page>
  );
}

// The New quotation page.
export default function NewQuotePage() {
  return (
    <Suspense fallback={null}>
      <NewQuote />
    </Suspense>
  );
}
