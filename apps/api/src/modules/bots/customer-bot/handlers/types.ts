import { CategoriesService } from '../../../catalog/categories.service';
import { PackagesService } from '../../../catalog/packages.service';
import { ProductsService } from '../../../catalog/products.service';
import { FulfillmentGroupsService } from '../../order-bots/fulfillment-groups.service';
import { FulfillmentService } from '../../../fulfillment/fulfillment.service';
import { ManualFulfillmentService } from '../../../fulfillment/manual-fulfillment.service';
import { OrdersService } from '../../../orders/orders.service';
import { PaymentsService } from '../../../payments/payments.service';
import { SettingsService } from '../../../settings/settings.service';
import { SupportService } from '../../../support/support.service';
import { UsersService } from '../../../users/users.service';
import { WalletService } from '../../../wallet/wallet.service';

export const CATALOG_PAGE_SIZE = 12;
export const ORDERS_PAGE_SIZE = 5;
export const WALLET_LEDGER_PAGE_SIZE = 5;
export const DEPOSITS_PAGE_SIZE = 5;

export interface RequiredChannelConfig {
  enabled: boolean;
  chatId: string;
  url: string;
  label?: string;
}

export interface CustomerBotHandlerDeps {
  usersService: UsersService;
  walletService: WalletService;
  categoriesService: CategoriesService;
  productsService: ProductsService;
  packagesService: PackagesService;
  ordersService: OrdersService;
  settingsService: SettingsService;
  paymentsService: PaymentsService;
  fulfillmentService?: FulfillmentService;
  manualFulfillmentService?: ManualFulfillmentService;
  fulfillmentGroupsService?: FulfillmentGroupsService;
  supportService?: SupportService;
  requiredChannel?: RequiredChannelConfig;
}
