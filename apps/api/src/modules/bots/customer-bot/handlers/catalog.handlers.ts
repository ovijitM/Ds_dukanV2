import { tgEmoji } from '../../../notifications/custom-emojis';
import { FulfillmentMode } from '@dsdukan/shared';
import { Bot, InlineKeyboard } from 'grammy';
import { CategoryView } from '../../../catalog/categories.service';
import { ProductView } from '../../../catalog/products.service';
import { CUSTOMER_COPY, formatDisplayUsdt } from '../../../notifications/customer-copy';
import { escapeHtml } from '../../../notifications/telegram-html.util';
import { UserView } from '../../../users/users.service';
import { CustomerBotContext } from '../customer-bot.context';
import { buildQuantityOptions } from './checkout.handlers';
import { getLoadedAccountRulesHtml } from './loaded-account-rules';
import { CATALOG_PAGE_SIZE, CustomerBotHandlerDeps } from './types';
import {
  buildCatalogButton,
  ensureUser,
  formatCatalogListLine,
  guardCanOrder,
  guardNotBlocked,
  guardStoreOpen,
  homeOnlyKeyboard,
  renderCustomEmojiOnly,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  setSessionState,
} from './ui.helpers';

export async function showCatalogRoot(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const allCategories = await deps.categoriesService.findAll();
  const rootCategories = allCategories.filter((c) => c.isActive && c.parentId === null);

  if (rootCategories.length === 0) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const keyboard = new InlineKeyboard().text('Search Games', 'cat:search').row();
  for (const cat of rootCategories) {
    keyboard
      .add(
        buildCatalogButton({
          text: cat.name,
          callbackData: `cat:${cat.id}:1`,
          customEmojiId: cat.customEmojiId,
          fallbackEmoji: cat.fallbackEmoji,
        }),
      )
      .row();
  }
  keyboard.text('Home', 'nav:home');

  await renderScreen(ctx, CUSTOMER_COPY.catalogRoot(user.walletBalance), keyboard);
}

export async function showCategoryPage(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  categoryId: string,
  requestedPage: number,
  options?: { rulesAccepted?: boolean },
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const [allCategories, allProducts, allPackages] = await Promise.all([
    deps.categoriesService.findAll(),
    deps.productsService.findAll(),
    deps.packagesService.findAll(),
  ]);

  const activePackageCountByProduct = new Map<string, number>();
  for (const pkg of allPackages) {
    if (!pkg.isActive) continue;
    activePackageCountByProduct.set(
      pkg.productId,
      (activePackageCountByProduct.get(pkg.productId) ?? 0) + 1,
    );
  }

  const activeProductCountByCategory = new Map<string, number>();
  for (const prod of allProducts) {
    if (!prod.isActive) continue;
    activeProductCountByCategory.set(
      prod.categoryId,
      (activeProductCountByCategory.get(prod.categoryId) ?? 0) + 1,
    );
  }

  const category = allCategories.find((c) => c.id === categoryId && c.isActive);
  if (!category) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const backTarget = category.parentId ? `cat:${category.parentId}:1` : 'cat:root';
  const rulesHtml = getLoadedAccountRulesHtml(category.slug);
  if (rulesHtml && !options?.rulesAccepted) {
    const rulesKeyboard = new InlineKeyboard()
      .text('Back', backTarget)
      .text('Okay', `catok:${category.id}:1`);
    await renderScreen(ctx, rulesHtml, rulesKeyboard);
    return;
  }

  const parentCategory = category.parentId
    ? allCategories.find((c) => c.id === category.parentId)
    : null;
  const subCategories: CategoryView[] = allCategories.filter(
    (c) => c.isActive && c.parentId === categoryId,
  );
  const activeProducts: ProductView[] = allProducts.filter(
    (p) => p.isActive && p.categoryId === categoryId,
  );

  type CatalogEntry =
    | { kind: 'category'; item: CategoryView }
    | { kind: 'product'; item: ProductView };

  const entries: CatalogEntry[] = [
    ...subCategories.map((item) => ({ kind: 'category' as const, item })),
    ...activeProducts.map((item) => ({ kind: 'product' as const, item })),
  ];

  const header = CUSTOMER_COPY.catalogCategory({
    emoji: renderCustomEmojiOnly(category.customEmojiId, category.fallbackEmoji),
    name: category.name,
    slug: category.slug,
    parentName: parentCategory?.name ?? null,
    parentSlug: parentCategory?.slug ?? null,
    hasChildren: subCategories.length > 0,
    onlySubCategories: subCategories.length > 0 && activeProducts.length === 0,
  });

  if (entries.length === 0) {
    const emptyKb = new InlineKeyboard().text('Back', backTarget).text('Home', 'nav:home');
    await renderScreen(ctx, `${header}\n\n${CUSTOMER_COPY.catalogEmpty()}`, emptyKb);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(entries.length / CATALOG_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(totalPages, requestedPage));
  const pageEntries = entries.slice(
    (safePage - 1) * CATALOG_PAGE_SIZE,
    safePage * CATALOG_PAGE_SIZE,
  );

  const footer = totalPages > 1 ? `\n<i>Page ${safePage}/${totalPages}</i>` : '';
  const html = `${header}${footer}`;

  const keyboard = new InlineKeyboard().text('Search Games', 'cat:search').row();
  for (const entry of pageEntries) {
    const cb = entry.kind === 'category' ? `cat:${entry.item.id}:1` : `prod:${entry.item.id}`;
    keyboard
      .add(
        buildCatalogButton({
          text: entry.item.name,
          callbackData: cb,
          customEmojiId: entry.item.customEmojiId,
          fallbackEmoji: entry.item.fallbackEmoji,
        }),
      )
      .row();
  }
  if (totalPages > 1) {
    const pagePrefix = rulesHtml ? 'catok' : 'cat';
    if (safePage > 1) {
      keyboard.text('Prev', `${pagePrefix}:${categoryId}:${safePage - 1}`);
    }
    if (safePage < totalPages) {
      keyboard.text('Next', `${pagePrefix}:${categoryId}:${safePage + 1}`);
    }
    keyboard.row();
  }
  keyboard.text('Back', backTarget).text('Home', 'nav:home');

  await renderScreen(ctx, html, keyboard);
}

export async function showSearchPrompt(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  setSessionState(ctx, { step: 'SEARCHING_CATALOG' });
  await renderScreen(
    ctx,
    `${tgEmoji('🔍')} <b>Search Games &amp; Products</b>\n\nType a game, gift card, or product name (for example: <code>PUBG</code>, <code>Free Fire</code>, <code>Apple</code>, <code>Steam</code>):`,
    new InlineKeyboard().text('All Categories', 'cat:root').text('Home', 'nav:home'),
    options,
  );
}

export async function handleCatalogSearchQuery(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  rawQuery: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  const query = rawQuery.trim();
  if (query.length < 2) {
    await renderScreen(
      ctx,
      `${tgEmoji('⚠️')} Please enter at least 2 characters to search.`,
      new InlineKeyboard().text('All Categories', 'cat:root').text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  const [allProducts, allCategories, allPackages] = await Promise.all([
    deps.productsService.findAll(),
    deps.categoriesService.findAll(),
    deps.packagesService.findAll(),
  ]);

  const catNameById = new Map(allCategories.map((c) => [c.id, c.name.toLowerCase()]));
  const pkgCountByProduct = new Map<string, number>();
  for (const pkg of allPackages) {
    if (!pkg.isActive) continue;
    pkgCountByProduct.set(pkg.productId, (pkgCountByProduct.get(pkg.productId) ?? 0) + 1);
  }

  const needle = query.toLowerCase();
  const matches = allProducts
    .filter((p) => {
      if (!p.isActive) return false;
      const catName = catNameById.get(p.categoryId) ?? '';
      return (
        p.name.toLowerCase().includes(needle) ||
        p.slug.toLowerCase().includes(needle) ||
        p.description.toLowerCase().includes(needle) ||
        catName.includes(needle)
      );
    })
    .slice(0, 12);

  resetSession(ctx);

  if (matches.length === 0) {
    await renderScreen(
      ctx,
      `${tgEmoji('🔍')} No active products matched <code>${escapeHtml(query)}</code>.`,
      new InlineKeyboard()
        .text('Search Again', 'cat:search')
        .text('Discover Products', 'cat:root')
        .row()
        .text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  const lines = [
    `${tgEmoji('🔍')} <b>Search Results for "${escapeHtml(query)}"</b> (${matches.length} found)`,
    '',
    ...matches.map((p) => {
      const count = pkgCountByProduct.get(p.id) ?? 0;
      const tag = renderCustomEmojiOnly(p.customEmojiId, p.fallbackEmoji);
      return formatCatalogListLine(
        tag,
        `<b>${escapeHtml(p.name)}</b>${count > 0 ? ` (${count})` : ''}`,
      );
    }),
  ];

  const kb = new InlineKeyboard();
  for (const p of matches) {
    const count = pkgCountByProduct.get(p.id) ?? 0;
    kb.add(
      buildCatalogButton({
        text: count > 0 ? `${p.name} | (${count})` : p.name,
        callbackData: `prod:${p.id}`,
        customEmojiId: p.customEmojiId,
        fallbackEmoji: p.fallbackEmoji,
      }),
    ).row();
  }
  kb.text('Search Again', 'cat:search').text('Home', 'nav:home');
  await renderScreen(ctx, lines.join('\n'), kb, { forceNewMessage: true });
}

export async function showNicknameCheckMenu(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  const products = (await deps.productsService.findAll()).filter(
    (p) =>
      p.isActive &&
      p.fulfillmentMode === FulfillmentMode.AUTO_API &&
      Boolean(p.apiProviderConfig?.supportsNicknameCheck),
  );

  if (products.length === 0 || !deps.fulfillmentService) {
    await renderScreen(
      ctx,
      `${tgEmoji('🔎')} <b>Player Name Check</b>\n\nNo games currently have live nickname lookup enabled.`,
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
      options,
    );
    return;
  }

  const kb = new InlineKeyboard();
  for (const p of products.slice(0, 12)) {
    kb.add(
      buildCatalogButton({
        text: p.name,
        callbackData: `nick:prod:${p.id}`,
        customEmojiId: p.customEmojiId,
        fallbackEmoji: p.fallbackEmoji,
      }),
    ).row();
  }
  kb.text('Home', 'nav:home');

  await renderScreen(
    ctx,
    `${tgEmoji('🔎')} <b>Player Name Check</b>\n\nSelect a game to verify a Player ID before ordering:`,
    kb,
    options,
  );
}

export async function handleNicknameCheckInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  playerIdRaw: string,
): Promise<void> {
  const productId = ctx.session.pendingNicknameCheckProductId;
  resetSession(ctx);
  if (!productId || !deps.fulfillmentService) {
    await renderScreen(ctx, `${tgEmoji('⚠️')} Nickname check session expired.`, homeOnlyKeyboard(), {
      forceNewMessage: true,
    });
    return;
  }
  const product = (await deps.productsService.findAll()).find(
    (p) => p.id === productId && p.isActive,
  );
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard(), {
      forceNewMessage: true,
    });
    return;
  }

  const playerId = playerIdRaw.trim();
  const res = await deps.fulfillmentService.checkProductNickname(product, { player_id: playerId });
  const kb = new InlineKeyboard()
    .text(`Order ${product.name}`, `prod:${product.id}`)
    .row()
    .text('Check Another', 'nick:home')
    .text('Home', 'nav:home');

  if (res.status === 'FOUND') {
    await renderScreen(
      ctx,
      [
        `${tgEmoji('✅')} <b>Player Verified</b>`,
        '',
        `${tgEmoji('🎮')} <b>Game:</b> ${escapeHtml(product.name)}`,
        `${tgEmoji('🆔')} <b>Player ID:</b> <code>${escapeHtml(playerId)}</code>`,
        `${tgEmoji('👤')} <b>Nickname:</b> <b>${escapeHtml(res.nickname)}</b>`,
      ].join('\n'),
      kb,
      { forceNewMessage: true },
    );
    return;
  }

  if (res.status === 'NOT_FOUND') {
    await renderScreen(
      ctx,
      `${tgEmoji('❌')} <b>Player Not Found</b>\n\nNo account found for ID <code>${escapeHtml(playerId)}</code> on ${escapeHtml(product.name)}.`,
      new InlineKeyboard().text('Try Again', `nick:prod:${product.id}`).text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  await renderScreen(
    ctx,
    `${tgEmoji('⚠️')} Nickname check is temporarily unavailable for <b>${escapeHtml(product.name)}</b>. Please double-check ID <code>${escapeHtml(playerId)}</code> before ordering.`,
    kb,
    { forceNewMessage: true },
  );
}

export async function showProductDetail(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  productId: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const [allCategories, allProducts, productPackages] = await Promise.all([
    deps.categoriesService.findAll(),
    deps.productsService.findAll(),
    deps.packagesService.findAll(productId),
  ]);

  const product = allProducts.find((p) => p.id === productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const category = allCategories.find((c) => c.id === product.categoryId);
  const parentCategory = category?.parentId
    ? allCategories.find((c) => c.id === category.parentId)
    : null;
  const activePackages = productPackages.filter((pkg) => pkg.isActive);
  const manualAvailability =
    product.fulfillmentMode === FulfillmentMode.MANUAL_GROUP && deps.fulfillmentGroupsService
      ? await deps.fulfillmentGroupsService.checkManualProductAvailability(product.id)
      : { available: true as const };

  const header = CUSTOMER_COPY.productDetail({
    emoji: renderCustomEmojiOnly(product.customEmojiId, product.fallbackEmoji),
    brandEmojiId: category?.customEmojiId || product.customEmojiId,
    name: product.name,
    productSlug: product.slug,
    categoryName: category?.name ?? null,
    categorySlug: category?.slug ?? null,
    parentCategorySlug: parentCategory?.slug ?? null,
    description: product.description,
    fulfillmentMode: product.fulfillmentMode,
    productType: product.productType,
    regionLabel: activePackages[0]?.regionLabel ?? null,
  });

  const keyboard = new InlineKeyboard();
  if (manualAvailability.available) {
    for (const pkg of activePackages) {
      const stockTag =
        product.fulfillmentMode === FulfillmentMode.AUTO_STOCK
          ? ` (${pkg.stockCountCached})`
          : '';
      keyboard
        .add(
          buildCatalogButton({
            text: `${pkg.name} — ${formatDisplayUsdt(pkg.price)} USDT${stockTag}`,
            callbackData: `pkg:${pkg.id}`,
            customEmojiId: pkg.customEmojiId || product.customEmojiId,
            fallbackEmoji: pkg.fallbackEmoji || product.fallbackEmoji,
          }),
        )
        .row();
    }
  }
  if (category && getLoadedAccountRulesHtml(category.slug)) {
    keyboard.text('View Rules', `cat:${product.categoryId}:1`).row();
  }
  keyboard.text('Back', `catok:${product.categoryId}:1`).text('Home', 'nav:home');

  const html = !manualAvailability.available
    ? `${header}\n\n${tgEmoji('⚠️')} <b>Currently Offline</b>\n${escapeHtml(manualAvailability.reason)}`
    : activePackages.length > 0
      ? header
      : `${header}\n\n<i>No packages available right now.</i>`;

  await renderScreen(ctx, html, keyboard);
}

export async function showPackageDetail(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  packageId: string,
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
      const kb = new InlineKeyboard()
        .text('Back', `catok:${product.categoryId}:1`)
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
  const maxAllowed = isAutoStock
    ? Math.min(pkg.maxQuantity, pkg.stockCountCached)
    : isSingleQtyOnly
      ? Math.min(pkg.maxQuantity, 1)
      : pkg.maxQuantity;

  const detailHtml = CUSTOMER_COPY.packageDetail({
    emoji: renderCustomEmojiOnly(
      pkg.customEmojiId || product.customEmojiId,
      pkg.fallbackEmoji || product.fallbackEmoji,
    ),
    productName: product.name,
    packageName: pkg.name,
    price: pkg.price,
    minQuantity: pkg.minQuantity,
    maxQuantity: isSingleQtyOnly ? 1 : Math.max(pkg.minQuantity, maxAllowed),
    stockCount: isAutoStock ? pkg.stockCountCached : undefined,
    regionLabel: pkg.regionLabel,
  });

  const keyboard = new InlineKeyboard();

  if (isSingleQtyOnly) {
    if (pkg.minQuantity <= 1 && pkg.maxQuantity >= 1) keyboard.text('1x', `qty:${pkg.id}:1`).row();
    keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');
    await renderScreen(ctx, `${detailHtml}\n\nSelect quantity:`, keyboard);
    return;
  }

  if (isAutoStock && pkg.stockCountCached < pkg.minQuantity) {
    keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');
    await renderScreen(ctx, `${detailHtml}\n\n${tgEmoji('❌')} <b>Out of Stock</b>`, keyboard);
    return;
  }

  const qtyOptions = buildQuantityOptions(pkg.minQuantity, maxAllowed);
  for (let i = 0; i < qtyOptions.length; i += 1) {
    const qty = qtyOptions[i]!;
    keyboard.text(`${qty}x`, `qty:${pkg.id}:${qty}`);
    if (i % 4 === 3 || i === qtyOptions.length - 1) {
      keyboard.row();
    }
  }
  keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');

  await renderScreen(ctx, `${detailHtml}\n\nSelect quantity:`, keyboard);
}

export function registerCatalogCallbacks(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  bot.callbackQuery('cat:root', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showCatalogRoot(ctx, deps, user);
  });

  bot.callbackQuery('cat:search', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await showSearchPrompt(ctx, deps);
  });

  bot.callbackQuery('nick:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await showNicknameCheckMenu(ctx, deps);
  });

  bot.callbackQuery(/^nick:prod:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const product = (await deps.productsService.findAll()).find(
      (p) => p.id === ctx.match[1]! && p.isActive,
    );
    if (!product) {
      await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
      return;
    }
    setSessionState(ctx, {
      step: 'CHECKING_NICKNAME',
      pendingNicknameCheckProductId: product.id,
    });
    await renderScreen(
      ctx,
      `${tgEmoji('🔎')} <b>${escapeHtml(product.name)} — Player Name Check</b>\n\nSend the Player ID you want to verify:`,
      new InlineKeyboard().text('Back', 'nick:home').text('Home', 'nav:home'),
    );
  });

  bot.callbackQuery(/^cat:([a-fA-F0-9]{24}):(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const categoryId = ctx.match[1]!;
    const page = Number.parseInt(ctx.match[2]!, 10) || 1;
    await showCategoryPage(ctx, deps, categoryId, page);
  });

  bot.callbackQuery(/^catok:([a-fA-F0-9]{24}):(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const categoryId = ctx.match[1]!;
    const page = Number.parseInt(ctx.match[2]!, 10) || 1;
    await showCategoryPage(ctx, deps, categoryId, page, { rulesAccepted: true });
  });

  bot.callbackQuery(/^prod:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showProductDetail(ctx, deps, ctx.match[1]!);
  });

  bot.callbackQuery(/^pkg:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showPackageDetail(ctx, deps, user, ctx.match[1]!);
  });
}
