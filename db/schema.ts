import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable(
  "rooms",
  {
    code: text("code").primaryKey(),
    host: text("host").notNull(),
    guest: text("guest"),
    game: text("game").notNull(),
    version: integer("version").notNull().default(0),
    expires: integer("expires").notNull(),
  },
  (table) => [index("rooms_expiry").on(table.expires)],
);
