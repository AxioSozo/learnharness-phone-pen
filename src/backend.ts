import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { createSessionHandler, type SessionGrant } from "@remotedraw/server";
import { apiKeyError, parseBilling, type Billing, type PublicState } from "./config.ts";
import { describeProblem, type Problem } from "./messages.ts";

/** The only place the API key exists outside `credentials.json`. It is read
 * per session request, sent to RemoteDraw as a bearer token, and never
 * returned, emitted or logged. This module does not log at all. */

export type SessionResult =
  | { ok: true; grant: SessionGrant }
  | { ok: true; ended: boolean }
  | { ok: false; problem: Problem };

interface Stored { version: 1; billing: "free" | "wallet"; maxCostMinor?: number; subjectId?: string; devApiBaseUrl?: string }

export interface BackendOptions {
  /** Defaults to `process.env`. `REMOTEDRAW_API_BASE_URL` overrides the service address for development. */
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
}

const SETTINGS_KEYS = new Set(["version", "billing", "maxCostMinor", "subjectId", "devApiBaseUrl"]);

function parseStored(value: unknown): Stored {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Phone Pen settings.");
  const input = value as Record<string, unknown>;
  // A newer or foreign format is refused rather than rewritten.
  if (input.version !== 1 || Object.keys(input).some(key => !SETTINGS_KEYS.has(key))) throw new Error("Phone Pen settings were written by a version this build does not understand.");
  if (input.billing !== "free" && input.billing !== "wallet") throw new Error("Invalid Phone Pen settings.");
  // A cap may be remembered while free-only is selected; wallet mode always requires one.
  if (input.billing === "wallet" || input.maxCostMinor !== undefined) parseBilling({ billing: "wallet", maxCostMinor: input.maxCostMinor });
  if (input.subjectId !== undefined && (typeof input.subjectId !== "string" || !/^[A-Za-z0-9_-]{8,160}$/.test(input.subjectId))) throw new Error("Invalid Phone Pen settings.");
  if (input.devApiBaseUrl !== undefined && typeof input.devApiBaseUrl !== "string") throw new Error("Invalid Phone Pen settings.");
  return { version: 1, billing: input.billing,
    ...(typeof input.maxCostMinor === "number" ? { maxCostMinor: input.maxCostMinor } : {}),
    ...(input.subjectId === undefined ? {} : { subjectId: input.subjectId as string }),
    ...(input.devApiBaseUrl === undefined ? {} : { devApiBaseUrl: input.devApiBaseUrl as string }) };
}

function parseSessionRequest(value: unknown): { action: "create"; surface: string } | { action: "end"; surface: string; sessionId: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a session request.");
  const input = value as Record<string, unknown>;
  if (typeof input.surface !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(input.surface)) throw new Error("Expected a valid surface.");
  if (input.action === "create" && Object.keys(input).length === 2) return { action: "create", surface: input.surface };
  if (input.action === "end" && Object.keys(input).length === 3 && typeof input.sessionId === "string" &&
    input.sessionId.length > 0 && input.sessionId.length <= 160 && !/\s/.test(input.sessionId))
    return { action: "end", surface: input.surface, sessionId: input.sessionId };
  throw new Error("Expected a create or end session request.");
}

export function activate(ctx: PluginBackendContext, options: BackendOptions = {}): () => void {
  const settingsFile = path.join(ctx.dataDirectory, "settings.json");
  const credentialsFile = path.join(ctx.dataDirectory, "credentials.json");
  const env = options.env ?? process.env;

  let stored: Stored;
  try { stored = parseStored(JSON.parse(fs.readFileSync(settingsFile, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    stored = { version: 1, billing: "free" };
  }

  let disposed = false;
  const assertActive = () => { if (disposed || ctx.signal.aborted) throw new Error("Phone Pen is disabled."); };

  /** `.{name}-{uuid}.tmp` is the atomic-write name the host's file guard also hides for credentials.json. */
  function writeAtomic(file: string, value: unknown): void {
    fs.mkdirSync(ctx.dataDirectory, { recursive: true });
    const temporary = path.join(ctx.dataDirectory, `.${path.basename(file)}-${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function readKey(): string | undefined {
    let value: unknown;
    try { value = JSON.parse(fs.readFileSync(credentialsFile, "utf8")); } catch { return undefined; }
    const key = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).apiKey : undefined;
    return apiKeyError(key) ? undefined : key as string;
  }
  function devApiBaseUrl(): string | undefined {
    const fromEnv = env.REMOTEDRAW_API_BASE_URL?.trim();
    return fromEnv || stored.devApiBaseUrl?.trim() || undefined;
  }
  function publicState(): PublicState {
    return { hasKey: readKey() !== undefined, billing: stored.billing,
      maxCostMinor: stored.maxCostMinor ?? null, devApiBaseUrl: devApiBaseUrl() ?? null };
  }
  function changed(): PublicState {
    const state = publicState();
    ctx.events.emit("state-changed", state);
    return state;
  }
  const redact = (text: string, key: string) => text.replaceAll(key, "[redacted]").replace(/rd_sk_[^\s"'<>]+/g, "[redacted]");

  async function session(input: unknown): Promise<SessionResult> {
    assertActive();
    const request = parseSessionRequest(input);
    const apiKey = readKey();
    if (!apiKey) return { ok: false, problem: describeProblem("no_api_key", stored.billing) };
    if (!stored.subjectId) {
      // A random install identity: RemoteDraw needs a stable subject, not who the learner is.
      stored = { ...stored, subjectId: randomUUID() };
      writeAtomic(settingsFile, stored);
    }
    const billing: Billing = stored.billing === "wallet" && stored.maxCostMinor !== undefined
      ? { billing: "wallet", maxCostMinor: stored.maxCostMinor } : { billing: "free" };
    const subject = { userId: stored.subjectId! };
    let handle: (request: Request) => Promise<Response>;
    try {
      const baseUrl = devApiBaseUrl();
      handle = createSessionHandler({
        apiKey,
        ...(baseUrl ? { baseUrl } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
        // The host only routes this plugin's own frontend here; there is no remote caller to verify.
        authenticate: () => subject,
        session: billing.billing === "wallet"
          ? { billingMode: "wallet", maxCostMinor: billing.maxCostMinor }
          : { billingMode: "free" },
      });
    } catch { return { ok: false, problem: describeProblem("bad_api_base", billing.billing) }; }

    let status: number, body: unknown;
    try {
      const response = await handle(new Request("http://phone-pen.invalid/session", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      }));
      status = response.status; body = await response.json();
    } catch { return { ok: false, problem: describeProblem("network_error", billing.billing) }; }
    assertActive();

    if (status >= 200 && status < 300 && body && typeof body === "object") {
      if (request.action === "end") return { ok: true, ended: (body as { ended?: unknown }).ended === true };
      // The handler already validated the grant and never includes the API key; check once more before it leaves.
      if (JSON.stringify(body).includes(apiKey)) return { ok: false, problem: describeProblem("upstream_unavailable", billing.billing) };
      return { ok: true, grant: body as SessionGrant };
    }
    const error = body && typeof body === "object" ? (body as { error?: { code?: unknown; message?: unknown } }).error : undefined;
    const code = typeof error?.code === "string" ? redact(error.code, apiKey) : `http_${status}`;
    // The service's wording only picks the plain message; it is never passed on.
    return { ok: false, problem: describeProblem(code, billing.billing, typeof error?.message === "string" ? error.message : undefined) };
  }

  const off = [
    ctx.handle("get-state", () => { assertActive(); return publicState(); }),
    ctx.handle("set-api-key", input => {
      assertActive();
      const key = input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length === 1
        ? (input as Record<string, unknown>).apiKey : undefined;
      const error = apiKeyError(key);
      if (error) throw new Error(error);
      writeAtomic(credentialsFile, { version: 1, apiKey: key });
      return changed();
    }),
    ctx.handle("clear-api-key", () => {
      assertActive();
      fs.rmSync(credentialsFile, { force: true });
      return changed();
    }),
    ctx.handle("set-billing", input => {
      assertActive();
      const billing = parseBilling(input);
      // Keep the last cap when switching back to free, so re-enabling paid sessions shows it again.
      const next: Stored = billing.billing === "wallet"
        ? { ...stored, billing: "wallet", maxCostMinor: billing.maxCostMinor } : { ...stored, billing: "free" };
      if (next.billing === stored.billing && next.maxCostMinor === stored.maxCostMinor) return publicState();
      writeAtomic(settingsFile, next);
      stored = next;
      return changed();
    }),
    ctx.handle("session", session),
  ];
  return () => {
    if (disposed) return;
    disposed = true;
    for (const unregister of off) unregister();
  };
}
