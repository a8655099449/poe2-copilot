import type { CurrencyRates, TradePrice } from "@poe2-copilot/contracts";

function positiveEnv(name: string): number | undefined {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function currencyRatesFromEnv(): CurrencyRates {
  return {
    exaltedPerDivine: positiveEnv("POE2_EXALTED_PER_DIVINE"),
    chaosPerDivine: positiveEnv("POE2_CHAOS_PER_DIVINE"),
  };
}

export function priceInDivines(price: TradePrice | null, rates: CurrencyRates): number | null {
  if (!price || !Number.isFinite(price.amount) || price.amount < 0) return null;
  const currency = price.currency.toLowerCase();
  if (currency === "divine" || currency === "神圣石") return price.amount;
  const rate = ["exalted", "崇高石"].includes(currency)
    ? rates.exaltedPerDivine
    : ["chaos", "混沌石"].includes(currency)
      ? rates.chaosPerDivine
      : undefined;
  return rate !== undefined && Number.isFinite(rate) && rate > 0 ? price.amount / rate : null;
}
