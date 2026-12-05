import { DepositMethod } from '@dsdukan/shared';
import type { Context, SessionFlavor } from 'grammy';

export type CustomerFlowStep =
  | 'IDLE'
  | 'COLLECTING_INPUT'
  | 'CONFIRMING_ORDER'
  | 'TOPUP_BINANCE_ORDER_ID'
  | 'TOPUP_BINANCE_SENDER_ID'
  | 'TOPUP_BYBIT_SENDER_UID'
  | 'TOPUP_BYBIT_TX_ID'
  | 'TOPUP_BEP20_TX_HASH';

export interface PendingOrderDraft {
  packageId: string;
  productId: string;
  quantity: number;
  inputStepIndex: number;
  customerInputs: Record<string, string>;
  pendingOrderIdempotencyKey?: string;
}

export interface PendingDepositDraft {
  depositId: string;
  method: DepositMethod;
  orderId?: string;
  senderAccountId?: string;
}

export interface CustomerSessionData {
  step: CustomerFlowStep;
  pendingOrder: PendingOrderDraft | null;
  pendingDeposit: PendingDepositDraft | null;
}

/** Creates a fresh idle Redis FSM session state for the customer bot. */
export function createInitialCustomerSession(): CustomerSessionData {
  return {
    step: 'IDLE',
    pendingOrder: null,
    pendingDeposit: null,
  };
}

export type CustomerBotContext = Context & SessionFlavor<CustomerSessionData>;
