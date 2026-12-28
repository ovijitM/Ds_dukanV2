import {
  FulfillmentMode,
  getEffectivePermissions,
  Permission,
  ProductType,
  StaffRole,
  StockItemStatus,
} from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

import StockPage from '../src/app/(dashboard)/stock/page';
import { BulkUploadModal } from '../src/components/stock/bulk-upload-modal';
import { SecretRevealDialog } from '../src/components/stock/secret-reveal-dialog';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const AUTO_PRODUCT_ID = '507f1f77bcf86cd799439031';
const AUTO_PRODUCT_2_ID = '507f1f77bcf86cd799439033';
const MANUAL_PRODUCT_ID = '507f1f77bcf86cd799439032';
const PACKAGE_ID = '507f1f77bcf86cd799439041';
const PACKAGE_2A_ID = '507f1f77bcf86cd799439042';
const PACKAGE_2B_ID = '507f1f77bcf86cd799439043';
const STOCK_ID_1 = '507f1f77bcf86cd799439051';
const STOCK_ID_2 = '507f1f77bcf86cd799439052';

const mockProducts = [
  {
    id: AUTO_PRODUCT_ID,
    categoryId: '507f1f77bcf86cd799439001',
    name: 'Steam Gift Card',
    slug: 'steam-gift-card',
    description: 'Auto stock codes',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    isActive: true,
    sortOrder: 1,
  },
  {
    id: MANUAL_PRODUCT_ID,
    categoryId: '507f1f77bcf86cd799439001',
    name: 'Manual Topup',
    slug: 'manual-topup',
    description: 'Manual fulfillment',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    isActive: true,
    sortOrder: 2,
  },
];

const mockPackages = [
  {
    id: PACKAGE_ID,
    productId: AUTO_PRODUCT_ID,
    name: 'Steam $10 Global',
    customEmojiId: null,
    fallbackEmoji: '🎮',
    price: '9.8000',
    costPrice: '9.1000',
    apiPackageCode: null,
    regionLabel: 'Global',
    stockCountCached: 12,
    minQuantity: 1,
    maxQuantity: 10,
    isActive: true,
    sortOrder: 1,
  },
];

const mockStockItems = [
  {
    id: STOCK_ID_1,
    productId: AUTO_PRODUCT_ID,
    packageId: PACKAGE_ID,
    maskedPreview: 'STEAM-****-9911',
    status: StockItemStatus.AVAILABLE,
    orderId: null,
    uploadedByStaffId: '507f1f77bcf86cd799439011',
    assignedAt: null,
    createdAt: '2026-12-04T10:00:00.000Z',
  },
];

function renderStockPage(role: StaffRole, permissionsOverride?: Permission[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const staff: StaffSession = {
    id: '507f1f77bcf86cd799439011',
    email: `${role.toLowerCase()}@dsdukan.local`,
    name: role,
    role,
    telegramUserId: null,
    operatorAutoRefundCap: null,
    customPermissions: [],
    permissions: permissionsOverride ?? getEffectivePermissions(role),
    isTotpEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider
        value={{
          staff,
          isLoading: false,
          refreshMe: vi.fn(),
          setStaffSession: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <StockPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/stock Encrypted Vault page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies SUPPORT access without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderStockPage(StaffRole.SUPPORT);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('filters to AUTO_STOCK products, runs 2-step preview -> upload, and reveals secret when STOCK_VIEW_SECRET is granted', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/catalog/products')) {
        return new Response(JSON.stringify({ items: mockProducts }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/catalog/packages')) {
        return new Response(JSON.stringify({ items: mockPackages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/stock/preview') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            totalLines: 4,
            uniqueValidCount: 2,
            duplicateInBatchCount: 1,
            alreadyInVaultCount: 1,
            duplicatesSample: ['STEAM-****-9911'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/stock/upload') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            insertedCount: 2,
            skippedDuplicatesCount: 2,
            stockCountCached: 14,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/stock/${STOCK_ID_1}/reveal`)) {
        return new Response(
          JSON.stringify({
            id: STOCK_ID_1,
            plaintext: 'STEAM-ABCD-EFGH-9911',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/stock')) {
        return new Response(
          JSON.stringify({ items: mockStockItems, total: 1, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderStockPage(StaffRole.MANAGER);

    // Only AUTO_STOCK products get a card; stock rows load after choosing one
    const steamCard = await screen.findByRole('heading', { name: 'Steam Gift Card' });
    expect(screen.queryByText('Manual Topup')).not.toBeInTheDocument();
    fireEvent.click(steamCard);

    // Stock item masked preview renders
    expect(await screen.findByText('STEAM-****-9911')).toBeInTheDocument();

    // Reveal Secret is visible and fetches GET /stock/:id/reveal
    const revealBtn = screen.getByRole('button', { name: /Reveal Secret/i });
    fireEvent.click(revealBtn);
    expect(await screen.findByText('STEAM-ABCD-EFGH-9911')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close dialog/i }));

    // Open Bulk Upload modal and execute 2-step preview -> upload
    fireEvent.click(screen.getByRole('button', { name: /Upload Stock/i }));

    const linesInput = await screen.findByLabelText(/Credentials \/ codes/i);
    fireEvent.change(linesInput, {
      target: {
        value: 'STEAM-1111-2222\nSTEAM-1111-2222\nSTEAM-3333-4444\nSTEAM-ABCD-EFGH-9911',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Preview Batch/i }));

    expect(await screen.findByText(/1 already in vault/i)).toBeInTheDocument();
    expect(screen.getByText(/1 duplicate in batch/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Upload/i }));

    await waitFor(() => {
      const uploadCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/stock/upload') && i?.method === 'POST',
      );
      expect(uploadCall).toBeDefined();
      const body = JSON.parse(String(uploadCall?.[1]?.body)) as Record<string, unknown>;
      expect(body.packageId).toBe(PACKAGE_ID);
      expect(String(body.rawText)).toContain('STEAM-1111-2222');
    });
  });

  it('hides [Reveal Secret] when staff has STOCK_UPLOAD but lacks STOCK_VIEW_SECRET', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/catalog/products')) {
        return new Response(JSON.stringify({ items: mockProducts }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/catalog/packages')) {
        return new Response(JSON.stringify({ items: mockPackages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/stock')) {
        return new Response(
          JSON.stringify({ items: mockStockItems, total: 1, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderStockPage(StaffRole.OPERATOR, [Permission.STOCK_UPLOAD]);

    // The vault opens on product cards; stock rows load after choosing a product
    fireEvent.click(await screen.findByRole('heading', { name: 'Steam Gift Card' }));
    expect(await screen.findByText('STEAM-****-9911')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reveal Secret/i })).not.toBeInTheDocument();
  });

  it('resolves secondary AUTO_STOCK package names and filters stock rows when selecting a product', async () => {
    const twoProducts = [
      ...mockProducts,
      {
        id: AUTO_PRODUCT_2_ID,
        categoryId: '507f1f77bcf86cd799439001',
        name: 'Xbox Gift Card',
        slug: 'xbox-gift-card',
        description: 'Xbox codes',
        productType: ProductType.GIFT_CARD,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        isActive: true,
        sortOrder: 3,
      },
    ];
    const allPackages = [
      ...mockPackages,
      {
        id: PACKAGE_2A_ID,
        productId: AUTO_PRODUCT_2_ID,
        name: 'Xbox $15 US',
        customEmojiId: null,
        fallbackEmoji: '🎮',
        price: '14.5000',
        costPrice: '13.5000',
        apiPackageCode: null,
        regionLabel: 'US',
        stockCountCached: 4,
        minQuantity: 1,
        maxQuantity: 10,
        isActive: true,
        sortOrder: 1,
      },
      {
        id: PACKAGE_2B_ID,
        productId: AUTO_PRODUCT_2_ID,
        name: 'Xbox $25 US',
        customEmojiId: null,
        fallbackEmoji: '🎮',
        price: '24.0000',
        costPrice: '22.5000',
        apiPackageCode: null,
        regionLabel: 'US',
        stockCountCached: 3,
        minQuantity: 1,
        maxQuantity: 10,
        isActive: true,
        sortOrder: 2,
      },
    ];
    const twoStockItems = [
      ...mockStockItems,
      {
        id: STOCK_ID_2,
        productId: AUTO_PRODUCT_2_ID,
        packageId: PACKAGE_2B_ID,
        maskedPreview: 'XBOX-****-7788',
        status: StockItemStatus.AVAILABLE,
        orderId: null,
        uploadedByStaffId: '507f1f77bcf86cd799439011',
        assignedAt: null,
        createdAt: '2026-12-04T11:00:00.000Z',
      },
    ];

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/catalog/products')) {
        return new Response(JSON.stringify({ items: twoProducts }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/catalog/packages')) {
        return new Response(JSON.stringify({ items: allPackages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/stock')) {
        const parsedUrl = new URL(url, 'http://localhost');
        const productIdParam = parsedUrl.searchParams.get('productId');
        const packageIdParam = parsedUrl.searchParams.get('packageId');
        const filtered = twoStockItems.filter((item) => {
          if (productIdParam && item.productId !== productIdParam) return false;
          if (packageIdParam && item.packageId !== packageIdParam) return false;
          return true;
        });
        return new Response(
          JSON.stringify({ items: filtered, total: filtered.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderStockPage(StaffRole.MANAGER);

    // Each product card lists its own packages, and no stock is requested yet
    const xboxCard = await screen.findByRole('heading', { name: 'Xbox Gift Card' });
    expect(await screen.findByText('Xbox $25 US')).toBeInTheDocument();
    expect(screen.getByText('Steam $10 Global')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/v1/stock'))).toBe(false);

    // Opening the Xbox Gift Card (which has 2 packages) sends productId to GET /stock
    fireEvent.click(xboxCard);

    await waitFor(() => {
      const productFilteredCall = fetchMock.mock.calls.find(([u]) =>
        String(u).includes(`/api/v1/stock`) && String(u).includes(`productId=${AUTO_PRODUCT_2_ID}`),
      );
      expect(productFilteredCall).toBeDefined();
      expect(String(productFilteredCall?.[0])).not.toContain('packageId=');
    });
    expect(await screen.findByText('XBOX-****-7788')).toBeInTheDocument();
    expect(screen.queryByText('STEAM-****-9911')).not.toBeInTheDocument();
    // Package name resolves in both the package filter and the table row
    expect(screen.getAllByText('Xbox $25 US')).toHaveLength(2);
    expect(screen.queryByText('Steam $10 Global')).not.toBeInTheDocument();
  });

  it('preserves BulkUploadModal initialPackageId across async package load and keeps rawText on products refetch', async () => {
    const xboxPackages = [
      {
        id: PACKAGE_2A_ID,
        productId: AUTO_PRODUCT_2_ID,
        name: 'Xbox $15 US',
        customEmojiId: null,
        fallbackEmoji: '🎮',
        price: '14.5000',
        costPrice: '13.5000',
        apiPackageCode: null,
        regionLabel: 'US',
        stockCountCached: 4,
        minQuantity: 1,
        maxQuantity: 10,
        isActive: true,
        sortOrder: 1,
      },
      {
        id: PACKAGE_2B_ID,
        productId: AUTO_PRODUCT_2_ID,
        name: 'Xbox $25 US',
        customEmojiId: null,
        fallbackEmoji: '🎮',
        price: '24.0000',
        costPrice: '22.5000',
        apiPackageCode: null,
        regionLabel: 'US',
        stockCountCached: 3,
        minQuantity: 1,
        maxQuantity: 10,
        isActive: true,
        sortOrder: 2,
      },
    ];

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/catalog/packages')) {
        return new Response(JSON.stringify({ items: xboxPackages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const initialProducts = [
      {
        id: AUTO_PRODUCT_2_ID,
        categoryId: '507f1f77bcf86cd799439001',
        name: 'Xbox Gift Card',
        slug: 'xbox-gift-card',
        customEmojiId: null,
        fallbackEmoji: '🎮',
        description: 'Xbox codes',
        productType: ProductType.GIFT_CARD,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        fulfillmentGroupId: null,
        apiProviderConfig: null,
        inputSchema: [],
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        isActive: true,
        sortOrder: 1,
      },
    ];

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <BulkUploadModal
          open
          onOpenChange={vi.fn()}
          products={initialProducts}
          initialProductId={AUTO_PRODUCT_2_ID}
          initialPackageId={PACKAGE_2B_ID}
          onUploaded={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const pkgSelect = screen.getByLabelText(/^Package$/i) as HTMLSelectElement;
    await waitFor(() => {
      expect(pkgSelect.options.length).toBe(2);
    });
    expect(pkgSelect.value).toBe(PACKAGE_2B_ID);

    const linesInput = screen.getByLabelText(/Credentials \/ codes/i) as HTMLTextAreaElement;
    fireEvent.change(linesInput, { target: { value: 'XBOX-KEY-1234' } });

    // Simulate a background products refetch producing a new array identity
    rerender(
      <QueryClientProvider client={qc}>
        <BulkUploadModal
          open
          onOpenChange={vi.fn()}
          products={[{ ...initialProducts[0]! }]}
          initialProductId={AUTO_PRODUCT_2_ID}
          initialPackageId={PACKAGE_2B_ID}
          onUploaded={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(linesInput.value).toBe('XBOX-KEY-1234');
    expect(pkgSelect.value).toBe(PACKAGE_2B_ID);
  });

  it('skips incomplete Order ID filter requests until a valid 24-char hex ObjectId is entered', async () => {
    const validOrderId = '507f1f77bcf86cd799439088';
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/catalog/products')) {
        return new Response(JSON.stringify({ items: mockProducts }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/catalog/packages')) {
        return new Response(JSON.stringify({ items: mockPackages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/stock')) {
        return new Response(
          JSON.stringify({ items: mockStockItems, total: 1, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderStockPage(StaffRole.MANAGER);

    // The vault opens on product cards; stock rows load after choosing a product
    fireEvent.click(await screen.findByRole('heading', { name: 'Steam Gift Card' }));
    expect(await screen.findByText('STEAM-****-9911')).toBeInTheDocument();

    const orderIdInput = screen.getByLabelText(/Filter by order ID/i);
    fireEvent.change(orderIdInput, { target: { value: 'ORD-1' } });

    expect(
      await screen.findByText(/Enter full 24-character Order ID to filter/i),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes('orderId=ORD-1')),
    ).toBe(false);

    fireEvent.change(orderIdInput, { target: { value: validOrderId } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes(`orderId=${validOrderId}`)),
      ).toBe(true);
    });
    expect(
      screen.queryByText(/Enter full 24-character Order ID to filter/i),
    ).not.toBeInTheDocument();
  });

  it('handles SecretRevealDialog clipboard rejection safely without unhandled errors', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/stock/${STOCK_ID_1}/reveal`)) {
        return new Response(
          JSON.stringify({ id: STOCK_ID_1, plaintext: 'STEAM-SECRET-9911' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard blocked')) },
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const staff: StaffSession = {
        id: '507f1f77bcf86cd799439011',
        email: 'manager@dsdukan.local',
        name: 'MANAGER',
        role: StaffRole.MANAGER,
        telegramUserId: null,
        operatorAutoRefundCap: null,
        customPermissions: [],
        permissions: getEffectivePermissions(StaffRole.MANAGER),
        isTotpEnabled: false,
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      render(
        <QueryClientProvider client={qc}>
          <AuthContext.Provider
            value={{
              staff,
              isLoading: false,
              refreshMe: vi.fn(),
              setStaffSession: vi.fn(),
              logout: vi.fn(),
            }}
          >
            <SecretRevealDialog
              open
              onOpenChange={vi.fn()}
              item={mockStockItems[0] as never}
            />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('STEAM-SECRET-9911')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
      expect(
        await screen.findByText(/Unable to copy secret to clipboard/i),
      ).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
    }
  });
});
