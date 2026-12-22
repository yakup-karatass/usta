export function total(prices) {
  const sum = prices.reduce((a, b) => a + b, 0);
  return sum >= 100 ? Math.round(sum * 0.9 * 100) / 100 : sum;
}
