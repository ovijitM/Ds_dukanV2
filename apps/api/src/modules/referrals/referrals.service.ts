import {
  compareUsdt,
  computeReferralCommission1Pct,
  formatUsdt4,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletService } from '../wallet/wallet.service';

export interface CreditCommissionInput {
  orderId: string;
  buyerUserId: string;
  orderTotalAmount: string;
  referralCommissionEnabled: boolean;
}

export interface ClawbackOrderInput {
  orderId: string;
  buyerUserId: string;
  refundAmount: string;
  refundSeq: string;
  alreadyPaid: boolean;
}

@Injectable()
export class ReferralsService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly walletService: WalletService,
  ) {}

  private computePositive1Pct(amount: string, label: string): string | null {
    let computed: string;
    try {
      computed = computeReferralCommission1Pct(amount);
    } catch {
      throw new BadRequestException(`Invalid ${label} USDT amount`);
    }
    return compareUsdt(computed, '0.0000') > 0 ? computed : null;
  }

  private async resolveReferrerId(
    buyerUserId: string,
    session: ClientSession,
  ): Promise<string | null> {
    if (!Types.ObjectId.isValid(buyerUserId)) {
      throw new BadRequestException('Invalid buyerUserId');
    }
    const buyer = await this.userModel.findById(buyerUserId).session(session).exec();
    if (!buyer) {
      throw new NotFoundException('Buyer user not found');
    }
    if (!buyer.referredBy || buyer.referredBy.toString() === buyer._id.toString()) {
      return null;
    }
    return buyer.referredBy.toString();
  }

  /**
   * Credits 1% referral commission (rounded down to 4 decimals) inside an order completion session
   * when commission is enabled, the buyer has a referrer, and the rounded amount is > 0.0000.
   */
  async creditCommissionForCompletedOrder(
    input: CreditCommissionInput,
    session: ClientSession,
  ): Promise<{ commissionAmount: string; referrerId: string | null }> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }

    if (!input.referralCommissionEnabled) {
      return { commissionAmount: '0.0000', referrerId: null };
    }

    const commissionAmount = this.computePositive1Pct(
      input.orderTotalAmount,
      'orderTotalAmount',
    );
    if (!commissionAmount) {
      return { commissionAmount: '0.0000', referrerId: null };
    }

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { commissionAmount: '0.0000', referrerId: null };
    }

    const res = await this.walletService.credit(
      {
        userId: referrerId,
        type: WalletTxType.REFERRAL_COMMISSION,
        amount: commissionAmount,
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: orderId,
        idempotencyKey: `ref_comm:${orderId}`,
        note: `1% referral commission for order ${orderId}`,
        incrementReferralEarned: true,
      },
      session,
    );

    return {
      commissionAmount: formatUsdt4(res.tx.amount.replace(/^-/, '')),
      referrerId,
    };
  }

  /**
   * Claws back 1% of a refunded amount from the buyer's referrer inside a refund session,
   * allowing the referrer's walletBalance to go negative if already spent.
   */
  async clawbackForRefundedOrder(
    input: ClawbackOrderInput,
    session: ClientSession,
  ): Promise<{ clawbackAmount: string; referrerId: string | null }> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }
    const seq = input.refundSeq.trim();
    if (!seq) {
      throw new BadRequestException('refundSeq is required');
    }

    if (!input.alreadyPaid) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const clawbackAmount = this.computePositive1Pct(input.refundAmount, 'refundAmount');
    if (!clawbackAmount) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const idempotencyKey = `ref_clawback:${orderId}:${seq}`;
    const note = `1% referral clawback for refunded order ${orderId} (#${seq})`;

    const res = await this.walletService.debitAllowNegative(
      {
        userId: referrerId,
        type: WalletTxType.REFERRAL_CLAWBACK,
        amount: clawbackAmount,
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: orderId,
        idempotencyKey,
        note,
      },
      session,
    );

    return {
      clawbackAmount: formatUsdt4(res.tx.amount.replace(/^-/, '')),
      referrerId,
    };
  }
}
