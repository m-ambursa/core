'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Page } from '@/components/Page';
import { HardwareQuoteEditor } from '@/components/HardwareQuoteEditor';

function Editor() {
  const router = useRouter();
  const params = useSearchParams();
  return (
    <HardwareQuoteEditor
      clientId={params.get('clientId') ?? undefined}
      enquiryId={params.get('enquiryId') ?? undefined}
      onSaved={(q) => router.push(`/hardware/quotes/${q.id}`)}
      onCancel={() => router.push('/hardware/quotes')}
    />
  );
}

export default function NewQuotePage() {
  return (
    <Page title="New quotation" crumbs={[{ label: 'Hardware quotations', href: '/hardware/quotes' }, { label: 'New' }]}>
      <Suspense>
        <Editor />
      </Suspense>
    </Page>
  );
}
