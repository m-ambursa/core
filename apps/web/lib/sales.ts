import type { Tone } from '@/components/ui';

// A colour and a word.
type Label = [Tone, string];
// pick: the label for a status.
const pick = (map: Record<string, Label>, v: string): Label => map[v] ?? ['neutral', v];

// enquiryLabel: status of an enquiry.
export const enquiryLabel = (v: string) =>
  pick(
    {
      NEW: ['warn', 'New'],
      CONTACTED: ['info', 'Contacted'],
      QUOTED: ['ok', 'Quoted'],
      CLOSED: ['neutral', 'Closed'],
    },
    v,
  );

// stageLabel: stage of an order.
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

// payLabel: how far an order is paid.
export const payLabel = (v: string) =>
  pick(
    {
      UNPAID: ['neutral', 'Unpaid'],
      DEPOSIT: ['info', 'Deposit held'],
      PART_PAID: ['info', 'Part-paid'],
      PAID: ['ok', 'Paid'],
    },
    v,
  );

// refundLabel: status of a refund.
export const refundLabel = (v: string) =>
  pick(
    {
      PENDING_APPROVAL: ['warn', 'Awaiting approval'],
      APPROVED: ['info', 'Approved, not sent'],
      PAID: ['ok', 'Sent'],
      REJECTED: ['bad', 'Rejected'],
    },
    v,
  );

/** A wa.me link that opens a ready message. The person still presses send. */
export function whatsapp(phone: string | null | undefined, text: string) {
  // Digits only.
  let digits = (phone ?? '').replace(/\D/g, '');
  // Local numbers get Nigeria's code.
  if (digits.startsWith('0')) digits = `234${digits.slice(1)}`;
  // The link with the message.
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
