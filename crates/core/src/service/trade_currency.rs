use poe2_contracts::{CurrencyRates, TradePrice};

fn positive_env(name: &str) -> Option<f64> {
    let raw = std::env::var(name).ok()?;
    let val = raw.trim().parse::<f64>().ok()?;
    (val.is_finite() && val > 0.0).then_some(val)
}

pub fn currency_rates_from_env() -> CurrencyRates {
    CurrencyRates {
        exalted_per_divine: positive_env("POE2_EXALTED_PER_DIVINE"),
        chaos_per_divine: positive_env("POE2_CHAOS_PER_DIVINE"),
    }
}

pub fn merge_currency_rates(base: &CurrencyRates, overrides: Option<&CurrencyRates>) -> CurrencyRates {
    let Some(ov) = overrides else {
        return base.clone();
    };
    CurrencyRates {
        exalted_per_divine: ov.exalted_per_divine.or(base.exalted_per_divine),
        chaos_per_divine: ov.chaos_per_divine.or(base.chaos_per_divine),
    }
}

pub fn price_in_divines(price: Option<&TradePrice>, rates: &CurrencyRates) -> Option<f64> {
    let price = price?;
    if !price.amount.is_finite() || price.amount < 0.0 {
        return None;
    }
    let currency = price.currency.to_lowercase();
    if currency == "divine" || currency == "神圣石" {
        return Some(price.amount);
    }
    let rate = if currency == "exalted" || currency == "崇高石" {
        rates.exalted_per_divine
    } else if currency == "chaos" || currency == "混沌石" {
        rates.chaos_per_divine
    } else {
        None
    }?;
    (rate.is_finite() && rate > 0.0).then_some(price.amount / rate)
}
