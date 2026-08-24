import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AuditLogDocument = HydratedDocument<AuditLog>;

@Schema({ timestamps: true })
export class AuditLog {
  @Prop({ required: true })
  adminId: string;

  @Prop({ required: true })
  adminUsername: string;

  @Prop({ required: true })
  action: string;

  @Prop({ type: String, default: null })
  targetId: string | null;

  @Prop({ type: String, default: null })
  targetName: string | null;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
