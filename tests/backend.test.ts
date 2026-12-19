import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { activate, type BackendOptions, type SessionResult } from "../src/backend.ts";
import type { PublicState } from "../src/config.ts";
import { STUB_KEY, startStub, type Stub } from "./stub.ts";

let stub: Stub;
before(async () => { stub = await startStub(); });
after(async () => { await stub.close(); });

/** Every test request must stay on the loopback stub; anything else fails the test. */
function loopbackOnly(seen: string[] = []): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    seen.push(url);
    if (!url.startsWith(stub.origin + "/")) throw new Error(`Test tried to leave the stub: ${url}`);
    return fetch(input, init);
  };
}

function fixture(overrides: BackendOptions = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phone-pen-test-"));
  const directory = path.join(root, "data"), controller = new AbortController();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const events: { topic: string; data: unknown }[] = [], urls: string[] = [];
  const ctx = { dataDirectory: directory, signal: controller.signal,
    handle(name: string, handler: (input: unknown) => unknown) { handlers.set(name, handler); return () => { handlers.delete(name); }; },
    events: { emit(topic: string, data: unknown) { events.push({ topic, data }); } },
  } as unknown as PluginBackendContext;
  const options: BackendOptions = { env: { REMOTEDRAW_API_BASE_URL: stub.origin }, fetch: loopbackOnly(urls), ...overrides };
  let off: (() => void) | undefined;
  const call = (name: string, input?: unknown) => handlers.get(name)!(input);
  return { directory, events, handlers, controller, urls,
    settingsFile: path.join(directory, "settings.json"), credentialsFile: path.join(directory, "credentials.json"),
    start() { off = activate(ctx, options); },
    call,
    state: () => call("get-state") as PublicState,
    session: (input: unknown = { action: "create", surface: "lh-test" }) => call("session", input) as Promise<SessionResult>,
    stop() { off?.(); },
    close() { off?.(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}
const requestsFrom = (index: number) => stub.requests.slice(index);

it("starts with no key, free sessions only, and writes nothing", () => {
  const f = fixture(); try {
    f.start();
    assert.deepEqual(f.state(), { hasKey: false, billing: "free", maxCostMinor: null, devApiBaseUrl: stub.origin });
    assert.equal(fs.existsSync(f.directory), false); assert.deepEqual(f.events, []);
  } finally { f.close(); }
});

it("reports no developer override unless one is set", () => {
  const f = fixture({ env: {} }); try { f.start(); assert.equal(f.state().devApiBaseUrl, null); } finally { f.close(); }
});

it("saves the key in credentials.json only and never returns or emits it", () => {
  const f = fixture(); try {
    f.start();
    const result = f.call("set-api-key", { apiKey: STUB_KEY });
    assert.deepEqual(result, { hasKey: true, billing: "free", maxCostMinor: null, devApiBaseUrl: stub.origin });
    assert.deepEqual(JSON.parse(fs.readFileSync(f.credentialsFile, "utf8")), { version: 1, apiKey: STUB_KEY });
    assert.deepEqual(fs.readdirSync(f.directory), ["credentials.json"], "no temporary or second copy is left behind");
    if (process.platform !== "win32") assert.equal(fs.statSync(f.credentialsFile).mode & 0o777, 0o600);
    assert.deepEqual(f.events, [{ topic: "state-changed", data: result }]);
    assert.equal(JSON.stringify([result, f.events, f.state()]).includes("rd_sk_"), false);
    f.stop(); f.start();
    assert.equal(f.state().hasKey, true, "the key is read again after a restart");
  } finally { f.close(); }
});

it("refuses things that are not a RemoteDraw key without writing", () => {
  const f = fixture(); try {
    f.start();
    for (const input of [null, {}, { apiKey: "" }, { apiKey: "sk-live-123456789012" }, { apiKey: "rd_sk_short" }, { apiKey: "rd_sk_with space 1234" },
      { apiKey: 42 }, { apiKey: STUB_KEY, extra: true }, { key: STUB_KEY }, "rd_sk_" + "x".repeat(600)])
      assert.throws(() => f.call("set-api-key", input));
    assert.equal(fs.existsSync(f.directory), false); assert.equal(f.events.length, 0); assert.equal(f.state().hasKey, false);
  } finally { f.close(); }
});

it("removes the key file on request", () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    assert.equal((f.call("clear-api-key") as PublicState).hasKey, false);
    assert.equal(fs.existsSync(f.credentialsFile), false);
    assert.equal((f.call("clear-api-key") as PublicState).hasKey, false, "removing twice is harmless");
  } finally { f.close(); }
});

it("allows paid sessions only together with a cap inside the allowed range", () => {
  const f = fixture(); try {
    f.start();
    for (const input of [null, {}, { billing: "wallet" }, { billing: "wallet", maxCostMinor: 9 }, { billing: "wallet", maxCostMinor: 501 },
      { billing: "wallet", maxCostMinor: 25.5 }, { billing: "wallet", maxCostMinor: "25" }, { billing: "wallet", maxCostMinor: null },
      { billing: "free", maxCostMinor: 25 }, { billing: "paid", maxCostMinor: 25 }, { billing: "wallet", maxCostMinor: 25, extra: 1 }])
      assert.throws(() => f.call("set-billing", input));
    assert.equal(fs.existsSync(f.directory), false); assert.equal(f.events.length, 0);
    const paid = f.call("set-billing", { billing: "wallet", maxCostMinor: 25 });
    assert.deepEqual(paid, { hasKey: false, billing: "wallet", maxCostMinor: 25, devApiBaseUrl: stub.origin });
    assert.deepEqual(JSON.parse(fs.readFileSync(f.settingsFile, "utf8")), { version: 1, billing: "wallet", maxCostMinor: 25 });
    assert.deepEqual(f.call("set-billing", { billing: "wallet", maxCostMinor: 25 }), paid);
    assert.equal(f.events.length, 1, "an unchanged setting is not announced again");
    const free = f.call("set-billing", { billing: "free" }) as PublicState;
    assert.equal(free.billing, "free"); assert.equal(free.maxCostMinor, 25, "the last cap is remembered for next time");
    f.stop(); f.start(); assert.deepEqual(f.state(), free);
  } finally { f.close(); }
});

it("asks RemoteDraw for a free session with the saved key and returns a grant without the key", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    const from = stub.requests.length, result = await f.session({ action: "create", surface: "lh-abc123" });
    assert.ok(result.ok && "grant" in result);
    assert.match(result.grant.sessionId, /^stub_session_\d+$/);
    assert.match(result.grant.receiverToken, /^rd_recv_/);
    assert.match(result.grant.joinUrl, /^https:\/\/phone\.remotedraw\.invalid\//);
    assert.equal(result.grant.apiBaseUrl, stub.origin); assert.equal(result.grant.owned, true);
    assert.equal(JSON.stringify(result).includes("rd_sk_"), false);
    const [request, ...rest] = requestsFrom(from);
    assert.equal(rest.length, 0); assert.equal(request!.path, "/v1/sessions"); assert.equal(request!.method, "POST");
    assert.equal(request!.authorization, `Bearer ${STUB_KEY}`);
    const body = request!.body as Record<string, unknown>;
    assert.equal(body.billingMode, "free"); assert.equal("maxCostMinor" in body, false);
    assert.equal(body.workflow, "capture"); assert.deepEqual(body.receiverLease, { timeoutMs: 120_000 });
    const subject = body.subject as { userId: string; surface: string };
    assert.equal(subject.surface, "lh-abc123"); assert.match(subject.userId, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.parse(fs.readFileSync(f.settingsFile, "utf8")).subjectId, subject.userId, "the random install identity is kept");
    assert.equal(fs.readFileSync(f.settingsFile, "utf8").includes("rd_sk_"), false);
    await f.session();
    assert.equal((requestsFrom(from)[1]!.body as { subject: { userId: string } }).subject.userId, subject.userId);
  } finally { f.close(); }
});

it("sends the cap with a paid session and never a paid session in free mode", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY }); f.call("set-billing", { billing: "wallet", maxCostMinor: 150 });
    let from = stub.requests.length; assert.ok((await f.session()).ok);
    let body = requestsFrom(from)[0]!.body as Record<string, unknown>;
    assert.equal(body.billingMode, "wallet"); assert.equal(body.maxCostMinor, 150);
    f.call("set-billing", { billing: "free" });
    from = stub.requests.length; assert.ok((await f.session()).ok);
    body = requestsFrom(from)[0]!.body as Record<string, unknown>;
    assert.equal(body.billingMode, "free"); assert.equal("maxCostMinor" in body, false, "a remembered cap is not sent for a free session");
  } finally { f.close(); }
});

it("ends a session through the API", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    const from = stub.requests.length;
    assert.deepEqual(await f.session({ action: "end", surface: "lh-test", sessionId: "stub_session_1" }), { ok: true, ended: true });
    const request = requestsFrom(from)[0]!;
    assert.equal(request.path, "/v1/sessions/end"); assert.equal((request.body as { sessionId: string }).sessionId, "stub_session_1");
  } finally { f.close(); }
});

it("rejects malformed session requests before anything is sent", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    const from = stub.requests.length;
    for (const input of [null, {}, { action: "create" }, { action: "create", surface: "" }, { action: "create", surface: "has space" },
      { action: "create", surface: "x".repeat(81) }, { action: "create", surface: "ok", apiKey: "x" }, { action: "end", surface: "ok" },
      { action: "delete", surface: "ok" }, { action: "create", surface: "ok", sessionId: "s" }])
      await assert.rejects(async () => f.session(input));
    assert.equal(requestsFrom(from).length, 0);
  } finally { f.close(); }
});

it("explains a missing key without calling RemoteDraw", async () => {
  const f = fixture(); try {
    f.start();
    const from = stub.requests.length, result = await f.session();
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "no_api_key"); assert.equal(result.problem.fix, "settings");
    assert.match(result.problem.message, /API key/); assert.equal(requestsFrom(from).length, 0);
    assert.equal(fs.existsSync(f.directory), false, "nothing is created while there is no key");
  } finally { f.close(); }
});

const refusals: [number, string, "free" | "wallet", string, RegExp][] = [
  [401, "invalid_api_key", "free", "settings", /did not accept this API key/],
  [403, "insufficient_scope", "free", "settings", /not allowed to start sessions/],
  [409, "included_capacity_exhausted", "free", "settings", /used this month's free RemoteDraw sessions \(10 per month\)/],
  [402, "wallet_balance_exhausted", "wallet", "settings", /wallet is empty.*Top it up/],
  [402, "billing_not_configured", "wallet", "settings", /need a RemoteDraw wallet/],
  [402, "billing_limit_reached", "wallet", "settings", /spending cap/],
  [429, "too_many_requests", "free", "retry", /Wait a minute/],
  [429, "session_policy_exceeded", "free", "retry", /Wait a minute/],
  [409, "subject_session_conflict", "free", "retry", /still open/],
  [418, "something_new", "free", "retry", /could not start a phone session \(something_new\)/],
];
for (const [status, code, billing, fix, wording] of refusals) it(`puts ${status} ${code} into plain words`, async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    if (billing === "wallet") f.call("set-billing", { billing: "wallet", maxCostMinor: 25 });
    // The upstream message deliberately echoes a key: nothing of it may come back.
    stub.failNext({ status, body: { error: { code, message: `Server words with ${STUB_KEY} and rd_sk_other_secret_value` } } });
    const result = await f.session();
    assert.ok(!result.ok);
    assert.equal(result.problem.code, code); assert.equal(result.problem.fix, fix); assert.match(result.problem.message, wording);
    assert.equal(JSON.stringify(result).includes("rd_sk_"), false); assert.equal(result.problem.message.includes("Server words"), false);
  } finally { f.close(); }
});

// RemoteDraw's sandbox (main, 17 Dec 2026) answers every free-tier limit with 402 billing_limit_reached;
// only its wording tells them apart. These are its literal messages.
const freeLimits: [string, string, RegExp][] = [
  ["Free Standard: one included session can be active at a time. No wallet funds were charged.", "retry", /Another free phone session is still open.*one at a time/],
  ["Free Standard: the 10 included sessions for this UTC calendar month have been used. No wallet funds were charged.", "settings", /used this month's free RemoteDraw sessions \(10 per month\)/],
  ["Free Standard: this included session has ended. Start another free session or explicitly choose wallet billing. No wallet funds were charged.", "retry", /free phone session reached its limit/],
  ["Some wording this build has never seen.", "settings", /free tier stopped this phone session/],
];
for (const [upstream, fix, wording] of freeLimits) it(`explains a free-tier limit without talking about a spending cap: ${upstream.slice(15, 60)}`, async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    stub.failNext({ status: 402, body: { error: { code: "billing_limit_reached", message: `${upstream} ${STUB_KEY}` } } });
    const result = await f.session();
    assert.ok(!result.ok);
    assert.equal(result.problem.code, "billing_limit_reached"); assert.equal(result.problem.fix, fix); assert.match(result.problem.message, wording);
    assert.doesNotMatch(result.problem.message, /spending cap|Free Standard|wallet funds/, "free sessions have no cap, and the service's wording is never shown");
    assert.equal(JSON.stringify(result).includes("rd_sk_"), false);
  } finally { f.close(); }
});

it("treats a wrong saved key as a key problem", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: "rd_sk_test_this_key_is_not_the_stubs" });
    const result = await f.session();
    assert.ok(!result.ok); assert.equal(result.problem.code, "invalid_api_key"); assert.equal(JSON.stringify(result).includes("rd_sk_"), false);
  } finally { f.close(); }
});

it("explains server trouble and an unreachable service as a connection problem", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    stub.failNext({ status: 503, body: { error: { code: "temporarily_unavailable", message: "Down." } } });
    const down = await f.session();
    assert.ok(!down.ok); assert.equal(down.problem.code, "upstream_unavailable"); assert.equal(down.problem.fix, "retry");
    assert.match(down.problem.message, /Could not reach RemoteDraw.*internet connection/);
    stub.failNext({ status: 201, body: { session: { id: "x" }, receiverToken: "not-a-receiver-token", joinUrl: "https://phone.remotedraw.invalid/j/x" } });
    const malformed = await f.session();
    assert.ok(!malformed.ok); assert.equal(malformed.problem.code, "upstream_unavailable", "a grant that fails validation is never passed on");
  } finally { f.close(); }
  // Nothing listens on this loopback port: the request fails at the network level.
  const closed = await startStub(); const dead = closed.origin; await closed.close();
  const g = fixture({ env: { REMOTEDRAW_API_BASE_URL: dead }, fetch: fetch }); try {
    g.start(); g.call("set-api-key", { apiKey: STUB_KEY });
    const result = await g.session();
    assert.ok(!result.ok); assert.equal(result.problem.code, "upstream_unavailable"); assert.match(result.problem.message, /Could not reach RemoteDraw/);
  } finally { g.close(); }
});

it("uses the real service address by default and the override when set (no network in this test)", async () => {
  const seen: string[] = [];
  const offline: typeof fetch = async input => {
    seen.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return Response.json({ error: { code: "invalid_api_key", message: "offline test" } }, { status: 401 });
  };
  const byDefault = fixture({ env: {}, fetch: offline }); try {
    byDefault.start(); byDefault.call("set-api-key", { apiKey: STUB_KEY }); await byDefault.session();
  } finally { byDefault.close(); }
  const fromEnv = fixture({ env: { REMOTEDRAW_API_BASE_URL: "http://127.0.0.1:59999" }, fetch: offline }); try {
    fromEnv.start(); fromEnv.call("set-api-key", { apiKey: STUB_KEY }); await fromEnv.session();
  } finally { fromEnv.close(); }
  const fromFile = fixture({ env: {}, fetch: offline }); try {
    fs.mkdirSync(fromFile.directory); fs.writeFileSync(fromFile.settingsFile, JSON.stringify({ version: 1, billing: "free", devApiBaseUrl: "http://localhost:58888" }));
    fromFile.start(); fromFile.call("set-api-key", { apiKey: STUB_KEY });
    assert.equal(fromFile.state().devApiBaseUrl, "http://localhost:58888"); await fromFile.session();
  } finally { fromFile.close(); }
  assert.deepEqual(seen, ["https://api.remotedraw.com/v1/sessions", "http://127.0.0.1:59999/v1/sessions", "http://localhost:58888/v1/sessions"]);
});

it("refuses an override that could send the key over plain http to another machine", async () => {
  for (const override of ["http://example.com", "ftp://127.0.0.1", "https://api.example.com/path", "not a url"]) {
    const f = fixture({ env: { REMOTEDRAW_API_BASE_URL: override } }); try {
      f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
      const result = await f.session();
      assert.ok(!result.ok); assert.equal(result.problem.code, "bad_api_base"); assert.deepEqual(f.urls, []);
    } finally { f.close(); }
  }
});

it("never writes the key to the console or standard output", async () => {
  const written: string[] = [], calls: string[] = [];
  const names = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const original = Object.fromEntries(names.map(name => [name, console[name]])) as Pick<Console, typeof names[number]>;
  const out = process.stdout.write, err = process.stderr.write;
  const f = fixture();
  for (const name of names) console[name] = (...parts: unknown[]) => { calls.push(name); written.push(parts.map(String).join(" ")); };
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => { written.push(String(chunk)); return (out as (...a: unknown[]) => boolean).call(process.stdout, chunk, ...rest); }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { written.push(String(chunk)); return (err as (...a: unknown[]) => boolean).call(process.stderr, chunk, ...rest); }) as typeof process.stderr.write;
  try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY }); f.call("set-billing", { billing: "wallet", maxCostMinor: 25 });
    await f.session();
    stub.failNext({ status: 402, body: { error: { code: "wallet_balance_exhausted", message: `Echo ${STUB_KEY}` } } });
    await f.session();
    stub.failNext({ status: 500, body: `plain ${STUB_KEY}` });
    await f.session();
    await f.session({ action: "end", surface: "lh-test", sessionId: "stub_session_1" });
    assert.throws(() => f.call("set-api-key", { apiKey: `${STUB_KEY} with space` }));
    f.call("clear-api-key");
  } finally {
    Object.assign(console, original); process.stdout.write = out; process.stderr.write = err; f.close();
  }
  assert.deepEqual(calls, [], "the backend does not log at all");
  assert.equal(written.join("\n").includes("rd_sk_"), false);
});

it("refuses damaged or unknown settings instead of overwriting them", () => {
  for (const content of ["broken", JSON.stringify({ version: 2, billing: "free" }), JSON.stringify({ version: 1, billing: "wallet" }),
    JSON.stringify({ version: 1, billing: "free", apiKey: STUB_KEY }), JSON.stringify({ version: 1, billing: "wallet", maxCostMinor: 100000 })]) {
    const f = fixture(); try {
      fs.mkdirSync(f.directory); fs.writeFileSync(f.settingsFile, content);
      assert.throws(() => f.start());
      assert.equal(fs.readFileSync(f.settingsFile, "utf8"), content); assert.equal(f.handlers.size, 0);
    } finally { f.close(); }
  }
});

it("ignores a damaged credentials file and lets the learner save a new key", () => {
  const f = fixture(); try {
    fs.mkdirSync(f.directory); fs.writeFileSync(f.credentialsFile, "{ not json");
    f.start(); assert.equal(f.state().hasKey, false);
    assert.equal((f.call("set-api-key", { apiKey: STUB_KEY }) as PublicState).hasKey, true);
  } finally { f.close(); }
});

it("cleanup is idempotent and a disabled backend refuses work", async () => {
  const f = fixture(); try {
    f.start(); f.call("set-api-key", { apiKey: STUB_KEY });
    const session = f.handlers.get("session")!, state = f.handlers.get("get-state")!;
    f.stop(); f.stop();
    assert.equal(f.handlers.size, 0); assert.throws(() => state(undefined), /disabled/);
    const from = stub.requests.length;
    await assert.rejects(async () => session({ action: "create", surface: "lh-test" }), /disabled/);
    assert.equal(requestsFrom(from).length, 0);
  } finally { f.close(); }
});
