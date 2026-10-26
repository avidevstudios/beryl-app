import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { KILL_SWITCHES, type KillSwitchKey } from "@/lib/admin/config";

/**
 * Phase A-1: the money area's emergency controls, set from the admin
 * console and enforced by the money services (server/beryva/controls.ts).
 */

// ---------------------------------------------------------------------------
// Kill switches: one row per switch. Pausing is instant; turning a switch
// back on is a four-eyes action.

export interface IKillSwitch extends Document {
  _id: Types.ObjectId;
  key: KillSwitchKey;
  paused: boolean;
  /** What people see while it's paused. */
  message: string;
  changedBy?: Types.ObjectId | null;
  changedAt: Date;
}

const killSwitchSchema = new Schema<IKillSwitch>({
  key: { type: String, enum: KILL_SWITCHES, required: true, unique: true },
  paused: { type: Boolean, required: true },
  message: { type: String, required: true, maxlength: 200 },
  changedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  changedAt: { type: Date, required: true },
});

export const KillSwitch: Model<IKillSwitch> = models.KillSwitch || model<IKillSwitch>("KillSwitch", killSwitchSchema);

// ---------------------------------------------------------------------------
// One person's money controls: frozen (nothing can leave), and limits raised
// above their tier (four-eyes). No row = no freeze and the tier's limits.

export interface ILimitOverride {
  /** Kobo. Each is only used where it's higher than the tier's own limit. */
  perTransfer?: number | null;
  dailyOut?: number | null;
  tradePerOrder?: number | null;
  tradeDaily?: number | null;
  /** The override stops applying after this. */
  until?: Date | null;
}

export interface IMoneyControl extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  frozenAt?: Date | null;
  frozenBy?: Types.ObjectId | null;
  /** Internal: shown to admins only. */
  frozenReason?: string | null;
  limits?: ILimitOverride | null;
  updatedAt: Date;
}

const kobo = { type: Number, default: null, validate: { validator: (v: number | null) => v === null || (Number.isSafeInteger(v) && v > 0), message: "Limits are positive whole kobo." } };

const moneyControlSchema = new Schema<IMoneyControl>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    frozenAt: { type: Date, default: null },
    frozenBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    frozenReason: { type: String, default: null, maxlength: 500 },
    limits: {
      type: new Schema({ perTransfer: kobo, dailyOut: kobo, tradePerOrder: kobo, tradeDaily: kobo, until: { type: Date, default: null } }, { _id: false }),
      default: null,
    },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

export const MoneyControl: Model<IMoneyControl> = models.MoneyControl || model<IMoneyControl>("MoneyControl", moneyControlSchema);
