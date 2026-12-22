import { MiddlewareFn } from 'grammy';
import { ManualFulfillmentService } from '../../../fulfillment/manual-fulfillment.service';
import { FulfillmentGroupsService } from '../fulfillment-groups.service';
import { OrderBotContext } from '../order-bot.types';
import { handleOrderCardCallback } from './callback-actions.handler';
import { handleGroupBindingUpdate } from './group-binding.handler';
import { handleStaffMessageUpdate } from './staff-input.handler';

export { handleGroupBindingUpdate, handleOrderCardCallback, handleStaffMessageUpdate };

/** Composes modular Order Bot middleware handlers for group binding, staff inputs, and order card actions. */
export function createOrderBotUpdateHandler(
  manual: ManualFulfillmentService,
  fulfillmentGroups?: FulfillmentGroupsService,
): MiddlewareFn<OrderBotContext> {
  return async (ctx, next) => {
    if (await handleGroupBindingUpdate(ctx, fulfillmentGroups)) {
      return;
    }
    if (await handleStaffMessageUpdate(ctx, manual)) {
      return;
    }
    if (await handleOrderCardCallback(ctx, manual)) {
      return;
    }
    return next();
  };
}
