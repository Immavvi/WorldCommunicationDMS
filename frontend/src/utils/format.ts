/** Quantity as entered in the LOA: no padding zeros, at most three decimals (9, 72.49, 1,400). */
export const formatQuantity = (value?: string | number | null) =>
  Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
