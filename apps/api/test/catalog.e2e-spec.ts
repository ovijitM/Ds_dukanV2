import { SEED_PRODUCTS, VOUCHER_PRODUCTS } from '../src/modules/catalog/seeds';
import { FulfillmentMode, InputFieldType, ProductType, StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { Category } from '../src/modules/catalog/schemas/category.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Product } from '../src/modules/catalog/schemas/product.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Catalog Module & Gaming Taxonomy Seeder (e2e)', () => {
  let ctx: TestApiContext;
  let managerCookie: string;
  let supportCookie: string;
  let auditModel: Model<AdminAuditLog>;
  let categoryModel: Model<Category>;
  let productModel: Model<Product>;
  let packageModel: Model<Package>;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    const staffService = ctx.app.get(StaffService);
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));

    await Promise.all([
      categoryModel.syncIndexes(),
      productModel.syncIndexes(),
      packageModel.syncIndexes(),
    ]);

    const actor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };
    await staffService.create(
      {
        email: 'catalog-mgr@dsdukan.local',
        name: 'Catalog Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'catalog-sup@dsdukan.local',
        name: 'Catalog Support',
        password: 'SupportPassword123!',
        role: StaffRole.SUPPORT,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'catalog-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    supportCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'catalog-sup@dsdukan.local', password: 'SupportPassword123!' },
      }),
    );
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('enforces RBAC: SUPPORT can read catalog (200) but cannot mutate (403)', async () => {
    const readRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/categories',
      headers: { cookie: supportCookie },
    });
    expect(readRes.statusCode).toBe(200);

    const writeRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: supportCookie },
      payload: {
        name: 'Blocked',
        slug: 'blocked-cat',
        fallbackEmoji: '🚫',
        sortOrder: 1,
      },
    });
    expect(writeRes.statusCode).toBe(403);
  });

  it('rejects circular category hierarchies (Review Focus #3) and non-empty category deletes', async () => {
    const catARes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: { name: 'Root A', slug: 'root-a', fallbackEmoji: '🎮', sortOrder: 1 },
    });
    expect(catARes.statusCode).toBe(201);
    const catA = catARes.json() as { id: string };

    const catBRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: {
        parentId: catA.id,
        name: 'Child B',
        slug: 'child-b',
        fallbackEmoji: '🕹️',
        sortOrder: 1,
      },
    });
    expect(catBRes.statusCode).toBe(201);
    const catB = catBRes.json() as { id: string };

    const selfCycleRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/categories/${catA.id}`,
      headers: { cookie: managerCookie },
      payload: { parentId: catA.id },
    });
    expect(selfCycleRes.statusCode).toBe(400);
    expect(selfCycleRes.json().message).toContain('Circular category hierarchy detected');

    const mutualCycleRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/categories/${catA.id}`,
      headers: { cookie: managerCookie },
      payload: { parentId: catB.id },
    });
    expect(mutualCycleRes.statusCode).toBe(400);
    expect(mutualCycleRes.json().message).toContain('Circular category hierarchy detected');

    const delParentRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/categories/${catA.id}`,
      headers: { cookie: managerCookie },
    });
    expect(delParentRes.statusCode).toBe(409);

    const delChildRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/categories/${catB.id}`,
      headers: { cookie: managerCookie },
    });
    expect(delChildRes.statusCode).toBe(200);

    const delParentNow = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/categories/${catA.id}`,
      headers: { cookie: managerCookie },
    });
    expect(delParentNow.statusCode).toBe(200);
  });

  it('rejects malformed inputSchema regex (Review Focus #1), enforces maxQuantity=1 on non-AUTO_STOCK (Review Focus #5), and formats Decimal128', async () => {
    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: { name: 'Top-ups', slug: 'topups-test', fallbackEmoji: '💎', sortOrder: 1 },
    });
    const catId = (catRes.json() as { id: string }).id;

    // Review Focus #1: malformed regex rejected
    const badRegexRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId: catId,
        name: 'Bad Regex Product',
        slug: 'bad-regex-product',
        fallbackEmoji: '🎯',
        productType: ProductType.API_TOPUP,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        inputSchema: [
          {
            key: 'player_id',
            label: 'Player ID',
            type: InputFieldType.TEXT,
            required: true,
            validationRegex: '[unclosed',
            isSensitive: false,
            stepOrder: 1,
          },
        ],
      },
    });
    expect(badRegexRes.statusCode).toBe(400);

    // Valid AUTO_API product
    const apiProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId: catId,
        name: 'Test Auto API',
        slug: 'test-auto-api',
        fallbackEmoji: '⚡',
        productType: ProductType.API_TOPUP,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        inputSchema: [
          {
            key: 'player_id',
            label: 'Player ID',
            type: InputFieldType.NUMBER,
            required: true,
            validationRegex: '^[0-9]{6,12}$',
            isSensitive: false,
            stepOrder: 1,
          },
        ],
      },
    });
    expect(apiProdRes.statusCode).toBe(201);
    const apiProdId = (apiProdRes.json() as { id: string }).id;

    // Review Focus #5a: maxQuantity > 1 rejected on AUTO_API product
    const badPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: apiProdId,
        name: '60 UC',
        fallbackEmoji: '🪙',
        price: '12.99',
        costPrice: '11.5',
        minQuantity: 1,
        maxQuantity: 5,
      },
    });
    expect(badPkgRes.statusCode).toBe(400);

    // Valid AUTO_STOCK product with maxQuantity: 10 package
    const stockProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId: catId,
        name: 'Test Stock Keys',
        slug: 'test-stock-keys',
        fallbackEmoji: '🔑',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
      },
    });
    expect(stockProdRes.statusCode).toBe(201);
    const stockProdId = (stockProdRes.json() as { id: string }).id;

    const pkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: stockProdId,
        name: 'Global Key',
        fallbackEmoji: '🔑',
        price: '12.99',
        costPrice: '11.5',
        minQuantity: 1,
        maxQuantity: 5,
      },
    });
    expect(pkgRes.statusCode).toBe(201);
    const pkg = pkgRes.json() as { id: string; price: string; costPrice: string };
    expect(pkg.price).toBe('12.9900');
    expect(pkg.costPrice).toBe('11.5000');

    // Review Focus #5b: switching AUTO_STOCK product to AUTO_API while child package has maxQuantity > 1 fails
    const badSwitchRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/products/${stockProdId}`,
      headers: { cookie: managerCookie },
      payload: { fulfillmentMode: FulfillmentMode.AUTO_API },
    });
    expect(badSwitchRes.statusCode).toBe(400);

    // Switching to MANUAL_GROUP with multi-quantity packages is allowed
    const manualSwitchRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/products/${stockProdId}`,
      headers: { cookie: managerCookie },
      payload: { fulfillmentMode: FulfillmentMode.MANUAL_GROUP },
    });
    expect(manualSwitchRes.statusCode).toBe(200);

    // Product with packages cannot be deleted
    const delProdBlocked = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/products/${stockProdId}`,
      headers: { cookie: managerCookie },
    });
    expect(delProdBlocked.statusCode).toBe(409);

    const auditCount = await auditModel.countDocuments({ module: 'catalog' });
    expect(auditCount).toBeGreaterThanOrEqual(3);
  });

  it('POST /api/v1/catalog/seed keeps edited prices and stock while syncing packages', async () => {
    const post = (url: string, cookie: string) =>
      ctx.app.inject({ method: 'POST', url, headers: { cookie } });
    const pkgsOf = async (slug: string) => {
      const prod = await productModel.findOne({ slug }).lean();
      return packageModel.find({ productId: prod?._id }).sort({ sortOrder: 1 }).lean();
    };

    expect((await post('/api/v1/catalog/seed', supportCookie)).statusCode).toBe(403);
    expect((await post('/api/v1/catalog/seed/vouchers', managerCookie)).statusCode).toBe(404);
    expect((await post('/api/v1/catalog/seed', managerCookie)).statusCode).toBe(200);

    const [uc] = await pkgsOf('pubg-auto-top-up');
    await packageModel.updateOne(
      { _id: uc._id },
      { $set: { price: '77.0000', costPrice: '66.0000' } },
    );
    const key660 = (await pkgsOf('pubg-game-keys')).find((p) => p.name === 'PUBG 660 UC Code')!;
    await packageModel.updateOne(
      { _id: key660._id },
      { $set: { price: '9.7500', costPrice: '9.0000', stockCountCached: 4 } },
    );
    const ml22 = (await pkgsOf('mobile-legends-philippines')).find(
      (p) => p.name === '22 Diamonds',
    )!;
    await packageModel.updateOne(
      { _id: ml22._id },
      { $set: { price: '0.5500', costPrice: '0.4400', apiPackageCode: 'OLD-CODE' } },
    );
    const bd = await productModel.findOne({ slug: 'free-fire-uc-bd' }).lean();
    await packageModel.create({
      productId: bd?._id,
      name: 'UniPin Voucher BD (100 UC)',
      fallbackEmoji: '🇧🇩',
      price: '0.9200',
      costPrice: '0.8400',
    });

    const res = await post('/api/v1/catalog/seed', managerCookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().products).toBe(SEED_PRODUCTS.length);

    // Edited sell and cost prices survive a re-seed for every kind of product
    const ucAfter = await packageModel.findById(uc._id).lean();
    expect(ucAfter?.price.toString()).toBe('77.0000');
    expect(ucAfter?.costPrice.toString()).toBe('66.0000');
    await packageModel.updateOne(
      { _id: uc._id },
      { $set: { price: uc.price, costPrice: uc.costPrice } },
    );

    const updated = await packageModel.findById(key660._id).lean();
    expect(updated?.price.toString()).toBe('9.7500');
    expect(updated?.costPrice.toString()).toBe('9.0000');
    expect(updated?.stockCountCached).toBe(4);
    await packageModel.updateOne(
      { _id: key660._id },
      { $set: { price: key660.price, costPrice: key660.costPrice } },
    );

    // GLE Shop packages keep their prices but still get the corrected provider code
    const ml22After = await packageModel.findById(ml22._id).lean();
    expect(ml22After?.price.toString()).toBe('0.5500');
    expect(ml22After?.costPrice.toString()).toBe('0.4400');
    expect(ml22After?.apiPackageCode).toBe('GLED22DMLPH');
    await packageModel.updateOne(
      { _id: ml22._id },
      { $set: { price: ml22.price, costPrice: ml22.costPrice } },
    );

    for (const def of VOUCHER_PRODUCTS) {
      const active = (await pkgsOf(def.slug)).filter((p) => p.isActive);
      expect(active.map((p) => [p.name, p.price.toString()])).toEqual(
        def.packages.map((p) => [p.name, p.price]),
      );
      for (const p of def.packages) {
        expect(Number(p.costPrice), p.name).toBeLessThan(Number(p.price));
      }
    }
  });

  it('splits the old MY/SG product into a hidden Singapore product and keeps later admin visibility', async () => {
    const seed = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/catalog/seed',
        headers: { cookie: managerCookie },
      });
    const slug = 'mobile-legends-singapore';
    expect((await seed()).statusCode).toBe(200);
    const sg = await productModel.findOne({ slug }).lean();
    expect(sg?.isActive).toBe(false);

    await productModel.updateOne(
      { slug },
      {
        $set: {
          name: 'Mobile Legends MY/SG (Auto)',
          isActive: true,
          'apiProviderConfig.externalProductId': 'mobile-legends-malaysia',
          'apiProviderConfig.region': 'MY/SG',
        },
      },
    );
    const old = await packageModel.create({
      productId: sg?._id,
      name: '70 Diamonds',
      fallbackEmoji: '🇸🇬',
      price: '1.1400',
      costPrice: '1.1400',
      apiPackageCode: 'GLED70MLMY',
    });

    expect((await seed()).statusCode).toBe(200);
    const split = await productModel.findOne({ slug }).lean();
    expect(split?.name).toBe('Mobile Legends Singapore (Auto)');
    expect(split?.isActive).toBe(false);
    expect(split?.apiProviderConfig?.externalProductId).toBe('mobile-legend-singapore');
    expect(split?.apiProviderConfig?.region).toBe('SG');
    expect((await packageModel.findById(old._id).lean())?.isActive).toBe(false);
    const active = await packageModel.find({ productId: sg?._id, isActive: true }).lean();
    expect(active.length).toBe(17);
    expect(active.every((p) => p.apiPackageCode?.endsWith('MLSG'))).toBe(true);

    await productModel.updateOne({ slug }, { $set: { isActive: true } });
    expect((await seed()).statusCode).toBe(200);
    expect((await productModel.findOne({ slug }).lean())?.isActive).toBe(true);
  });

  it('idempotently seeds the complete Section 4.1 gaming product taxonomy on POST /api/v1/catalog/seed', async () => {
    const seed1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/seed',
      headers: { cookie: managerCookie },
    });
    expect(seed1.statusCode).toBe(200);

    const countAfterFirst = await productModel.countDocuments();
    expect(countAfterFirst).toBeGreaterThanOrEqual(24);

    const seed2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/seed',
      headers: { cookie: managerCookie },
    });
    expect(seed2.statusCode).toBe(200);
    expect(await productModel.countDocuments()).toBe(countAfterFirst);

    const prodsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
    });
    expect(prodsRes.statusCode).toBe(200);
    const prods = prodsRes.json().items as Array<{
      id: string;
      slug: string;
      customEmojiId: string | null;
    }>;
    const prodBySlug = new Map(prods.map((p) => [p.slug, p]));
    for (const expectedSlug of [
      'pubg-auto-top-up',
      'free-fire-bd',
      'mobile-legends-myanmar',
      'whiteout-survival-frost-stars',
      'yalla-ludo-mail-login',
      'tiktok-coins-login-visa',
      'apple-gift-card',
      'google-play-gift-card-usa',
      'huawei-gift-card-sar',
      'itunes-loaded-account',
      'psn-loaded-account',
      'hay-day',
    ]) {
      const prod = prodBySlug.get(expectedSlug);
      expect(prod, `seeded ${expectedSlug}`).toBeDefined();
      const seedDef = SEED_PRODUCTS.find((p) => p.slug === expectedSlug);
      expect(prod?.customEmojiId).toBe(seedDef?.customEmojiId ?? null);
    }

    // Verifies 4-step Game Top-Up hierarchy: Discover (game-top-up) -> 12 Games -> Variants -> Packages
    const catsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
    });
    expect(catsRes.statusCode).toBe(200);
    const cats = catsRes.json().items as Array<{ id: string; slug: string; parentId: string | null }>;
    const catBySlug = new Map(cats.map((c) => [c.slug, c]));
    const expectedNestedTree: Array<[string, Array<[string, number]>]> = [
      [
        'game-top-up',
        [
          ['pubg-mobile-top-up', 5],
          ['free-fire-top-up', 5],
          ['mobile-legends', 8],
          ['delta-force', 2],
          ['arena-breakout', 2],
          ['arena-breakout-infinite', 2],
          ['honor-of-kings', 2],
          ['telegram-items', 3],
          ['8-ball-pool', 2],
          ['genshin-impact', 1],
          ['magic-chess-go-go', 8],
          ['whiteout-survival', 1],
        ],
      ],
      [
        'voucher-products',
        [
          ['voucher-pubg-mobile', 1],
          ['voucher-free-fire', 2],
          ['voucher-yalla-ludo', 2],
        ],
      ],
      [
        'gift-cards',
        [
          ['gift-card-itunes', 1],
          ['gift-card-xbox', 1],
          ['gift-card-roblox', 1],
          ['gift-card-psn', 2],
          ['gift-card-razer-gold', 2],
          ['gift-card-google-play', 1],
          ['gift-card-huawei', 3],
        ],
      ],
      [
        'loaded-accounts',
        [
          ['loaded-account-itunes', 3],
          ['loaded-account-xbox', 1],
          ['loaded-account-psn', 3],
        ],
      ],
      [
        'login-game-top-up',
        [
          ['login-pubg-mobile', 3],
          ['login-efootball', 2],
          ['login-yalla-ludo', 2],
          ['login-call-of-duty', 2],
          ['login-tiktok-coins', 1],
        ],
      ],
    ];

    for (const [rootSlug, subs] of expectedNestedTree) {
      const rootCat = catBySlug.get(rootSlug);
      expect(rootCat?.parentId, `root category ${rootSlug}`).toBeNull();
      const children = cats.filter((c) => c.parentId === rootCat?.id);
      expect(children.length, `sub-category count for ${rootSlug}`).toBe(subs.length);
      for (const [subSlug, expectedCount] of subs) {
        const subCat = catBySlug.get(subSlug);
        expect(subCat?.parentId, `sub-category ${subSlug}`).toBe(rootCat?.id);
        const variants = await productModel.find({ categoryId: subCat?.id }).lean();
        expect(variants.length, `variant count for ${subSlug}`).toBe(expectedCount);
      }
    }

    const supercellRoot = catBySlug.get('supercell-login-top-up');
    expect(supercellRoot?.parentId).toBeNull();
    const supercellVariants = await productModel.find({ categoryId: supercellRoot?.id }).lean();
    expect(supercellVariants.length).toBe(4);

    // Verify synced PUBG & Free Fire package counts and Coming Soon variants
    const expectedPackageCounts: Array<[string, number]> = [
      ['pubg-auto-top-up', 14],
      ['pubg-cn-web', 6],
      ['pubg-card', 5],
      ['pubg-subscription', 11],
      ['pubg-wow-token', 5],
      ['free-fire-bd', 10],
      ['free-fire-europe', 0],
      ['free-fire-brazil', 0],
      ['free-fire-indonesia', 10],
      ['free-fire-sg', 0],
      ['mobile-legends-myanmar', 27],
      ['mobile-legends-global', 27],
      ['mobile-legends-malaysia', 20],
      ['mobile-legends-brazil', 16],
      ['mobile-legends-singapore', 17],
      ['mobile-legends-russia', 10],
      ['mobile-legends-philippines', 11],
      ['mobile-legends-indonesia', 11],
      ['delta-force-uid', 8],
      ['delta-force-subscription', 2],
      ['arena-breakout-uid', 6],
      ['arena-breakout-subscription', 6],
      ['arena-breakout-infinite-uid', 6],
      ['arena-breakout-infinite-subscription', 0],
      ['honor-of-kings-uid', 8],
      ['honor-of-kings-subscription', 6],
      ['telegram-stars-username', 10],
      ['telegram-premium-username', 3],
      ['telegram-gifts', 0],
      ['8-ball-pool-uid', 4],
      ['8-ball-pool-coins', 4],
      ['genshin-impact-uid', 7],
      ['magic-chess-go-go-uid', 0],
      ['magic-chess-go-go-singapore', 0],
      ['whiteout-survival-frost-stars', 8],
      ['apple-gift-card', 10],
      ['xbox-gift-card', 6],
      ['roblox-gift-card', 7],
      ['psn-gift-card', 5],
      ['psn-gift-card-uae', 5],
      ['razer-gold-gift-card', 7],
      ['razer-gold-gift-card-usa', 7],
      ['google-play-gift-card-usa', 6],
      ['huawei-gift-card-sar', 6],
      ['huawei-gift-card-uae', 5],
      ['huawei-gift-card-iraq', 0],
      ['itunes-loaded-account', 2],
      ['itunes-loaded-account-aud', 4],
      ['itunes-loaded-account-sar', 3],
      ['xbox-loaded-account', 2],
      ['psn-loaded-account', 1],
      ['psn-loaded-account-uk', 4],
      ['psn-loaded-account-euro', 4],
      ['brawl-stars', 9],
      ['clash-of-clans', 7],
      ['clash-royale', 8],
      ['hay-day', 0],
      ['pubg-mobile-login-qr-huawei', 5],
      ['pubg-mobile-login-qr-ios', 5],
      ['pubg-mobile-wow-token-qr-huawei', 5],
      ['efootball-coin-android', 0],
      ['efootball-coin-ios', 8],
      ['yalla-ludo-mail-login', 0],
      ['yalla-ludo-login-huawei', 0],
      ['call-of-duty-mobile', 12],
      ['call-of-duty-cp-ios', 12],
      ['tiktok-coins-login-visa', 12],
    ];
    for (const [slug, expectedPkgCount] of expectedPackageCounts) {
      const prod = prodBySlug.get(slug);
      expect(prod, `product ${slug}`).toBeDefined();
      const activePkgs = await packageModel
        .find({ productId: prod!.id, isActive: true })
        .lean();
      expect(activePkgs.length, `active package count for ${slug}`).toBe(expectedPkgCount);
    }
    const cnWebProd = await productModel.findOne({ slug: 'pubg-cn-web' }).lean();
    expect(cnWebProd?.fallbackEmoji).toBe('🇨🇳');
    const cardProd = await productModel.findOne({ slug: 'pubg-card' }).lean();
    expect(cardProd?.fulfillmentMode).toBe(FulfillmentMode.MANUAL_GROUP);

    const mlbbMm = await productModel.findOne({ slug: 'mobile-legends-myanmar' }).lean();
    expect(mlbbMm?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
    expect(mlbbMm?.apiProviderConfig?.providerKey).toBe('gle_shop');
    const mlbbMy = await productModel.findOne({ slug: 'mobile-legends-malaysia' }).lean();
    expect(mlbbMy?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
    expect(mlbbMy?.apiProviderConfig?.providerKey).toBe('gle_shop');
    const mlbbBr = await productModel.findOne({ slug: 'mobile-legends-brazil' }).lean();
    expect(mlbbBr?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
    expect(mlbbBr?.apiProviderConfig?.providerKey).toBe('gle_shop');
  });
});
