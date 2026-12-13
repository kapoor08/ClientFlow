import { timestamp } from "drizzle-orm/pg-core";
import { utcTransactionTimestamp } from "../utc-timestamps";

export const createdAt = () => timestamp("created_at").default(utcTransactionTimestamp).notNull();

export const updatedAt = () =>
  timestamp("updated_at")
    .default(utcTransactionTimestamp)
    .$onUpdate(() => new Date())
    .notNull();
