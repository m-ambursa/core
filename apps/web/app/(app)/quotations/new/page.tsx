'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Page } from '@/components/Page';
import { QuoteEditor } from '@/components/QuoteEditor';

function NewQuote() {
  const params = useSearchParams();
  return (
    <Page title="New quotation" crumbs={[{ label: 'Quotations', href: '/quotations' }, { label: 'New' }]}>
      <QuoteEditor clientId={params.get('clientId') ?? undefined} />
    </Page>
  );
}

export default function NewQuotePage() {
  return (
    <Suspense fallback={null}>
      <NewQuote />
    </Suspense>
  );
}
