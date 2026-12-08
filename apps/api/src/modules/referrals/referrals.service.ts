import {
  compareUsdt,
  computeOrderNetProfit,
  computeReferralCommission,
  formatUsdt4,
  getReferralTier,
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
  orderCostAmount?: string;
  referralCommissionEnabled: boolean;
}

export interface CreditCommissionResult {
  commissionAmount: string;
  ratePct: number;
  tierName: string | null;
  referrerId: string | null;
}

export interface ClawbackOrderInput {
  orderId: string;
  buyerUserId: string;
  refundAmount: string;
  refundCostAmount?: string;
  ratePct?: number;
  refundSeq: string;
  alreadyPaid: boolean;
}

@Injectable()
export class ReferralsService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly walletService: WalletService,
  ) {}

  private computePositiveProfit(sellAmount: string, costAmount: string, label: string): string {
    try {
      if (compareUsdt(sellAmount, '0.0000') < 0 || compareUsdt(costAmount, '0.0000') < 0) {
        throw new Error('Negative amount');
      }
      return computeOrderNetProfit(sellAmount, costAmount);
    } catch {
      throw new BadRequestException(`Invalid ${label} USDT amount`);
    }
  }

  private computePositiveCommission(
    profitAmount: string,
    ratePct: number,
    label: string,
  ): string | null {
    let computed: string;
    try {
      computed = computeReferralCommission(profitAmount, ratePct);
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
   * Marks the buyer as a qualified (successful) referral on their first eligible completed order
   * and returns the referrer's updated qualified referral count inside the active transaction.
   */
  private async markBuyerQualifiedAndCount(
    buyerUserId: string,
    referrerId: string,
    session: ClientSession,
  ): Promise<number> {
    const qualifiedNow = await this.userModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(buyerUserId), referralQualifiedAt: null },
        { $set: { referralQualifiedAt: new Date() } },
        { session, new: true },
      )
      .exec();

    if (qualifiedNow) {
      const updatedReferrer = await this.userModel
        .findByIdAndUpdate(
          referrerId,
          { $inc: { 'referralStats.qualifiedReferred': 1 } },
          { session, new: true },
        )
        .select('referralStats')
        .exec();
      return updatedReferrer?.referralStats?.qualifiedReferred ?? 1;
    }

    const existingReferrer = await this.userModel
      .findById(referrerId)
      .session(session)
      .select('referralStats')
      .exec();
    return existingReferrer?.referralStats?.qualifiedReferred ?? 0;
  }

  /**
   * Credits tiered referral commission (1%/2%/3%/5%/8% of order net profit, rounded down to 4 decimals)
   * inside an order completion session when commission is enabled, the buyer has a referrer,
   * and the rounded amount is > 0.0000.
   */
  async creditCommissionForCompletedOrder(
    input: CreditCommissionInput,
    session: ClientSession,
  ): Promise<CreditCommissionResult> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }

    if (!input.referralCommissionEnabled) {
      return { commissionAmount: '0.0000', ratePct: 0, tierName: null, referrerId: null };
    }

    const netProfit = this.computePositiveProfit(
      input.orderTotalAmount,
      input.orderCostAmount ?? '0.0000',
      'orderTotalAmount',
    );

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { commissionAmount: '0.0000', ratePct: 0, tierName: null, referrerId: null };
    }

    const qualifiedReferred = await this.markBuyerQualifiedAndCount(
      input.buyerUserId,
      referrerId,
      session,
    );
    const tier = getReferralTier(qualifiedReferred);

    const commissionAmount = this.computePositiveCommission(
      netProfit,
      tier.ratePct,
      'orderProfit',
    );
    if (!commissionAmount) {
      return {
        commissionAmount: '0.0000',
        ratePct: tier.ratePct,
        tierName: tier.name,
        referrerId,
      };
    }

    const res = await this.walletService.credit(
      {
        userId: referrerId,
        type: WalletTxType.REFERRAL_COMMISSION,
        amount: commissionAmount,
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: orderId,
        idempotencyKey: `ref_comm:${orderId}`,
        note: `${tier.ratePct}% referral commission (${tier.name}, profit ${netProfit} USDT) for order ${orderId}`,
        incrementReferralEarned: true,
      },
      session,
    );

    return {
      commissionAmount: formatUsdt4(res.tx.amount.replace(/^-/, '')),
      ratePct: tier.ratePct,
      tierName: tier.name,
      referrerId,
    };
  }

  /**
   * Claws back referral commission proportionally on refunded order net profit at the exact rate
   * originally paid on the order, allowing the referrer's walletBalance to go negative if spent.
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

    const refundedProfit = this.computePositiveProfit(
      input.refundAmount,
      input.refundCostAmount ?? '0.0000',
      'refundAmount',
    );
    const ratePct = input.ratePct && input.ratePct > 0 ? input.ratePct : 1;

    const clawbackAmount = this.computePositiveCommission(refundedProfit, ratePct, 'refundProfit');
    if (!clawbackAmount) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const idempotencyKey = `ref_clawback:${orderId}:${seq}`;
    const note = `${ratePct}% referral clawback for refunded order ${orderId} (#${seq})`;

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
