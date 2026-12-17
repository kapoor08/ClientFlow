/** Verify the destination catalog against the application's advertised amounts. */
export function validateStripePlanMapping(plan, product, monthly, yearly) {
  if (!product || product.deleted || !product.active || !/^prod_[A-Za-z0-9_]+$/.test(product.id))
    throw new Error("Choose an active Stripe product.");
  if (product.metadata?.planCode && product.metadata.planCode !== plan.code)
    throw new Error("The product's planCode metadata does not match the selected plan.");
  for (const [price, amount, interval] of [
    [monthly, plan.monthly_price_cents, "month"],
    [yearly, plan.yearly_price_cents, "year"],
  ]) {
    if (amount == null || amount <= 0) {
      if (price) throw new Error("Do not supply a price for an unpriced billing interval.");
      continue;
    }
    if (
      !price ||
      !price.active ||
      price.type !== "recurring" ||
      !/^price_[A-Za-z0-9_]+$/.test(price.id) ||
      (typeof price.product === "string" ? price.product : price.product?.id) !== product.id ||
      price.currency !== (plan.currency_code ?? "USD").toLowerCase() ||
      price.unit_amount !== amount ||
      price.billing_scheme !== "per_unit" ||
      price.recurring?.interval !== interval ||
      price.recurring?.interval_count !== 1 ||
      price.livemode !== product.livemode
    )
      throw new Error(
        "Each price must match the product, currency, amount and monthly/yearly interval stored in ClientFlow.",
      );
  }
}
