import { DepositMethod, TicketTopic } from '@dsdukan/shared';
import type { Context, SessionFlavor } from 'grammy';

export type CustomerFlowStep =
  | 'IDLE'
  | 'COLLECTING_INPUT'
  | 'CONFIRMING_ORDER'
  | 'TOPUP_BINANCE_ORDER_ID'
  | 'TOPUP_BINANCE_SENDER_ID'
  | 'TOPUP_BYBIT_SENDER_UID'
  | 'TOPUP_BYBIT_TX_ID'
  | 'TOPUP_BEP20_SENDER_ADDRESS'
  | 'TOPUP_BEP20_TX_HASH'
  | 'REPLYING_ORDER'
  | 'SUPPORT_MESSAGE'
  | 'SUPPORT_REPLY'
  | 'SEARCHING_CATALOG'
  | 'CHECKING_NICKNAME';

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

export interface PendingOrderReply {
  orderId: string;
  orderCode: string;
}

export interface PendingSupportDraft {
  step: 'TOPIC' | 'LINK_KIND' | 'LINK_ORDER' | 'LINK_DEPOSIT' | 'MESSAGE' | 'REPLY';
  ticketId?: string;
  topic?: TicketTopic;
  relatedOrderId?: string | null;
  relatedDepositId?: string | null;
}

export interface CustomerSessionData {
  step: CustomerFlowStep;
  activeMessageId?: number | null;
  channelVerifiedAt?: number | null;
  pendingReferralApplied?: boolean;
  pendingOrder: PendingOrderDraft | null;
  pendingDeposit: PendingDepositDraft | null;
  pendingOrderReply?: PendingOrderReply | null;
  pendingSupport?: PendingSupportDraft | null;
  pendingNicknameCheckProductId?: string | null;
}

/** Creates a fresh idle Redis FSM session state for the customer bot. */
export function createInitialCustomerSession(): CustomerSessionData {
  return {
    step: 'IDLE',
    activeMessageId: null,
    channelVerifiedAt: null,
    pendingReferralApplied: false,
    pendingOrder: null,
    pendingDeposit: null,
    pendingOrderReply: null,
    pendingSupport: null,
    pendingNicknameCheckProductId: null,
  };
}

export type CustomerBotContext = Context & SessionFlavor<CustomerSessionData>;
