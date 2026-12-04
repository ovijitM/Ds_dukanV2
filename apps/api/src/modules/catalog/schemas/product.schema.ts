import { FulfillmentMode, InputSchemaFieldDto, ProductType } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export interface ApiProviderConfigDoc {
  providerKey: string;
  externalProductId: string;
  region?: string;
  supportsNicknameCheck: boolean;
}

@Schema({ collection: 'products', timestamps: true })
export class Product {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Category', required: true })
  categoryId!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, lowercase: true, trim: true })
  slug!: string;

  @Prop({ type: String, default: null })
  customEmojiId!: string | null;

  @Prop({ type: String, required: true })
  fallbackEmoji!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, enum: Object.values(ProductType), required: true })
  productType!: ProductType;

  @Prop({ type: String, enum: Object.values(FulfillmentMode), required: true })
  fulfillmentMode!: FulfillmentMode;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  fulfillmentGroupId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  apiProviderConfig!: ApiProviderConfigDoc | null;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  inputSchema!: InputSchemaFieldDto[];

  @Prop({ type: Boolean, default: true })
  referralCommissionEnabled!: boolean;

  @Prop({ type: Boolean, default: true })
  autoRefundOnApiReject!: boolean;

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;

  @Prop({ type: Number, default: 0 })
  sortOrder!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export type ProductDocument = HydratedDocument<Product>;
export const ProductSchema = SchemaFactory.createForClass(Product);

ProductSchema.index({ slug: 1 }, { unique: true });
ProductSchema.index({ categoryId: 1, isActive: 1, sortOrder: 1 });
ProductSchema.index({ fulfillmentMode: 1 });
