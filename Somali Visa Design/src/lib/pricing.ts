// Single source of truth for processing-speed tiers and fees.
// Option 1 (Standard) and Option 2 (Express) are selectable processing speeds for the
// diaspora quick-apply flow. Option 3 is the separate foreigner (Ajnabi) guided form —
// it keeps its own fee below since it isn't a speed choice.

export type ProcessingSpeed = "standard" | "express";
export type Currency = "gbp" | "usd";

export interface PricingTier {
  option: 1 | 2;
  speed: ProcessingSpeed;
  label: string;
  somaliLabel: string;
  fee: number;
  currency: Currency;
  processingTime: string;
  processingTimeSomali: string;
}

export const PRICING_TIERS: Record<ProcessingSpeed, PricingTier> = {
  standard: {
    option: 1,
    speed: "standard",
    label: "Standard",
    somaliLabel: "Caadi",
    fee: 64,
    currency: "gbp",
    processingTime: "24–72 hours",
    processingTimeSomali: "24–72 saacadood",
  },
  express: {
    option: 2,
    speed: "express",
    label: "Express",
    somaliLabel: "Degdeg",
    fee: 150,
    currency: "usd",
    processingTime: "5–6 hours (during Somalia working hours)",
    processingTimeSomali: "5–6 saacadood (xilliga shaqada Soomaaliya)",
  },
};

// Option 3 — foreigner (Ajnabi) guided-form application. Kept separate because it's a
// distinct form/process, not a processing-speed choice.
export const AJNABI_OPTION = {
  option: 3 as const,
  fee: 148, // + £2 processing fee = £150 at checkout
  currency: "gbp" as Currency,
  processingTime: "5–10 working days",
};

export const CURRENCY_SYMBOL: Record<Currency, string> = { gbp: "£", usd: "$" };

export const formatFee = (fee: number, currency: Currency) =>
  `${CURRENCY_SYMBOL[currency]}${fee}`;

// Flat card-payment processing fee added at checkout. Applies only to GBP-charged
// tiers (Standard, Ajnabi) — the USD Express tier is charged at its stated $150 with
// no processing fee added, per business decision.
export const PAYMENT_PROCESSING_FEE = 2;

export const getCheckoutTotal = (fee: number, currency: Currency) =>
  currency === "gbp" ? fee + PAYMENT_PROCESSING_FEE : fee;

export const formatCheckoutTotal = (fee: number, currency: Currency) =>
  formatFee(getCheckoutTotal(fee, currency), currency);
