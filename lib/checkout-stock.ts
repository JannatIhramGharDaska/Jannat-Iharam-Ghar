import { Prisma } from '@prisma/client';
import { CheckoutError } from './checkout-errors';

type Reservation = { id: string; variant: boolean; quantity: number };

export async function reserveCheckoutStock(tx: Prisma.TransactionClient, stock: ReadonlyMap<string, Reservation>) {
  const reservations = [...stock.values()];
  for (const variant of [false, true]) {
    const rows = reservations.filter((row) => row.variant === variant);
    if (!rows.length) continue;

    const table = variant ? Prisma.sql`"Variant"` : Prisma.sql`"Product"`;
    const available = variant ? Prisma.sql`inventory.active` : Prisma.sql`NOT inventory."isArchived"`;
    const timestamp = variant ? Prisma.empty : Prisma.sql`, "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'`;
    const values = Prisma.join(rows.map(({ id, quantity }) => Prisma.sql`(${id}, ${quantity}::integer)`));
    // Lock in ID order so carts with the same rows take the same locks regardless of cart order.
    const count = await tx.$executeRaw`
      WITH requested(id, quantity) AS (VALUES ${values}),
      reserved AS MATERIALIZED (
        SELECT inventory.id, requested.quantity
        FROM ${table} AS inventory JOIN requested ON requested.id = inventory.id
        WHERE ${available} AND inventory.stock >= requested.quantity
        ORDER BY inventory.id FOR UPDATE OF inventory
      )
      UPDATE ${table} AS inventory
      SET stock = inventory.stock - reserved.quantity ${timestamp}
      FROM reserved WHERE inventory.id = reserved.id
    `;
    if (count !== rows.length) throw new CheckoutError('Insufficient stock. Please refresh your cart.');
  }
}
