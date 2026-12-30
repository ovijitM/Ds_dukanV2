import { tgEmoji } from '../../../notifications/custom-emojis';
import { randomBytes } from 'node:crypto';
import {
  compareUsdt,
  FulfillmentMode,
  InputFieldType,
  InputSchemaFieldDto,
  multiplyUsdt,
  OrderStatus,
  subUsdt,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import { PackageView } from '../../../catalog/packages.service';
import { ProductView } from '../../../catalog/products.service';
import { CUSTOMER_COPY } from '../../../notifications/customer-copy';
import { escapeHtml } from '../../../notifications/telegram-html.util';
import { UserView } from '../../../users/users.service';
import { CustomerBotContext, PendingOrderDraft } from '../customer-bot.context';
import { CustomerBotHandlerDeps } from './types';
import {
  ensureUser,
  guardCanOrder,
  guardNotBlocked,
  guardStoreOpen,
  homeOnlyKeyboard,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  setSessionState,
  shortfallKeyboard,
} from './ui.helpers';

export function buildQuantityOptions(minQuantity: number, maxAllowed: number): number[] {
  if (maxAllowed < minQuantity) {
    return [];
  }
  if (maxAllowed - minQuantity <= 9) {
    const out: number[] = [];
    for (let q = minQuantity; q <= maxAllowed; q += 1) {
      out.push(q);
    }
    return out;
  }
  const mid = Math.floor((minQuantity + maxAllowed) / 2);
  const set = new Set<number>([minQuantity, minQuantity + 1, minQuantity + 2, mid, maxAllowed]);
  return Array.from(set).sort((a, b) => a - b);
}

export function getSortedInputSchema(product: ProductView): InputSchemaFieldDto[] {
  return [...(product.inputSchema ?? [])].sort((a, b) => a.stepOrder - b.stepOrder);
}

function validateInputField(
  field: InputSchemaFieldDto,
  rawText: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = rawText.trim();
  if (value.length === 0) {
    if (field.required) {
      return { ok: false, error: `${field.label} is required.` };
    }
    return { ok: true, value: '' };
  }

  if (field.type === InputFieldType.SELECT) {
    if (!Array.isArray(field.options) || !field.options.includes(value)) {
      return { ok: false, error: `Please select a valid option for ${field.label}.` };
    }
  } else if (field.type === InputFieldType.NUMBER && !/^-?\d+(\.\d+)?$/.test(value)) {
    return { ok: false, error: `${field.label} must be a valid number.` };
  } else if (field.type === InputFieldType.EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { ok: false, error: `${field.label} must be a valid email address.` };
  }

  if (field.validationRegex) {
    try {
      const regex = new RegExp(field.validationRegex);
      if (!regex.test(value)) {
        return { ok: false, error: `Invalid format for ${field.label}.` };
      }
    } catch {
      return { ok: false, error: `Invalid validation configuration for ${field.label}.` };
    }
  }

  return { ok: true, value };
}

function buildInputPromptView(params: {
  product: ProductView;
  pkg: PackageView;
  quantity: number;
  field: InputSchemaFieldDto;
  stepIndex: number;
  totalSteps: number;
  errorNote?: string;
}): { html: string; keyboard: InlineKeyboard } {
  const { product, pkg, quantity, field, stepIndex, totalSteps, errorNote } = params;
  const qtyLabel = quantity > 1 ? ` (x${quantity})` : '';
  const lines = [
    `<b>Order Details (${stepIndex + 1}/${totalSteps})</b>`,
    `${escapeHtml(product.name)} — ${escapeHtml(pkg.name)}${qtyLabel}`,
    '',
  ];
  if (errorNote) {
    lines.push(`<i>${escapeHtml(errorNote)}</i>`, '');
  }
  lines.push(`Enter <b>${escapeHtml(field.label)}</b>:`);
  if (field.placeholder?.trim()) {
    lines.push(`<i>Example: ${escapeHtml(field.placeholder.trim())}</i>`);
  }

  const keyboard = new InlineKeyboard();
  if (field.type === InputFieldType.SELECT && Array.isArray(field.options)) {
    for (let i = 0; i < field.options.length; i += 1) {
      keyboard.text(field.options[i]!, `inp:sel:${i}`);
      if (i % 2 === 1 || i === field.options.length - 1) {
        keyboard.row();
      }
    }
  }
  if (!field.required) {
    keyboard.text('Skip', 'inp:skip').row();
  }
  keyboard.text('Cancel', 'buy:cancel');

  return { html: lines.join('\n'), keyboard };
}

function buildMaskedCustomerInputs(
  schema: InputSchemaFieldDto[],
  rawInputs: Record<string, string>,
): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const field of schema) {
    const val = rawInputs[field.key];
    if (val === undefined || val.length === 0) {
      continue;
    }
    masked[field.label] = field.isSensitive ? '••••••' : val;
  }
  return masked;
}

async function enterConfirmationStep(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  product: ProductView,
  pkg: PackageView,
  draft: PendingOrderDraft,
  forceNewMessage = false,
): Promise<void> {
  const totalAmount = multiplyUsdt(pkg.price, draft.quantity);
  if (compareUsdt(user.walletBalance, totalAmount) < 0) {
    resetSession(ctx);
    const shortfallAmount = subUsdt(totalAmount, user.walletBalance);
    await renderScreen(
      ctx,
      CUSTOMER_COPY.shortfall({
        requiredAmount: totalAmount,
        currentBalance: user.walletBalance,
        shortfallAmount,
      }),
      shortfallKeyboard(pkg.id),
      { forceNewMessage },
    );
    return;
  }

  const balanceAfter = subUsdt(user.walletBalance, totalAmount);
  const sortedSchema = getSortedInputSchema(product);
  const maskedInputs = buildMaskedCustomerInputs(sortedSchema, draft.customerInputs);
  const idempotencyKey =
    draft.pendingOrderIdempotencyKey ?? `tg_${user.id}_${randomBytes(12).toString('hex')}`;

  setSessionState(ctx, {
    step: 'CONFIRMING_ORDER',
    pendingOrder: {
      ...draft,
      pendingOrderIdempotencyKey: idempotencyKey,
    },
  });

  let confirmHtml = CUSTOMER_COPY.checkoutConfirm({
    productName: product.name,
    packageName: pkg.name,
    quantity: draft.quantity,
    unitPrice: pkg.price,
    totalAmount,
    balanceBefore: user.walletBalance,
    balanceAfter,
    customerInputs: maskedInputs,
  });

  if (
    product.fulfillmentMode === FulfillmentMode.AUTO_API &&
    product.apiProviderConfig?.supportsNicknameCheck &&
    deps.fulfillmentService
  ) {
    const checkedField = sortedSchema.find((field) =>
      /player|account|uid|id/i.test(`${field.key} ${field.label}`),
    );
    if (checkedField && draft.customerInputs[checkedField.key]) {
      try {
        const nickname = await deps.fulfillmentService.checkProductNickname(
          product,
          draft.customerInputs,
        );
        if (nickname.status === 'NOT_FOUND') {
          const stepIndex = sortedSchema.findIndex((field) => field.key === checkedField.key);
          draft.inputStepIndex = Math.max(0, stepIndex);
          delete draft.customerInputs[checkedField.key];
          setSessionState(ctx, { step: 'COLLECTING_INPUT', pendingOrder: draft });
          const prompt = buildInputPromptView({
            product,
            pkg,
            quantity: 1,
            field: checkedField,
            stepIndex: draft.inputStepIndex,
            totalSteps: sortedSchema.length,
            errorNote:
              nickname.message || 'Player Not Found. Please check the ID and try again.',
          });
          await renderScreen(ctx, prompt.html, prompt.keyboard, { forceNewMessage });
          return;
        }
        if (nickname.status === 'FOUND') {
          confirmHtml += `\n\n${tgEmoji('👤')} <b>Nickname:</b> ${escapeHtml(nickname.nickname)}`;
        } else {
          confirmHtml += `\n\n${tgEmoji('⚠️')} Nickname check unavailable right now — please double-check ID ${escapeHtml(draft.customerInputs[checkedField.key])} before confirming.`;
        }
      } catch {
        confirmHtml += `\n\n${tgEmoji('⚠️')} Nickname check unavailable right now — please double-check your player ID before confirming.`;
      }
    }
  }

  const keyboard = new InlineKeyboard()
    .text('Confirm Order', 'buy:confirm')
    .text('Cancel', 'buy:cancel');

  await renderScreen(ctx, confirmHtml, keyboard, { forceNewMessage });
}

export async function handleQuantitySelection(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  packageId: string,
  requestedQuantity: number,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const [allPackages, allProducts] = await Promise.all([
    deps.packagesService.findAll(),
    deps.productsService.findAll(),
  ]);
  const pkg = allPackages.find((p) => p.id === packageId && p.isActive);
  if (!pkg) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }
  const product = allProducts.find((p) => p.id === pkg.productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  if (product.fulfillmentMode === FulfillmentMode.MANUAL_GROUP && deps.fulfillmentGroupsService) {
    const availability = await deps.fulfillmentGroupsService.checkManualProductAvailability(
      product.id,
    );
    if (!availability.available) {
      resetSession(ctx);
      const kb = new InlineKeyboard()
        .text('Back', `prod:${product.id}`)
        .text('Home', 'nav:home');
      await renderScreen(
        ctx,
        `${tgEmoji('⚠️')} <b>Currently Offline</b>\n\n${escapeHtml(availability.reason)}`,
        kb,
      );
      return;
    }
  }

  const isAutoStock = product.fulfillmentMode === FulfillmentMode.AUTO_STOCK;
  const isSingleQtyOnly = product.fulfillmentMode === FulfillmentMode.AUTO_API;
  if (isSingleQtyOnly && (pkg.minQuantity > 1 || pkg.maxQuantity < 1)) {
    await renderScreen(
      ctx,
      `${tgEmoji('⚠️')} This one-unit fulfillment product must allow quantity 1.`,
      homeOnlyKeyboard(),
    );
    return;
  }
  const availableCount = pkg.stockCountCached;
  if (isAutoStock && availableCount < pkg.minQuantity) {
    resetSession(ctx);
    const kb = new InlineKeyboard().text('Back', `prod:${product.id}`).text('Home', 'nav:home');
    await renderScreen(ctx, `${tgEmoji('❌')} <b>Out of Stock</b>\n\nPlease check back soon.`, kb);
    return;
  }

  const maxAllowed = isAutoStock
    ? Math.min(pkg.maxQuantity, availableCount)
    : isSingleQtyOnly
      ? 1
      : pkg.maxQuantity;
  const quantity = isSingleQtyOnly
    ? 1
    : Math.max(pkg.minQuantity, Math.min(maxAllowed, requestedQuantity));

  const totalAmount = multiplyUsdt(pkg.price, quantity);
  if (compareUsdt(user.walletBalance, totalAmount) < 0) {
    resetSession(ctx);
    const shortfallAmount = subUsdt(totalAmount, user.walletBalance);
    await renderScreen(
      ctx,
      CUSTOMER_COPY.shortfall({
        requiredAmount: totalAmount,
        currentBalance: user.walletBalance,
        shortfallAmount,
      }),
      shortfallKeyboard(pkg.id),
    );
    return;
  }

  const sortedSchema = getSortedInputSchema(product);
  const draft: PendingOrderDraft = {
    packageId: pkg.id,
    productId: product.id,
    quantity,
    inputStepIndex: 0,
    customerInputs: {},
  };

  if (sortedSchema.length === 0) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft);
    return;
  }

  setSessionState(ctx, {
    step: 'COLLECTING_INPUT',
    pendingOrder: draft,
  });

  const firstField = sortedSchema[0]!;
  const prompt = buildInputPromptView({
    product,
    pkg,
    quantity,
    field: firstField,
    stepIndex: 0,
    totalSteps: sortedSchema.length,
  });
  await renderScreen(ctx, prompt.html, prompt.keyboard);
}

export async function advanceInputStep(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  rawValue: string,
  options?: { skip?: boolean; forceNewMessage?: boolean },
): Promise<void> {
  const draft = ctx.session.pendingOrder;
  if (ctx.session.step !== 'COLLECTING_INPUT' || !draft) {
    return;
  }

  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const [allPackages, allProducts] = await Promise.all([
    deps.packagesService.findAll(),
    deps.productsService.findAll(),
  ]);
  const pkg = allPackages.find((p) => p.id === draft.packageId && p.isActive);
  const product = allProducts.find((p) => p.id === draft.productId && p.isActive);
  if (!pkg || !product) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard(), {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  const sortedSchema = getSortedInputSchema(product);
  const field = sortedSchema[draft.inputStepIndex];
  if (!field) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft, options?.forceNewMessage);
    return;
  }

  if (options?.skip && !field.required) {
    draft.inputStepIndex += 1;
  } else {
    const validated = validateInputField(field, rawValue);
    if (!validated.ok) {
      const prompt = buildInputPromptView({
        product,
        pkg,
        quantity: draft.quantity,
        field,
        stepIndex: draft.inputStepIndex,
        totalSteps: sortedSchema.length,
        errorNote: validated.error,
      });
      await renderScreen(ctx, prompt.html, prompt.keyboard, {
        forceNewMessage: options?.forceNewMessage,
      });
      return;
    }
    if (validated.value.length > 0) {
      draft.customerInputs[field.key] = validated.value;
    }
    draft.inputStepIndex += 1;
  }

  if (draft.inputStepIndex >= sortedSchema.length) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft, options?.forceNewMessage);
    return;
  }

  const nextField = sortedSchema[draft.inputStepIndex]!;
  const nextPrompt = buildInputPromptView({
    product,
    pkg,
    quantity: draft.quantity,
    field: nextField,
    stepIndex: draft.inputStepIndex,
    totalSteps: sortedSchema.length,
  });
  await renderScreen(ctx, nextPrompt.html, nextPrompt.keyboard, {
    forceNewMessage: options?.forceNewMessage,
  });
}

export async function handleBuyConfirm(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  const draft = ctx.session.pendingOrder;
  if (ctx.session.step !== 'CONFIRMING_ORDER' || !draft) {
    await renderScreen(
      ctx,
      `${tgEmoji('⚠️')} <b>No active checkout found.</b>\n\nPlease select a product from the store.`,
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
    );
    return;
  }

  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const idempotencyKey =
    draft.pendingOrderIdempotencyKey ?? `tg_${user.id}_${randomBytes(12).toString('hex')}`;

  const initialCustomerMessageId =
    ctx.callbackQuery?.message?.message_id ?? ctx.session.activeMessageId ?? null;

  try {
    const result = await deps.ordersService.createOrder({
      userId: user.id,
      dto: {
        packageId: draft.packageId,
        quantity: draft.quantity,
        customerInputs: draft.customerInputs,
        idempotencyKey,
      },
      notifyCustomerReceipt: false,
      customerMessageId: initialCustomerMessageId,
    });

    if (result.duplicateReplay) {
      await renderScreen(
        ctx,
        `${tgEmoji('✅')} <b>Order ${escapeHtml(result.order.orderCode)} already completed.</b>`,
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
      );
      resetSession(ctx, { clearActiveMessage: true });
      return;
    }

    if (
      result.order.status === OrderStatus.PROCESSING_API ||
      result.order.status === OrderStatus.QUEUED_MANUAL
    ) {
      const product = (await deps.productsService.findAll()).find(
        (item) => item.id === draft.productId,
      );
      const pkg = (await deps.packagesService.findAll()).find(
        (item) => item.id === draft.packageId,
      );
      const html =
        result.order.status === OrderStatus.PROCESSING_API
          ? CUSTOMER_COPY.orderProcessing({
              orderCode: result.order.orderCode,
              productName: product?.name ?? 'Product',
              packageName: pkg?.name ?? 'Package',
            })
          : CUSTOMER_COPY.orderQueuedManual({
              orderCode: result.order.orderCode,
              productName: product?.name ?? 'Product',
              packageName: pkg?.name ?? 'Package',
            });
      const renderedMessageId = await renderScreen(
        ctx,
        html,
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
        { skipSendOnMissingEdit: true },
      );
      if (
        typeof renderedMessageId === 'number' &&
        renderedMessageId !== initialCustomerMessageId
      ) {
        await deps.ordersService.setCustomerMessageId(result.order.id, renderedMessageId);
      }
      resetSession(ctx, { clearActiveMessage: true });
      return;
    }

    const receiptHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: result.order.orderCode,
      productName: result.order.productName ?? 'Product',
      packageName: result.order.packageName ?? 'Package',
      quantity: result.order.quantity,
      totalAmount: result.order.totalAmount,
      deliveredItems: result.deliveredItems,
    });
    const receiptKb = new InlineKeyboard();
    if (result.order.invoiceEligible) {
      receiptKb.text('Send Screenshot', `ord:invoice:${result.order.id}`).row();
    }
    receiptKb.text('My Orders', 'orders:1').text('Home', 'nav:home');
    const renderedMessageId = await renderScreen(ctx, receiptHtml, receiptKb);
    if (
      typeof renderedMessageId === 'number' &&
      renderedMessageId !== initialCustomerMessageId
    ) {
      await deps.ordersService.setCustomerMessageId(result.order.id, renderedMessageId);
    }
    resetSession(ctx, { clearActiveMessage: true });
  } catch (err: unknown) {
    if (err instanceof ServiceUnavailableException) {
      await renderScreen(ctx, CUSTOMER_COPY.maintenance(err.message), homeOnlyKeyboard());
      return;
    }
    if (err instanceof ForbiddenException) {
      resetSession(ctx);
      await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason), homeOnlyKeyboard());
      return;
    }

    resetSession(ctx);

    if (err instanceof BadRequestException && /insufficient wallet balance/i.test(err.message)) {
      const freshUser = (await deps.usersService.findByTelegramId(user.telegramId)) ?? user;
      const pkgs = await deps.packagesService.findAll();
      const pkg = pkgs.find((p) => p.id === draft.packageId);
      if (pkg) {
        const requiredAmount = multiplyUsdt(pkg.price, draft.quantity);
        const shortfallAmount = subUsdt(requiredAmount, freshUser.walletBalance);
        await renderScreen(
          ctx,
          CUSTOMER_COPY.shortfall({
            requiredAmount,
            currentBalance: freshUser.walletBalance,
            shortfallAmount,
          }),
          shortfallKeyboard(pkg.id),
        );
        return;
      }
    }

    if (err instanceof ConflictException) {
      await renderScreen(
        ctx,
        `${tgEmoji('❌')} <b>Stock changed during checkout.</b>\n\nPlease check availability and try again.`,
        new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
      );
      return;
    }

    if (err instanceof BadRequestException || err instanceof NotFoundException) {
      await renderScreen(ctx, `${tgEmoji('⚠️')} ${escapeHtml(err.message)}`, homeOnlyKeyboard());
      return;
    }

    throw err;
  }
}

export function registerCheckoutCallbacks(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  bot.callbackQuery(/^qty:([a-fA-F0-9]{24}):(-?\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const packageId = ctx.match[1]!;
    const requestedQty = Number.parseInt(ctx.match[2]!, 10);
    await handleQuantitySelection(ctx, deps, user, packageId, requestedQty);
  });

  bot.callbackQuery(/^inp:sel:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const draft = ctx.session.pendingOrder;
    if (ctx.session.step !== 'COLLECTING_INPUT' || !draft) {
      await renderScreen(ctx, `${tgEmoji('⚠️')} Input session expired.`, homeOnlyKeyboard());
      return;
    }
    const allProducts = await deps.productsService.findAll();
    const product = allProducts.find((p) => p.id === draft.productId);
    const field = product ? getSortedInputSchema(product)[draft.inputStepIndex] : undefined;
    const optionIdx = Number.parseInt(ctx.match[1]!, 10);
    const chosen = field?.options?.[optionIdx];
    if (!chosen) {
      await renderScreen(ctx, `${tgEmoji('⚠️')} Option is no longer valid.`, homeOnlyKeyboard());
      return;
    }
    await advanceInputStep(ctx, deps, user, chosen);
  });

  bot.callbackQuery('inp:skip', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await advanceInputStep(ctx, deps, user, '', { skip: true });
  });

  bot.callbackQuery('buy:confirm', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await handleBuyConfirm(ctx, deps, user);
  });

  bot.callbackQuery('buy:cancel', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(
      ctx,
      `${tgEmoji('❌')} <b>Checkout cancelled.</b>`,
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
    );
  });
}
