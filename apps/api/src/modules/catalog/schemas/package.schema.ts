import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'packages', timestamps: true })
export class Package {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Product', required: true })
  productId!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null })
  customEmojiId!: string | null;

  @Prop({ type: String, required: true })
  fallbackEmoji!: string;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  price!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  costPrice!: Types.Decimal128;

  @Prop({ type: String, default: null })
  apiPackageCode!: string | null;

  @Prop({ type: String, default: null })
  regionLabel!: string | null;

  @Prop({ type: Number, default: 0 })
  stockCountCached!: number;

  @Prop({ type: Number, default: 1 })
  minQuantity!: number;

  @Prop({ type: Number, default: 1 })
  maxQuantity!: number;

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;

  @Prop({ type: Number, default: 0 })
  sortOrder!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export type PackageDocument = HydratedDocument<Package>;
export const PackageSchema = SchemaFactory.createForClass(Package);

PackageSchema.index({ productId: 1, isActive: 1, sortOrder: 1 });
