import type { BulkPriceTier } from '@20mart/shared';

export type KitKind = 'READY_MADE' | 'CUSTOM';
export type ReadyKitStatus = 'DRAFT' | 'ACTIVE' | 'HIDDEN';

export interface AdminKit {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  kind: KitKind;
  status: string;
  featured: boolean;
  totalPaise: number;
  itemsTotalPaise: number;
  sellingPricePaise: number | null;
  savingsPaise: number;
  pieceCount: number;
  updatedAt: Date | string;
  customer?: { name: string | null; email: string | null } | null;
  items: {
    productId: string;
    variantId?: string | null;
    quantity: number;
    name: string;
    productName?: string;
    variantName?: string | null;
    unitPricePaise: number;
    baseUnitPricePaise?: number | null;
    bulkPriceTiers?: BulkPriceTier[];
    lineTotalPaise: number;
    available: boolean;
  }[];
}
