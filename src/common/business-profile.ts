import {
  BusinessCapabilityKey,
  BusinessType,
  CountryCode,
} from "@prisma/client";

/**
 * Country defaults used when onboarding a business. One country and one
 * currency per business for v1; staff language is a user preference added in
 * the localization phase, not a country switch.
 */
export interface CountryProfile {
  country: CountryCode;
  name: string;
  currency: string;
  timezone: string;
  locale: string;
  /** What the line tax is called on receipts/config screens. */
  taxLabel: string;
  /** What the registration number is called on receipts. */
  taxIdLabel: string;
  /** Currencies with no minor unit (JPY), for receipt formatting later. */
  zeroDecimalCurrency: boolean;
}

export const COUNTRY_PROFILES: Record<CountryCode, CountryProfile> = {
  [CountryCode.NP]: {
    country: CountryCode.NP,
    name: "Nepal",
    currency: "NPR",
    timezone: "Asia/Kathmandu",
    locale: "en-NP",
    taxLabel: "VAT",
    taxIdLabel: "PAN/VAT",
    zeroDecimalCurrency: false,
  },
  [CountryCode.JP]: {
    country: CountryCode.JP,
    name: "Japan",
    currency: "JPY",
    timezone: "Asia/Tokyo",
    locale: "ja-JP",
    taxLabel: "Consumption Tax",
    taxIdLabel: "Invoice Registration Number",
    zeroDecimalCurrency: true,
  },
};

export function countryProfile(country: CountryCode): CountryProfile {
  return COUNTRY_PROFILES[country];
}

/** Capabilities a new business starts with, by vertical. */
export function defaultCapabilitiesFor(
  type: BusinessType,
): BusinessCapabilityKey[] {
  if (type !== BusinessType.RESTAURANT) return [];
  return [
    BusinessCapabilityKey.DIGITAL_MENU,
    BusinessCapabilityKey.TABLE_SERVICE,
    BusinessCapabilityKey.KITCHEN_DISPLAY,
    BusinessCapabilityKey.RECIPE_STOCK,
    BusinessCapabilityKey.SPLIT_BILLS,
  ];
}

/** Rows ready for `createMany`/`createManyAndReturn`. */
export function defaultCapabilityRows(type: BusinessType) {
  return defaultCapabilitiesFor(type).map((key) => ({ key, enabled: true }));
}

export interface BusinessSettingsSource {
  currency: string;
  timezone: string;
  taxEnabled: boolean;
  taxInclusive: boolean;
  showTaxIdOnBill: boolean;
  country: CountryCode | null;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
}

export interface StoreSettingsOverrides {
  currency?: string | null;
  timezone?: string | null;
  taxEnabled?: boolean | null;
  taxInclusive?: boolean | null;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  receiptShowTaxId?: boolean | null;
}

export interface ResolvedStoreSettings {
  country: CountryCode | null;
  currency: string;
  timezone: string;
  locale: string;
  taxEnabled: boolean;
  taxInclusive: boolean;
  receiptHeader: string | null;
  receiptFooter: string | null;
  receiptShowTaxId: boolean;
}

/**
 * A branch inherits every setting from its business unless it has its own
 * value. `null` on a store column means inherit, which keeps "unset" distinct
 * from a deliberately empty receipt header (`''`).
 */
export function resolveStoreSettings(
  business: BusinessSettingsSource,
  store?: StoreSettingsOverrides | null,
): ResolvedStoreSettings {
  return {
    country: business.country,
    currency: store?.currency ?? business.currency,
    timezone: store?.timezone ?? business.timezone,
    locale: business.country ? countryProfile(business.country).locale : "en",
    taxEnabled: store?.taxEnabled ?? business.taxEnabled,
    taxInclusive: store?.taxInclusive ?? business.taxInclusive,
    receiptHeader: store?.receiptHeader ?? business.receiptHeader ?? null,
    receiptFooter: store?.receiptFooter ?? business.receiptFooter ?? null,
    receiptShowTaxId: store?.receiptShowTaxId ?? business.showTaxIdOnBill,
  };
}
