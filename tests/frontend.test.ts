import assert from "node:assert/strict";
import { it } from "node:test";
import type { PluginAction, PluginActionContext, PluginFrontendContext } from "learnharness-plugin-api";
import fs from "node:fs";
import { surfaceLabel } from "../src/config.ts";
import { activate } from "../src/main.ts";

/** A recording stand-in for the host: what does activation register, and does cleanup take it all back? */
function host() {
  const controller = new AbortController();
  const live = new Set<string>(), actions: PluginAction[] = [], placements: Record<string, unknown>[] = [], opened: unknown[] = [];
  const track = (name: string) => { live.add(name); return () => { live.delete(name); }; };
  let refreshes = 0;
  const ctx = {
    manifest: { id: "remotedraw-phone-pen" }, signal: controller.signal,
    cleanup() {}, call: async () => { throw new Error("no backend in this test"); },
    registerSidePanel(panel: { id: string; title: string }) {
      live.add(`panel:${panel.id}`);
      return { open(target: unknown) { opened.push(target); return { dispose() {} }; }, dispose() { live.delete(`panel:${panel.id}`); } };
    },
    registerAction(action: PluginAction) { actions.push(action); return track(`action:${action.id}`); },
    placeAction(placement: Record<string, unknown>) { placements.push(placement); return track(`placement:${String(placement.id)}`); },
    registerSubmissionInterceptor(definition: { id: string }) { return track(`interceptor:${definition.id}`); },
    registerSettings() { return track("settings"); },
    onNotification() { return track("notifications"); }, onResync() { return track("resync"); },
    refreshActions() { refreshes++; }, refreshSubmissions() { refreshes++; },
    app: { pathname: () => "/chats/chat_a", openSettings() {} },
  } as unknown as PluginFrontendContext;
  return { ctx, live, actions, placements, opened, refreshes: () => refreshes };
}

it("registers one top-bar action for both session kinds, a panel, an interceptor and settings", () => {
  const h = host(), dispose = activate(h.ctx);
  assert.deepEqual([...h.live].sort(), ["action:draw-with-phone", "interceptor:phone-drawing", "notifications", "panel:phone-pen",
    "placement:session-draw-with-phone", "resync", "settings"]);
  assert.deepEqual(h.placements, [{ id: "session-draw-with-phone", actionId: "draw-with-phone", location: "top-bar", sessions: ["teaching", "practice"] }]);
  const action = h.actions[0]!;
  assert.equal(action.name, "Draw with your phone");
  assert.deepEqual(action.shortcut, { scope: { sessions: ["teaching", "practice"] } }, "listed in Keyboard settings, unbound by default");
  dispose(); dispose();
  assert.deepEqual([...h.live], [], "disabling takes every registration back");
});

it("opens the panel on the exact session the button was pressed in, and nowhere else", () => {
  const h = host(), dispose = activate(h.ctx), action = h.actions[0]!, target = {};
  void action.run({ placement: "keyboard", surface: "app", pathname: "/settings" } as PluginActionContext);
  void action.run({ placement: "top-bar", surface: "plugin-view", pluginId: "x", viewId: "y" } as PluginActionContext);
  assert.deepEqual(h.opened, []);
  void action.run({ placement: "top-bar", surface: "session", sessionId: "chat_a", kind: "practice", surfaceTarget: target, view: {} } as unknown as PluginActionContext);
  assert.equal(h.opened.length, 1); assert.equal(h.opened[0], target);
  dispose();
});

it("labels a phone session with the release and random bytes only", () => {
  const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8")) as { version: string };
  const { version } = read("manifest.json");
  assert.equal(read("package.json").version, version); assert.equal(read("package-lock.json").version, version);
  const label = surfaceLabel(version, Uint8Array.from({ length: 16 }, (_, index) => index * 17));
  assert.equal(label, `lh-${version.split(".").join("-")}-00112233445566778899aabbccddeeff`);
  assert.match(label, /^[A-Za-z0-9_-]{1,80}$/, "accepted by the plugin's backend");
});
