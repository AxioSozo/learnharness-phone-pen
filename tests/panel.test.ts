import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import type { PluginFrontendContext, PluginSidePanelContext } from "learnharness-plugin-api";
import { registerHooks } from "node:module";
import type { PublicState } from "../src/config.ts";
import { activate } from "../src/main.ts";
import { mountPanel, type PanelHost } from "../src/panel.ts";
import { PendingDrawings } from "../src/pending.ts";
import { mountSettings } from "../src/settings-view.ts";

// The RemoteDraw components exist only in the built package; here an empty module stands in for them.
registerHooks({ resolve: (specifier, context, next) => specifier.endsWith("/assets/remotedraw/index.js")
  ? { url: "data:text/javascript,export const defineRemoteDrawElements = () => {};", shortCircuit: true } : next(specifier, context) });

/** The panel's behaviour around one phone session, without a browser: a small
 * stand-in document, a stand-in `<remotedraw-capture>` that records the calls
 * the panel makes on it, and the events the real element sends (names and
 * details from @remotedraw/elements 0.5.0). */

class FakeNode extends EventTarget {
  children: FakeNode[] = []; parent: FakeNode | undefined;
  className = ""; hidden = false; dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  #text = "";
  constructor(readonly tagName: string) { super(); }
  get textContent(): string { return this.#text + this.children.map(child => child.textContent).join(" "); }
  set textContent(value: string) { this.replaceChildren(); this.#text = value; }
  append(...nodes: (FakeNode | string)[]): void {
    for (const item of nodes) {
      const child = typeof item === "string" ? new FakeNode("#text") : item;
      if (typeof item === "string") child.textContent = item;
      child.remove(); child.parent = this; this.children.push(child);
    }
  }
  replaceChildren(...nodes: FakeNode[]): void { for (const child of this.children) child.parent = undefined; this.children = []; this.#text = ""; this.append(...nodes); }
  remove(): void { if (!this.parent) return; this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  /** Attached to `root` and not inside anything hidden. */
  shownIn(root: FakeNode): boolean { for (let at: FakeNode | undefined = this; at; at = at.parent) { if (at.hidden) return false; if (at === root) return true; } return false; }
  find(className: string): FakeNode | undefined {
    for (const child of this.children) { if (child.className === className) return child; const deeper = child.find(className); if (deeper) return deeper; }
    return undefined;
  }
}

/** Every node below `root` that a learner would see as text, a link or a button. */
const below = (root: FakeNode): FakeNode[] => root.children.flatMap(child => [child, ...below(child)]);

/** What the panel may call on the capture element, and what it reads from it. */
class FakeCapture extends FakeNode {
  calls: string[] = [];
  provider: ((request: { action: string; surface: string; sessionId?: string }) => Promise<unknown>) | undefined;
  onImage: unknown;
  state: { phase: string; snapshot: { drawings: unknown[]; drafts: unknown[]; revision: string | undefined } } | null =
    { phase: "idle", snapshot: { drawings: [], drafts: [], revision: undefined } };
  clearResult: () => Promise<unknown> = async () => undefined;
  openResult: () => Promise<void> = async () => undefined;
  open(): Promise<void> { this.calls.push("open"); return this.openResult(); }
  clear(): Promise<unknown> { this.calls.push("clear"); return this.clearResult(); }
  close(): Promise<void> { this.calls.push("close"); return Promise.resolve(); }
  insert(): Promise<unknown> { this.calls.push("insert"); return Promise.resolve({}); }
  send(type: string, detail: unknown): void { this.dispatchEvent(new CustomEvent(type, { detail })); }
  phase(phase: string, previous = "idle"): void { this.state = { ...this.state!, phase }; this.send("remotedraw-phase", { phase, previous }); }
}

interface Button { slot: FakeNode; label: string; onClick: () => void; signal: AbortSignal }
const globals = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
let body: FakeNode, capture: FakeCapture | undefined, buttons: Button[];

beforeEach(() => {
  body = new FakeNode("body"); capture = undefined; buttons = [];
  for (const name of ["document", "MutationObserver"]) saved[name] = globals[name];
  globals.document = {
    createElement: (tag: string) => tag === "remotedraw-capture" ? (capture = new FakeCapture(tag)) : new FakeNode(tag),
    documentElement: { classList: { contains: () => false } },
  };
  globals.MutationObserver = class { observe() {} disconnect() {} };
});
afterEach(() => { for (const [name, value] of Object.entries(saved)) globals[name] = value; });

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const STATE: PublicState = { hasKey: true, billing: "free", maxCostMinor: null, devApiBaseUrl: null } as unknown as PublicState;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** A panel opened on a lesson with a key saved; `answer` is what the plugin's backend says to a session request. */
async function openPanel(answer: (payload: { action: string }) => unknown = () => ({ ok: true, grant: { sessionId: "s1" } })) {
  const pending = new PendingDrawings(), controller = new AbortController(), calls: unknown[] = [];
  const ctx = {
    call: async (name: string, payload: { action: string }) => { calls.push({ name, ...payload }); const result = answer(payload); if (result instanceof Error) throw result; return result; },
    ui: { mountButton(slot: FakeNode, options: { label: string; onClick: () => void }, scope: { signal: AbortSignal }) { buttons.push({ slot, label: options.label, onClick: options.onClick, signal: scope.signal }); } },
    app: { openSettings() {} },
  } as unknown as PluginFrontendContext;
  const host: PanelHost = { ctx, pending, readState: async () => STATE, onState: () => () => {}, loadElements: async () => {}, surfaceFor: () => "lh-test", seen() {} };
  const dispose = mountPanel(body as unknown as HTMLElement, { surface: "session", sessionId: "chat_a", signal: controller.signal } as unknown as PluginSidePanelContext, host);
  await tick(); await tick();
  assert.ok(capture, "the capture element is mounted once the key is known");
  const root = body.children[0]!;
  const part = (className: string) => { const found = root.find(className); assert.ok(found, `no ${className}`); return found; };
  /** The buttons a learner can see and press now. */
  const visible = () => buttons.filter(button => !button.signal.aborted && button.slot.shownIn(body)).map(button => button.label);
  const press = (label: string) => {
    const button = buttons.find(candidate => candidate.label === label && !candidate.signal.aborted && candidate.slot.shownIn(body));
    assert.ok(button, `no visible button "${label}"; visible: ${visible().join(", ") || "none"}`);
    button.onClick();
  };
  return { element: capture, pending, calls, alert: part("phone-pen-alert"), notice: part("phone-pen-notice"), visible, press, dispose: () => { dispose(); controller.abort(); } };
}

// --- 0. Before a key is saved: one link and one place to paste ------------------------------------

/** The link a new learner follows: RemoteDraw's sign-up, continuing to its API keys page. */
function assertKeyLink(root: FakeNode) {
  const links = below(root).filter(node => node.tagName === "a") as (FakeNode & { href?: string; target?: string; rel?: string })[];
  assert.equal(links.length, 1, "exactly one link");
  const [link] = links, url = new URL(link!.href!);
  assert.equal(link!.textContent, "Create account and key");
  assert.equal(url.origin + url.pathname, "https://remotedraw.com/sign-up");
  assert.deepEqual([...url.searchParams], [["redirect_url", "/api/keys"]], "no source tag, no identifier");
  assert.equal(link!.target, "_blank"); assert.equal(link!.rel, "noopener noreferrer");
}

it("without a key the panel links to sign-up and to the settings, and starts nothing", async () => {
  const controller = new AbortController(), calls: unknown[] = []; let settings = 0, loaded = 0;
  const ctx = { call: async (name: string) => { calls.push(name); }, ui: { mountButton() {} }, app: { openSettings() { settings++; } } } as unknown as PluginFrontendContext;
  const host: PanelHost = { ctx, pending: new PendingDrawings(), readState: async () => ({ ...STATE, hasKey: false }), onState: () => () => {}, loadElements: async () => { loaded++; }, surfaceFor: () => "lh-test", seen() {} };
  const dispose = mountPanel(body as unknown as HTMLElement, { surface: "session", sessionId: "chat_a", signal: controller.signal } as unknown as PluginSidePanelContext, host);
  await tick(); await tick();
  const empty = body.children[0]!.find("phone-pen-empty"); assert.ok(empty);
  assertKeyLink(empty);
  assert.match(empty.textContent, /free RemoteDraw account: 10 sessions a month, up to 30 minutes each, no card needed/);
  assert.match(empty.textContent, /RemoteDraw's hosted service/);
  assert.match(empty.textContent, /Sign up, create a key there \(any name will do\) and copy it\. RemoteDraw shows it only once\./);
  const button = below(empty).find(node => node.tagName === "button"); assert.ok(button);
  assert.equal(button.textContent, "Phone Pen settings");
  button.dispatchEvent(new Event("click")); assert.equal(settings, 1);
  assert.equal(capture, undefined); assert.equal(loaded, 0, "the RemoteDraw components are not loaded yet"); assert.deepEqual(calls, []);
  dispose(); controller.abort();
  button.dispatchEvent(new Event("click")); assert.equal(settings, 1, "nothing happens after the panel is closed");
});

it("the settings page has the same link next to the key field", async () => {
  const controller = new AbortController(), handle = { update() {}, dispose() {} };
  const ctx = { ui: { mountButton: () => handle, mountSettingsRows: () => handle } } as unknown as PluginFrontendContext;
  const dispose = mountSettings(body as unknown as HTMLElement, controller.signal, { ctx, readState: async () => ({ ...STATE, hasKey: false }), onState: () => () => {}, accept() {} });
  await tick();
  const section = body.find("phone-pen-settings-section"); assert.ok(section); assert.ok(section.find("phone-pen-key-input"), "the first section holds the key field");
  assertKeyLink(section);
  assert.match(section.textContent, /on the computer that runs LearnHarness, only sent to RemoteDraw, and never shown again/);
  dispose(); controller.abort();
});

it("labels a lesson's phone session with this release, and keeps that label when the panel is opened again", async () => {
  type Mount = (container: HTMLElement, context: PluginSidePanelContext) => () => void;
  let mount: Mount | undefined; const nothing = () => () => {};
  const ctx = { manifest: { id: "remotedraw-phone-pen", version: "9.8.7" }, signal: new AbortController().signal, cleanup() {}, call: async () => STATE,
    registerSidePanel(panel: { mount: Mount }) { mount = panel.mount; return { open() {}, dispose() {} }; },
    registerAction: nothing, placeAction: nothing, registerSubmissionInterceptor: nothing, registerSettings: nothing, onNotification: nothing, onResync: nothing,
    refreshActions() {}, refreshSubmissions() {}, ui: { mountButton() {} }, app: { pathname: () => "/chats/chat_a", openSettings() {} } } as unknown as PluginFrontendContext;
  const dispose = activate(ctx);
  const labelOf = async (sessionId: string) => {
    const controller = new AbortController(); capture = undefined;
    const close = mount!(body as unknown as HTMLElement, { surface: "session", sessionId, signal: controller.signal } as unknown as PluginSidePanelContext);
    for (let turn = 0; turn < 50 && !capture; turn++) await tick();
    const label = (capture as FakeCapture | undefined)?.attributes.get("surface"); close(); controller.abort(); return label;
  };
  const first = await labelOf("chat_a");
  assert.match(first ?? "", /^lh-9-8-7-[0-9a-f]{32}$/);
  assert.equal(await labelOf("chat_a"), first, "same lesson, same label: the open session is found again");
  assert.notEqual(await labelOf("chat_b"), first);
  dispose();
});

// --- 1. Insert starts the next drawing on an empty board -----------------------------------------

it("clears the board after a drawing was inserted, so the next drawing does not repeat it", async () => {
  const panel = await openPanel(), { element } = panel;
  element.phase("connected", "pairing");
  element.state!.snapshot = { drawings: [{}], drafts: [], revision: "rev-7" };
  element.send("remotedraw-image", { width: 40, height: 30, revision: "rev-7", sessionId: "s1", byteLength: 12 });
  await tick();
  assert.deepEqual(element.calls, ["clear"], "exactly one clear, through the element's own clear()");
  assert.equal(panel.alert.hidden, true); assert.equal(panel.notice.hidden, true);
  panel.dispose();
});

it("does not clear before the drawing is safely queued: a failed or refused insert leaves the board alone", async () => {
  const panel = await openPanel(), { element } = panel;
  element.phase("connected", "pairing");
  // The real element sends `remotedraw-image` only after onImage resolved; a rejected onImage sends an error instead.
  for (let count = 0; count < 4; count++) (element.onImage as (result: unknown) => void)({ png: PNG, width: 4, height: 3 });
  assert.throws(() => (element.onImage as (result: unknown) => void)({ png: PNG, width: 4, height: 3 }), /already waiting/);
  element.send("remotedraw-error", { disposition: "operation", code: "delivery_failed", message: "4 drawings are already waiting." });
  await tick();
  assert.deepEqual(element.calls, [], "no clear without a delivered image");
  assert.equal(panel.pending.count("chat_a"), 4);
  panel.dispose();
});

it("keeps strokes that arrived after the picture was taken, and says the board was not cleared", async () => {
  for (const snapshot of [
    { drawings: [{}, {}], drafts: [], revision: "rev-8" },      // a stroke was committed since the export
    { drawings: [{}], drafts: [{}], revision: "rev-7" },        // a stroke is being drawn right now
  ]) {
    const panel = await openPanel(), { element } = panel;
    element.phase("connected", "pairing");
    element.state!.snapshot = snapshot;
    element.send("remotedraw-image", { width: 40, height: 30, revision: "rev-7", sessionId: "s1", byteLength: 12 });
    await tick();
    assert.deepEqual(element.calls, [], "the newer strokes are not wiped");
    assert.equal(panel.notice.hidden, false);
    assert.match(panel.notice.textContent, /not cleared.*Press Clear/);
    // The next clean insert clears and takes the remark away.
    element.state!.snapshot = { drawings: [{}, {}], drafts: [], revision: "rev-9" };
    element.send("remotedraw-image", { width: 40, height: 30, revision: "rev-9", sessionId: "s1", byteLength: 12 });
    await tick();
    assert.deepEqual(element.calls, ["clear"]); assert.equal(panel.notice.hidden, true);
    panel.dispose();
  }
});

it("tells the learner to press Clear when RemoteDraw refuses to clear the board", async () => {
  const panel = await openPanel(), { element } = panel;
  element.phase("connected", "pairing");
  element.clearResult = async () => { throw new Error("clear refused"); };
  element.state!.snapshot = { drawings: [{}], drafts: [], revision: "local:3" };
  element.send("remotedraw-image", { width: 40, height: 30, revision: "local:3", sessionId: "s1", byteLength: 12 });
  await tick();
  assert.deepEqual(element.calls, ["clear"]);
  assert.equal(panel.alert.hidden, false);
  assert.equal(panel.alert.dataset.code, "clear_failed");
  assert.match(panel.alert.textContent, /inserted, but the board could not be cleared\. Press Clear/);
  assert.ok(!panel.visible().includes("Try again"), "nothing to retry: the drawing itself was inserted");
  panel.dispose();
});

// --- 2. One press retries after a refusal ---------------------------------------------------------

const REFUSED = { ok: false, problem: { code: "billing_limit_reached", fix: "retry", message: "Another free phone session is still open, and RemoteDraw's free tier allows one at a time." } };

it("offers Try again after a refused session, and one press asks RemoteDraw again", async () => {
  let refuse = true;
  const panel = await openPanel(() => refuse ? REFUSED : { ok: true, grant: { sessionId: "s2" } }), { element } = panel;
  // The element asks the provider when its button is pressed; the refusal reaches the panel as a rejection.
  await assert.rejects(element.provider!({ action: "create", surface: "lh-test" }), /still open/);
  element.phase("error", "creating");
  assert.equal(panel.alert.hidden, false);
  assert.match(panel.alert.textContent, /Another free phone session is still open/);
  assert.deepEqual(panel.visible(), ["Try again"]);

  // Still refused: one press is one new attempt, and the reason is shown again with a fresh button.
  element.openResult = async () => { await assert.rejects(element.provider!({ action: "create", surface: "lh-test" })); throw new Error("provider failed"); };
  panel.press("Try again"); await tick();
  assert.deepEqual(element.calls, ["open"], "one press, one open(): RemoteDraw's documented resume");
  assert.equal(panel.calls.filter(call => (call as { action: string }).action === "create").length, 2);
  assert.equal(panel.alert.hidden, false); assert.deepEqual(panel.visible(), ["Try again"]);

  // Accepted: the alert goes away with the same single press.
  refuse = false;
  element.openResult = async () => { await element.provider!({ action: "create", surface: "lh-test" }); element.phase("pairing", "creating"); };
  element.send("remotedraw-open-change", { open: true }); // the "Code unavailable" card is still open
  panel.press("Try again"); await tick();
  assert.deepEqual(element.calls, ["open", "open"]);
  assert.equal(panel.alert.hidden, true); assert.deepEqual(panel.visible(), []);
  assert.equal(panel.notice.hidden, true, "the open card now shows the code; nothing more to say");
  panel.dispose();
});

it("keeps RemoteDraw's code card open while the learner presses inside the alert", async () => {
  const panel = await openPanel();
  // The card closes on any pointerdown that reaches the document; one from the alert must not get there.
  const press = new Event("pointerdown", { bubbles: true });
  let stopped = false; press.stopPropagation = () => { stopped = true; };
  panel.alert.dispatchEvent(press);
  assert.equal(stopped, true);
  panel.dispose();
});

it("says where the code is when Try again worked but the code card had been closed", async () => {
  const panel = await openPanel(() => REFUSED), { element } = panel;
  await assert.rejects(element.provider!({ action: "create", surface: "lh-test" }));
  element.phase("error", "creating");
  element.send("remotedraw-open-change", { open: true }); element.send("remotedraw-open-change", { open: false });
  element.openResult = async () => { element.phase("pairing", "creating"); };
  panel.press("Try again"); await tick();
  assert.equal(panel.alert.hidden, true);
  assert.equal(panel.notice.hidden, false);
  assert.match(panel.notice.textContent, /new phone session is ready\. Press Draw with your phone to show its code/);
  element.send("remotedraw-open-change", { open: true });
  assert.equal(panel.notice.hidden, true, "gone as soon as the code is on screen");
  panel.dispose();
});

it("offers Try again for a session that paused or was ended by RemoteDraw, not for a failed insert", async () => {
  const panel = await openPanel(), { element } = panel;
  element.phase("connected", "pairing");
  element.send("remotedraw-error", { disposition: "paused", code: "billing_limit_reached", message: "Free session has ended." });
  assert.deepEqual(panel.visible().filter(label => label === "Try again"), ["Try again"]);
  element.phase("pairing", "error"); // resumed
  assert.equal(panel.alert.hidden, true);
  element.send("remotedraw-ended", { reason: "expired" });
  assert.match(panel.alert.textContent, /This phone session has ended/);
  assert.ok(panel.visible().includes("Try again"));
  panel.dispose();
});

// --- 3. End is confirmed ---------------------------------------------------------------------------

it("confirms an ended phone session and that waiting drawings stay", async () => {
  const panel = await openPanel(), { element } = panel;
  element.phase("connected", "pairing");
  (element.onImage as (result: unknown) => void)({ png: PNG, width: 4, height: 3 });
  assert.deepEqual(panel.visible(), ["Insert drawing", "End phone session", "Remove"]);
  panel.press("End phone session");
  assert.deepEqual(element.calls, ["close"]);
  element.phase("closed", "connected");
  assert.equal(panel.notice.hidden, false);
  assert.equal(panel.notice.attributes.get("role"), "status");
  assert.match(panel.notice.textContent, /Phone session ended\. Drawings under Ready to send stay there/);
  assert.equal(panel.alert.hidden, true, "ending on purpose is not an error");
  assert.equal(panel.pending.count("chat_a"), 1, "the waiting drawing is still there");
  assert.deepEqual(panel.visible(), ["Remove"], "Insert and End are gone with the board");
  // A new session takes the confirmation away.
  element.phase("creating", "closed"); element.phase("pairing", "creating");
  assert.equal(panel.notice.hidden, true);
  panel.dispose();
});

it("shows the confirmation again when the panel is reopened on an ended session", async () => {
  const first = await openPanel();
  first.dispose();
  globals.document = { ...(globals.document as object), createElement: (tag: string) => {
    if (tag !== "remotedraw-capture") return new FakeNode(tag);
    capture = new FakeCapture(tag); capture.state = { phase: "closed", snapshot: { drawings: [], drafts: [], revision: undefined } }; return capture;
  } };
  const panel = await openPanel();
  assert.equal(panel.notice.hidden, false);
  assert.match(panel.notice.textContent, /Phone session ended/);
  panel.dispose();
});
