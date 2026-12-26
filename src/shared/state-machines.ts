import type {
  ContractStatus,
  DisputeStatus,
  InvoiceStatus,
  PoStatus,
  PrStatus,
  VendorStatus,
} from './constants.ts';

export const PR_TRANSITIONS: Record<PrStatus, readonly PrStatus[]> = {
  draft: ['pending_approval', 'cancelled'],
  pending_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['rfq_sent', 'ordered', 'cancelled'],
  rejected: ['draft', 'cancelled'],
  cancelled: [],
  rfq_sent: ['ordered', 'cancelled'],
  ordered: ['completed', 'cancelled'],
  completed: [],
};

export const PO_TRANSITIONS: Record<PoStatus, readonly PoStatus[]> = {
  draft: ['issued', 'cancelled'],
  issued: ['acknowledged', 'partially_received', 'received', 'cancelled'],
  acknowledged: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received', 'invoiced', 'closed'],
  received: ['invoiced', 'closed'],
  invoiced: ['closed'],
  closed: [],
  cancelled: [],
};

export const INVOICE_TRANSITIONS: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  uploaded: ['extracting', 'needs_review', 'rejected'],
  extracting: ['needs_review', 'matched', 'flagged', 'rejected'],
  needs_review: ['matched', 'flagged', 'disputed', 'rejected'],
  matched: ['approved_to_pay', 'flagged', 'disputed', 'rejected'],
  flagged: ['needs_review', 'matched', 'approved_to_pay', 'disputed', 'rejected'],
  approved_to_pay: ['scheduled', 'paid', 'disputed'],
  scheduled: ['paid', 'disputed'],
  paid: [],
  disputed: ['needs_review', 'matched', 'approved_to_pay', 'rejected'],
  rejected: [],
};

export const DISPUTE_TRANSITIONS: Record<DisputeStatus, readonly DisputeStatus[]> = {
  open: ['vendor_notified', 'in_review', 'escalated', 'closed'],
  vendor_notified: ['in_review', 'awaiting_credit', 'escalated', 'closed'],
  in_review: ['awaiting_credit', 'credit_issued', 'escalated', 'closed'],
  awaiting_credit: ['credit_issued', 'escalated', 'closed'],
  credit_issued: ['closed'],
  escalated: ['vendor_notified', 'in_review', 'awaiting_credit', 'credit_issued', 'closed'],
  closed: [],
};

export const CONTRACT_TRANSITIONS: Record<ContractStatus, readonly ContractStatus[]> = {
  draft: ['active', 'terminated'],
  active: ['expiring', 'renewed', 'expired', 'terminated'],
  expiring: ['renewed', 'expired', 'terminated'],
  renewed: ['active', 'expiring', 'terminated'],
  expired: ['renewed', 'terminated'],
  terminated: [],
};

export const VENDOR_TRANSITIONS: Record<VendorStatus, readonly VendorStatus[]> = {
  pending: ['active', 'suspended', 'archived'],
  active: ['suspended', 'archived'],
  suspended: ['active', 'archived'],
  archived: [],
};

export function canTransition<S extends string>(
  map: Record<S, readonly S[]>,
  from: S,
  to: S,
): boolean {
  return (map[from] ?? []).includes(to);
}

export function assertTransition<S extends string>(
  entityName: string,
  map: Record<S, readonly S[]>,
  from: S,
  to: S,
): void {
  if (!canTransition(map, from, to)) {
    throw new Error(`Invalid ${entityName} status transition from "${from}" to "${to}"`);
  }
}

export function canSelfApprove(requesterId: string, approverId: string): boolean {
  return requesterId !== approverId;
}
