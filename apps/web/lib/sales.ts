import type { Tone } from '@/components/ui';

type Label = [Tone, string];
const pick = (map: Record<string, Label>, v: string): Label => map[v] ?? ['neutral', v];

export const enquiryLabel = (v: string) =>
  pick({ NEW: ['warn', 'New'], CONTACTED: ['info', 'Contacted'], QUOTED: ['ok', 'Quoted'], CLOSED: ['neutral', 'Closed'] }, v);

export const stageLabel = (v: string) =>
  pick(
    {
      CONFIRMED: ['info', 'Confirmed'],
      PROCUREMENT: ['warn', 'Buying and delivering'],
      COMPLETED: ['ok', 'Completed'],
      CANCELLED: ['neutral', 'Cancelled'],
    },
    v,
  );

export const payLabel = (v: string) =>
  pick({ UNPAID: ['neutral', 'Unpaid'], DEPOSIT: ['info', 'Deposit held'], PART_PAID: ['info', 'Part-paid'], PAID: ['ok', 'Paid'] }, v);

export const refundLabel = (v: string) =>
  pick(
    { PENDING_APPROVAL: ['warn', 'Awaiting approval'], APPROVED: ['info', 'Approved, not sent'], PAID: ['ok', 'Sent'], REJECTED: ['bad', 'Rejected'] },
    v,
  );

/** A wa.me link that opens a ready message. The person still presses send. */
export function whatsapp(phone: string | null | undefined, text: string) {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `234${digits.slice(1)}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
