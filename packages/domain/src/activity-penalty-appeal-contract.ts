export interface PenaltyAppeal {
  id: string;
  penaltyId: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  revision: number;
  createdAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
}
