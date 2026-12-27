import { tgEmoji } from '../../../notifications/custom-emojis';
import {
  BSC_MIN_CONFIRMATIONS,
  DepositMethod,
  DepositStatus,
  evmAddressSchema,
  txHashSchema,
  verifyBinanceFallbackSchema,
  verifyBybitDepositSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import { CUSTOMER_COPY } from '../../../notifications/customer-copy';
import { escapeHtml } from '../../../notifications/telegram-html.util';
import { DepositVerificationResult, DepositView } from '../../../payments/payments.types';
import { UserView } from '../../../users/users.service';
import { CustomerBotContext, PendingDepositDraft } from '../customer-bot.context';
import { CustomerBotHandlerDeps, DEPOSITS_PAGE_SIZE } from './types';
import {
  ensureUser,
  guardCanDeposit,
  guardNotBlocked,
  guardStoreOpen,
  homeOnlyKeyboard,
  menuButton,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  setSessionState,
} from './ui.helpers';

function formatDepositMethodName(method: DepositMethod): string {
  switch (method) {
    case DepositMethod.BINANCE_PAY_RO:
      return 'Binance Pay';
    case DepositMethod.BYBIT_PAY_RO:
      return 'Bybit Pay';
    case DepositMethod.BEP20_USDT:
      return 'BEP-20 (BSC USDT)';
    default:
      return method;
  }
}

function depositStatusEmoji(status: DepositStatus): string {
  switch (status) {
    case DepositStatus.PENDING:
      return tgEmoji('⏳');
    case DepositStatus.CONFIRMING:
      return tgEmoji('🔄');
    case DepositStatus.VERIFIED_CREDITED:
      return tgEmoji('✅');
    case DepositStatus.EXCEPTION:
      return tgEmoji('⚠️');
    case DepositStatus.EXPIRED:
      return tgEmoji('⌛');
    default:
      return '•';
  }
}

function pendingDepositResumeButton(
  dep: DepositView,
): { label: string; callbackData: string } | null {
  if (
    dep.method === DepositMethod.BINANCE_PAY_RO &&
    dep.status === DepositStatus.EXPIRED &&
    !dep.reconciledByStaffId
  ) {
    return {
      label: `Verify ${dep.depositCode}`,
      callbackData: `topup:binance:fallback:${dep.id}`,
    };
  }
  if (dep.status !== DepositStatus.PENDING) {
    return null;
  }
  switch (dep.method) {
    case DepositMethod.BINANCE_PAY_RO:
      return {
        label: `Verify ${dep.depositCode}`,
        callbackData: `topup:binance:fallback:${dep.id}`,
      };
    case DepositMethod.BYBIT_PAY_RO:
      return {
        label: `Submit TxID (${dep.depositCode})`,
        callbackData: `topup:bybit:submit:${dep.id}`,
      };
    case DepositMethod.BEP20_USDT:
      return {
        label: `Submit TxHash (${dep.depositCode})`,
        callbackData: `topup:bep20:submit:${dep.id}`,
      };
    default:
      return null;
  }
}

function formatDepositHistoryHtml(
  items: DepositView[],
  page: number,
  totalPages: number,
  total: number,
): string {
  const lines = [`${tgEmoji('📜')} <b>Deposit History</b> (Page ${page}/${totalPages} • Total: ${total})`, ''];
  if (items.length === 0) {
    lines.push('<i>No deposits found yet.</i>');
    return lines.join('\n');
  }

  for (const dep of items) {
    const badge = depositStatusEmoji(dep.status);
    const methodLabel = formatDepositMethodName(dep.method);
    const amountLine =
      dep.status === DepositStatus.EXCEPTION
        ? `Observed: <code>${escapeHtml(dep.observedAmount ?? '0.0000')} USDT</code>`
        : `Credited: <code>${escapeHtml(dep.creditedAmount)} USDT</code>`;

    lines.push(
      `${badge} <code>${escapeHtml(dep.depositCode)}</code> — <b>${escapeHtml(methodLabel)}</b> (${escapeHtml(dep.status)})`,
      `   ${amountLine}`,
    );
    if (dep.status === DepositStatus.CONFIRMING && dep.confirmations !== null) {
      lines.push(`   Confirmations: ${dep.confirmations}/${BSC_MIN_CONFIRMATIONS}`);
    }
    if (dep.status === DepositStatus.EXCEPTION && dep.exceptionCode) {
      lines.push(`   Exception: <code>${escapeHtml(dep.exceptionCode)}</code>`);
    }
  }
  return lines.join('\n');
}

function topupCancelKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('Cancel', 'topup:cancel');
}

function isAlreadyClaimedConflict(err: ConflictException): boolean {
  const resp = err.getResponse();
  if (
    typeof resp === 'object' &&
    resp !== null &&
    'code' in resp &&
    (resp as { code?: unknown }).code === 'ALREADY_CLAIMED'
  ) {
    return true;
  }
  return /already been claimed/i.test(err.message);
}

async function handlePaymentsError(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  err: unknown,
  options?: { retryCallback?: string; retryLabel?: string; forceNewMessage?: boolean },
): Promise<void> {
  if (err instanceof ServiceUnavailableException) {
    const settings = await deps.settingsService.getFreshSettings();
    if (settings.maintenanceMode) {
      resetSession(ctx);
      await renderScreen(
        ctx,
        CUSTOMER_COPY.maintenance(settings.maintenanceMessage),
        homeOnlyKeyboard(),
        { forceNewMessage: options?.forceNewMessage },
      );
      return;
    }
    resetSession(ctx);
    await renderScreen(
      ctx,
      `${tgEmoji('⚠️')} ${escapeHtml(err.message)}`,
      new InlineKeyboard().text('Top Up Wallet', 'topup:home').text('Home', 'nav:home'),
      { forceNewMessage: options?.forceNewMessage },
    );
    return;
  }

  if (err instanceof ForbiddenException) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason), homeOnlyKeyboard(), {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  if (err instanceof ConflictException) {
    resetSession(ctx);
    const msg = isAlreadyClaimedConflict(err)
      ? `${tgEmoji('⚠️')} <b>This transaction has already been claimed.</b>`
      : `${tgEmoji('⚠️')} ${escapeHtml(err.message)}`;
    const kb = new InlineKeyboard();
    if (options?.retryCallback && options.retryLabel) {
      kb.text(options.retryLabel, options.retryCallback).row();
    }
    kb.text('Deposit History', 'wallet:deposits:1')
      .text('Top Up Wallet', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, msg, kb, { forceNewMessage: options?.forceNewMessage });
    return;
  }

  if (err instanceof BadRequestException || err instanceof NotFoundException) {
    resetSession(ctx);
    const kb = new InlineKeyboard().text('Top Up Wallet', 'topup:home').text('Home', 'nav:home');
    await renderScreen(ctx, `${tgEmoji('⚠️')} ${escapeHtml(err.message)}`, kb, {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  throw err;
}

export async function showTopupHome(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  const settings = await guardStoreOpen(ctx, deps);
  if (!settings) {
    return;
  }

  const hasBinance = settings.binancePayId.trim().length > 0;
  const hasBybit = settings.bybitUid.trim().length > 0;
  const hasBep20 = settings.bep20ReceivingAddress.trim().length > 0;

  const lines = [
    `${tgEmoji('💳')} <b>Top Up Wallet</b>`,
    '',
    `${tgEmoji('💰')} <b>Current Balance:</b> <code>${escapeHtml(user.walletBalance)} USDT</code>`,
    `${tgEmoji('📉')} <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
    '',
  ];

  const kb = new InlineKeyboard();
  if (!hasBinance && !hasBybit && !hasBep20) {
    lines.push(`${tgEmoji('⚠️')} <i>No deposit gateways are currently configured. Please check back soon.</i>`);
  } else {
    lines.push('Select a deposit method below:');
    if (hasBinance) {
      kb.add(menuButton('Binance Pay', `topup:method:${DepositMethod.BINANCE_PAY_RO}`, '🟡')).row();
    }
    if (hasBybit) {
      kb.add(menuButton('Bybit Pay', `topup:method:${DepositMethod.BYBIT_PAY_RO}`, '🟠')).row();
    }
    if (hasBep20) {
      kb.add(menuButton('BEP-20 (BSC USDT)', `topup:method:${DepositMethod.BEP20_USDT}`, '⛓')).row();
    }
  }
  kb.text('Deposit History', 'wallet:deposits:1')
    .text('Wallet', 'wallet:home')
    .row()
    .text('Home', 'nav:home');

  await renderScreen(ctx, lines.join('\n'), kb);
}

async function handleTopupMethodSelection(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  method: DepositMethod,
): Promise<void> {
  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  const settings = await guardStoreOpen(ctx, deps);
  if (!settings) {
    return;
  }

  const binancePayId = settings.binancePayId.trim();
  const bybitUid = settings.bybitUid.trim();
  const bep20Address = settings.bep20ReceivingAddress.trim();

  if (
    (method === DepositMethod.BINANCE_PAY_RO && !binancePayId) ||
    (method === DepositMethod.BYBIT_PAY_RO && !bybitUid) ||
    (method === DepositMethod.BEP20_USDT && !bep20Address)
  ) {
    await renderScreen(
      ctx,
      `${tgEmoji('⚠️')} This deposit method is not currently configured.`,
      new InlineKeyboard().text('Top Up Wallet', 'topup:home').text('Home', 'nav:home'),
    );
    return;
  }

  let deposit: DepositView;
  try {
    deposit = await deps.paymentsService.createDepositIntent({
      userId: user.id,
      method,
    });
  } catch (err: unknown) {
    await handlePaymentsError(ctx, deps, user, err);
    return;
  }

  if (method === DepositMethod.BINANCE_PAY_RO) {
    const graceMins = Math.min(settings.binanceNoteGraceMinutes, 60);
    const graceLabel = graceMins % 60 === 0 ? `${graceMins / 60}h` : `${graceMins} min`;
    const html = [
      `${tgEmoji('🟡')} <b>Binance Pay Deposit</b>`,
      '',
      `${tgEmoji('🔖')} <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `${tgEmoji('🆔')} <b>Binance Pay ID:</b> <code>${escapeHtml(binancePayId)}</code>`,
      `${tgEmoji('📝')} <b>Required Payment Note:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `${tgEmoji('📉')} <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
      '',
      `${tgEmoji('⏱')} <b>Auto-Verification Window (${escapeHtml(graceLabel)}):</b> Include <code>${escapeHtml(deposit.depositCode)}</code> in the Binance Pay transfer note so our system credits you automatically.`,
      '',
      'Forgot to add the note or want instant lookup? Tap <b>Verify by Order ID</b> below.',
    ].join('\n');

    const kb = new InlineKeyboard()
      .text('Verify by Order ID', `topup:binance:fallback:${deposit.id}`)
      .row()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Methods', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb);
    return;
  }

  if (method === DepositMethod.BYBIT_PAY_RO) {
    const html = [
      `${tgEmoji('🟠')} <b>Bybit Pay Deposit</b>`,
      '',
      `${tgEmoji('🔖')} <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `${tgEmoji('🆔')} <b>Bybit UID:</b> <code>${escapeHtml(bybitUid)}</code>`,
      `${tgEmoji('💵')} <b>Asset:</b> <code>USDT</code> (Internal Transfer)`,
      `${tgEmoji('📉')} <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
      `${tgEmoji('⏱')} <b>Payment Window:</b> <b>1 hour</b> (unpaid deposits close automatically)`,
      '',
      "Send an internal USDT transfer to the Bybit UID above, then tap <b>I've Sent — Submit TxID</b>.",
    ].join('\n');

    const kb = new InlineKeyboard()
      .text("I've Sent — Submit TxID", `topup:bybit:submit:${deposit.id}`)
      .row()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Methods', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb);
    return;
  }

  const html = [
    `${tgEmoji('⛓')} <b>BEP-20 USDT Deposit</b>`,
    '',
    `${tgEmoji('🔖')} <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
    `${tgEmoji('🌐')} <b>Network:</b> <b>BSC (BEP-20)</b>`,
    `${tgEmoji('💵')} <b>Token:</b> <b>USDT</b>`,
    `${tgEmoji('📬')} <b>Receiving Address:</b> <code>${escapeHtml(bep20Address)}</code>`,
    `${tgEmoji('📉')} <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
    `${tgEmoji('🛡')} <b>Confirmations Required:</b> <b>${BSC_MIN_CONFIRMATIONS}</b> confirmations`,
    `${tgEmoji('⏱')} <b>Payment Window:</b> <b>1 hour</b> (unpaid deposits close automatically)`,
    '',
    `${tgEmoji('⚠️')} Send only <b>USDT</b> on <b>BSC (BEP-20)</b>. After sending, tap <b>Submit TxHash</b>.`,
  ].join('\n');

  const kb = new InlineKeyboard()
    .text('Submit TxHash', `topup:bep20:submit:${deposit.id}`)
    .row()
    .text('Deposit History', 'wallet:deposits:1')
    .text('Methods', 'topup:home')
    .row()
    .text('Home', 'nav:home');
  await renderScreen(ctx, html, kb);
}

async function renderVerificationOutcome(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  result: DepositVerificationResult,
  retryInfo: { callbackData: string; label: string },
): Promise<void> {
  resetSession(ctx);
  const dep = result.deposit;

  if (result.outcome === 'CREDITED' && dep) {
    const balanceAfter =
      result.balanceAfter ?? (await deps.usersService.findById(user.id)).walletBalance;
    const html = [
      `${tgEmoji('✅')} <b>Wallet Deposit Credited</b>`,
      '',
      `${tgEmoji('🔖')} <b>Deposit:</b> <code>${escapeHtml(dep.depositCode)}</code>`,
      `${tgEmoji('💳')} <b>Method:</b> ${escapeHtml(formatDepositMethodName(dep.method))}`,
      `${tgEmoji('💵')} <b>Credited:</b> <code>+${escapeHtml(dep.creditedAmount)} USDT</code>`,
      `${tgEmoji('💰')} <b>Current Balance:</b> <code>${escapeHtml(balanceAfter)} USDT</code>`,
    ].join('\n');
    const kb = new InlineKeyboard()
      .text('Wallet', 'wallet:home')
      .text('Deposit History', 'wallet:deposits:1')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb, { forceNewMessage: true });
    return;
  }

  if (result.outcome === 'EXCEPTION' && dep) {
    const lines = [
      `${tgEmoji('⚠️')} <b>Deposit Needs Manual Review</b>`,
      '',
      `${tgEmoji('🔖')} <b>Deposit:</b> <code>${escapeHtml(dep.depositCode)}</code>`,
      `${tgEmoji('💳')} <b>Method:</b> ${escapeHtml(formatDepositMethodName(dep.method))}`,
    ];
    if (dep.exceptionCode) {
      lines.push(`${tgEmoji('🏷')} <b>Code:</b> <code>${escapeHtml(dep.exceptionCode)}</code>`);
    }
    if (dep.observedAmount) {
      lines.push(`${tgEmoji('💵')} <b>Observed Amount:</b> <code>${escapeHtml(dep.observedAmount)} USDT</code>`);
    }
    if (result.message) {
      lines.push(`${tgEmoji('📝')} <b>Details:</b> ${escapeHtml(result.message)}`);
    }
    const kb = new InlineKeyboard()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Home', 'nav:home');
    await renderScreen(ctx, lines.join('\n'), kb, { forceNewMessage: true });
    return;
  }

  const title =
    result.outcome === 'PROCESSING'
      ? `${tgEmoji('⏳')} <b>Transfer Still Processing</b>`
      : result.outcome === 'NOT_FOUND'
        ? `${tgEmoji('🔎')} <b>Transfer Not Found Yet</b>`
        : `${tgEmoji('⚠️')} <b>Deposit Verification Update</b>`;
  const detail = result.message ? escapeHtml(result.message) : 'Please try again shortly.';
  const kb = new InlineKeyboard();
  if (result.outcome === 'NOT_FOUND' || result.outcome === 'PROCESSING') {
    kb.text(retryInfo.label, retryInfo.callbackData).row();
  }
  kb.text('Deposit History', 'wallet:deposits:1').text('Home', 'nav:home');
  await renderScreen(ctx, `${title}\n\n${detail}`, kb, { forceNewMessage: true });
}

export async function handleTopupTextInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  rawText: string,
): Promise<void> {
  const draft = ctx.session.pendingDeposit;
  if (!draft) {
    resetSession(ctx);
    return;
  }

  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }

  const step = ctx.session.step;

  if (step === 'TOPUP_BINANCE_ORDER_ID') {
    const parsedOrder = verifyBinanceFallbackSchema.shape.orderId.safeParse(rawText);
    if (!parsedOrder.success) {
      await renderScreen(
        ctx,
        `${tgEmoji('⚠️')} Please enter a valid Binance Pay <b>Order ID</b> (1–128 characters):`,
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    const updatedDraft: PendingDepositDraft = {
      ...draft,
      orderId: parsedOrder.data,
    };
    setSessionState(ctx, {
      step: 'TOPUP_BINANCE_SENDER_ID',
      pendingDeposit: updatedDraft,
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('🟡')} <b>Binance Pay Verification (2/2)</b>`,
        '',
        `${tgEmoji('🧾')} <b>Order ID:</b> <code>${escapeHtml(parsedOrder.data)}</code>`,
        '',
        'Now please enter your <b>Sender Binance ID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
      { forceNewMessage: true },
    );
    return;
  }

  if (step === 'TOPUP_BINANCE_SENDER_ID') {
    const parsed = verifyBinanceFallbackSchema.safeParse({
      depositId: draft.depositId,
      orderId: draft.orderId ?? '',
      senderBinanceId: rawText,
    });
    if (!parsed.success) {
      await renderScreen(
        ctx,
        `${tgEmoji('⚠️')} Please enter a valid <b>Sender Binance ID</b> (1–128 characters):`,
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const result = await deps.paymentsService.verifyBinanceFallback({
        userId: user.id,
        depositId: draft.depositId,
        orderId: parsed.data.orderId,
        senderBinanceId: parsed.data.senderBinanceId,
      });
      await renderVerificationOutcome(ctx, deps, user, result, {
        callbackData: `topup:binance:fallback:${draft.depositId}`,
        label: 'Try Again',
      });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:binance:fallback:${draft.depositId}`,
        retryLabel: 'Try Again',
        forceNewMessage: true,
      });
    }
    return;
  }

  if (step === 'TOPUP_BYBIT_SENDER_UID') {
    const parsedUid = verifyBybitDepositSchema.shape.senderBybitUid.safeParse(rawText);
    if (!parsedUid.success) {
      await renderScreen(
        ctx,
        `${tgEmoji('⚠️')} Please enter a valid <b>Sender Bybit UID</b> (1–128 characters):`,
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    const updatedDraft: PendingDepositDraft = {
      ...draft,
      senderAccountId: parsedUid.data,
    };
    setSessionState(ctx, {
      step: 'TOPUP_BYBIT_TX_ID',
      pendingDeposit: updatedDraft,
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('🟠')} <b>Bybit Pay Verification (2/2)</b>`,
        '',
        `${tgEmoji('🆔')} <b>Sender Bybit UID:</b> <code>${escapeHtml(parsedUid.data)}</code>`,
        '',
        'Now please enter the Bybit internal transfer <b>TxID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
      { forceNewMessage: true },
    );
    return;
  }

  if (step === 'TOPUP_BYBIT_TX_ID') {
    const parsed = verifyBybitDepositSchema.safeParse({
      depositId: draft.depositId,
      senderBybitUid: draft.senderAccountId ?? '',
      txId: rawText,
    });
    if (!parsed.success) {
      await renderScreen(
        ctx,
        `${tgEmoji('⚠️')} Please enter a valid Bybit <b>TxID</b> (1–128 characters):`,
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const result = await deps.paymentsService.verifyBybitDeposit({
        userId: user.id,
        depositId: draft.depositId,
        senderBybitUid: parsed.data.senderBybitUid,
        txId: parsed.data.txId,
      });
      await renderVerificationOutcome(ctx, deps, user, result, {
        callbackData: `topup:bybit:submit:${draft.depositId}`,
        label: 'Try Again',
      });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:bybit:submit:${draft.depositId}`,
        retryLabel: 'Try Again',
        forceNewMessage: true,
      });
    }
    return;
  }

  if (step === 'TOPUP_BEP20_SENDER_ADDRESS') {
    const parsedAddress = evmAddressSchema.safeParse(rawText);
    if (!parsedAddress.success) {
      await renderScreen(
        ctx,
        [
          `${tgEmoji('⚠️')} <b>Invalid BSC wallet address.</b>`,
          '',
          'Must be a valid <code>0x</code>-prefixed 40-hex BSC wallet address (42 characters total).',
          'Please enter your <b>Sender BSC Wallet Address</b> again:',
        ].join('\n'),
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    const updatedDraft: PendingDepositDraft = {
      ...draft,
      senderAccountId: parsedAddress.data,
    };
    setSessionState(ctx, {
      step: 'TOPUP_BEP20_TX_HASH',
      pendingDeposit: updatedDraft,
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('⛓')} <b>BEP-20 Verification (2/2)</b>`,
        '',
        `${tgEmoji('👛')} <b>Sender Wallet:</b> <code>${escapeHtml(parsedAddress.data)}</code>`,
        '',
        'Now please enter your BSC (BEP-20) <b>TxHash</b> (<code>0x...</code>):',
      ].join('\n'),
      topupCancelKeyboard(),
      { forceNewMessage: true },
    );
    return;
  }

  if (step === 'TOPUP_BEP20_TX_HASH') {
    const parsedHash = txHashSchema.safeParse(rawText);
    if (!parsedHash.success) {
      await renderScreen(
        ctx,
        [
          `${tgEmoji('⚠️')} <b>Invalid transaction hash.</b>`,
          '',
          'Must be a valid <code>0x</code>-prefixed 64-hex BSC transaction hash (66 characters total).',
          'Please enter your BEP-20 <b>TxHash</b> again:',
        ].join('\n'),
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const senderAddress = draft.senderAccountId?.trim() || undefined;
      const deposit = await deps.paymentsService.submitBep20TxHash({
        userId: user.id,
        depositId: draft.depositId,
        txHash: parsedHash.data,
        ...(senderAddress ? { senderAddress } : {}),
      });
      resetSession(ctx);

      const confs = deposit.confirmations ?? 0;
      const html =
        deposit.status === DepositStatus.VERIFIED_CREDITED
          ? [
              `${tgEmoji('✅')} <b>BEP-20 Deposit Credited</b>`,
              '',
              `${tgEmoji('🔖')} <b>Deposit:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
              `${tgEmoji('💵')} <b>Credited:</b> <code>+${escapeHtml(deposit.creditedAmount)} USDT</code>`,
              `${tgEmoji('🔗')} <b>TxHash:</b> <code>${escapeHtml(deposit.txHash ?? parsedHash.data)}</code>`,
            ].join('\n')
          : [
              `${tgEmoji('🔄')} <b>BEP-20 Transaction Submitted</b>`,
              '',
              `${tgEmoji('🔖')} <b>Deposit:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
              `${tgEmoji('📌')} <b>Status:</b> <b>${escapeHtml(deposit.status)}</b>`,
              `${tgEmoji('🔗')} <b>TxHash:</b> <code>${escapeHtml(deposit.txHash ?? parsedHash.data)}</code>`,
              `${tgEmoji('🛡')} <b>Confirmations:</b> ${confs}/${BSC_MIN_CONFIRMATIONS}`,
              '',
              `Your wallet will be credited automatically once <b>${BSC_MIN_CONFIRMATIONS}</b> confirmations are reached on BSC.`,
            ].join('\n');

      const kb = new InlineKeyboard()
        .text('Deposit History', 'wallet:deposits:1')
        .text('Wallet', 'wallet:home')
        .row()
        .text('Home', 'nav:home');
      await renderScreen(ctx, html, kb, { forceNewMessage: true });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:bep20:submit:${draft.depositId}`,
        retryLabel: 'Submit Another TxHash',
        forceNewMessage: true,
      });
    }
  }
}

export function registerTopupCallbacks(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  bot.callbackQuery(/^wallet:deposits:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }

    const requestedPage = Math.max(1, Number.parseInt(ctx.match[1]!, 10) || 1);
    const firstPass = await deps.paymentsService.listUserDeposits(
      user.id,
      requestedPage,
      DEPOSITS_PAGE_SIZE,
    );
    const totalPages = Math.max(1, Math.ceil(firstPass.total / DEPOSITS_PAGE_SIZE));
    const safePage = Math.min(requestedPage, totalPages);
    const pageData =
      safePage === requestedPage
        ? firstPass
        : await deps.paymentsService.listUserDeposits(user.id, safePage, DEPOSITS_PAGE_SIZE);

    const kb = new InlineKeyboard();
    for (const dep of pageData.items) {
      const resume = pendingDepositResumeButton(dep);
      if (resume) {
        kb.text(resume.label, resume.callbackData).row();
      }
    }
    if (totalPages > 1) {
      if (safePage > 1) {
        kb.text('Prev', `wallet:deposits:${safePage - 1}`);
      }
      if (safePage < totalPages) {
        kb.text('Next', `wallet:deposits:${safePage + 1}`);
      }
      kb.row();
    }
    kb.text('Top Up Wallet', 'topup:home')
      .text('Wallet', 'wallet:home')
      .row()
      .text('Home', 'nav:home');

    await renderScreen(
      ctx,
      formatDepositHistoryHtml(pageData.items, safePage, totalPages, pageData.total),
      kb,
    );
  });

  bot.callbackQuery(['topup:home', 'topup:coming_soon'], async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showTopupHome(ctx, deps, user);
  });

  bot.callbackQuery(/^topup:method:(BINANCE_PAY_RO|BYBIT_PAY_RO|BEP20_USDT)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await handleTopupMethodSelection(ctx, deps, user, ctx.match[1]! as DepositMethod);
  });

  bot.callbackQuery(/^topup:binance:fallback:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    setSessionState(ctx, {
      step: 'TOPUP_BINANCE_ORDER_ID',
      pendingDeposit: {
        depositId,
        method: DepositMethod.BINANCE_PAY_RO,
      },
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('🟡')} <b>Binance Pay Verification (1/2)</b>`,
        '',
        'Please enter your Binance Pay <b>Order ID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery(/^topup:bybit:submit:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    setSessionState(ctx, {
      step: 'TOPUP_BYBIT_SENDER_UID',
      pendingDeposit: {
        depositId,
        method: DepositMethod.BYBIT_PAY_RO,
      },
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('🟠')} <b>Bybit Pay Verification (1/2)</b>`,
        '',
        'Please enter your <b>Sender Bybit UID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery(/^topup:bep20:submit:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    setSessionState(ctx, {
      step: 'TOPUP_BEP20_TX_HASH',
      pendingDeposit: {
        depositId,
        method: DepositMethod.BEP20_USDT,
      },
    });
    await renderScreen(
      ctx,
      [
        `${tgEmoji('⛓')} <b>BEP-20 Transaction Hash</b>`,
        '',
        'Please enter your BSC (BEP-20) transaction hash / TxID (<code>0x...</code>):',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery('topup:cancel', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(
      ctx,
      `${tgEmoji('❌')} <b>Top-up action cancelled.</b>`,
      new InlineKeyboard()
        .text('Top Up Wallet', 'topup:home')
        .text('Wallet', 'wallet:home')
        .row()
        .text('Home', 'nav:home'),
    );
  });
}
