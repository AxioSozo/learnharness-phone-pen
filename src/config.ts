/** Settings shared by the backend (authority) and the frontend (display only).
 * Nothing here ever carries the API key: the frontend only learns `hasKey`. */

export const MIN_CAP_MINOR = 10;
/** The plugin never asks for more than RemoteDraw's own default hard limit ($5). */
export const MAX_CAP_MINOR = 500;
/** Suggested cap: one session-hour at $0.25. Only used to prefill the field. */
export const SUGGESTED_CAP_MINOR = 25;

export type Billing = { billing: "free" } | { billing: "wallet"; maxCostMinor: number };

/** What the frontend may see. `devApiBaseUrl` is set only when a developer
 * override is active, so a test setup is never mistaken for the real service. */
export interface PublicState {
  hasKey: boolean;
  billing: "free" | "wallet";
  maxCostMinor: number | null;
  devApiBaseUrl: string | null;
}

export function capError(value: unknown): string | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_CAP_MINOR && value <= MAX_CAP_MINOR
    ? undefined
    : `Set a cap between $${(MIN_CAP_MINOR / 100).toFixed(2)} and $${(MAX_CAP_MINOR / 100).toFixed(2)} per session.`;
}

/** Exactly `{billing:"free"}` or `{billing:"wallet", maxCostMinor}`. Paid sessions without a cap are refused. */
export function parseBilling(value: unknown): Billing {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a billing setting.");
  const input = value as Record<string, unknown>, keys = Object.keys(input).sort().join(",");
  if (input.billing === "free" && keys === "billing") return { billing: "free" };
  if (input.billing === "wallet" && keys === "billing,maxCostMinor") {
    const error = capError(input.maxCostMinor);
    if (error) throw new Error(error);
    return { billing: "wallet", maxCostMinor: input.maxCostMinor as number };
  }
  if (input.billing === "wallet") throw new Error("Paid wallet sessions need a spending cap per session.");
  throw new Error("Expected free sessions only, or paid wallet sessions with a spending cap.");
}

export function apiKeyError(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return "Paste your RemoteDraw API key.";
  if (!value.startsWith("rd_sk_")) return "A RemoteDraw API key starts with rd_sk_.";
  if (/\s/.test(value) || value.length < 12 || value.length > 512) return "That does not look like a complete RemoteDraw API key.";
  return undefined;
}

export function parsePublicState(value: unknown): PublicState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Phone Pen state.");
  const input = value as Record<string, unknown>;
  if (typeof input.hasKey !== "boolean" || (input.billing !== "free" && input.billing !== "wallet") ||
    (input.maxCostMinor !== null && capError(input.maxCostMinor)) ||
    (input.devApiBaseUrl !== null && typeof input.devApiBaseUrl !== "string")) throw new Error("Invalid Phone Pen state.");
  return { hasKey: input.hasKey, billing: input.billing, maxCostMinor: input.maxCostMinor as number | null,
    devApiBaseUrl: input.devApiBaseUrl as string | null };
}

/** The label RemoteDraw sees for one LearnHarness window and session: `lh-`, Phone Pen's version, then random bytes.
 * The version tells releases apart; nothing in it names the learner or the lesson. */
export const surfaceLabel = (version: string, random: Uint8Array): string =>
  `lh-${version.replaceAll(".", "-")}-${[...random].map(byte => byte.toString(16).padStart(2, "0")).join("")}`;

export const dollars = (minor: number): string => `$${(minor / 100).toFixed(2)}`;
