import type { Context, SessionFlavor } from 'grammy';

export type CustomerFlowStep = 'IDLE' | 'COLLECTING_INPUT' | 'CONFIRMING_ORDER';

export interface PendingOrderDraft {
  packageId: string;
  productId: string;
  quantity: number;
  inputStepIndex: number;
  customerInputs: Record<string, string>;
  pendingOrderIdempotencyKey?: string;
}

export interface CustomerSessionData {
  step: CustomerFlowStep;
  pendingOrder: PendingOrderDraft | null;
}

/** Creates a fresh idle Redis FSM session state for the customer bot. */
export function createInitialCustomerSession(): CustomerSessionData {
  return {
    step: 'IDLE',
    pendingOrder: null,
  };
}

export type CustomerBotContext = Context & SessionFlavor<CustomerSessionData>;
