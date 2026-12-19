import type { PluginAction, PluginFrontendContext } from "learnharness-plugin-api";
import { parsePublicState, type PublicState } from "./config.ts";
import { mountPanel, type PanelHost } from "./panel.ts";
import { PendingDrawings } from "./pending.ts";
import { mountSettings } from "./settings-view.ts";
import { createInterceptor } from "./interceptor.ts";

interface ElementsModule { defineRemoteDrawElements(): string[] }

export function activate(ctx: PluginFrontendContext): () => void {
  let disposed = false;
  const cleanups: (() => void)[] = [];
  const live = () => !disposed && !ctx.signal.aborted;

  // Insert on the phone session only stages a drawing here. It reaches
  // LearnHarness when the learner submits, through the native submission.
  const pending = new PendingDrawings(() => { if (live()) { ctx.refreshActions(); ctx.refreshSubmissions(); } });

  const stateListeners = new Set<(state: PublicState) => void>();
  const accept = (state: PublicState) => { if (live()) for (const listener of [...stateListeners]) listener(state); };
  const readState = async () => parsePublicState(await ctx.call("get-state"));
  const onState = (listener: (state: PublicState) => void) => { stateListeners.add(listener); return () => { stateListeners.delete(listener); }; };

  // The RemoteDraw components are large, so they load only when a panel with a saved key opens.
  let elements: Promise<void> | undefined;
  const loadElements = () => elements ??= (import(new URL("./assets/remotedraw/index.js", import.meta.url).href) as Promise<ElementsModule>)
    .then(module => { module.defineRemoteDrawElements(); }, error => { elements = undefined; throw error; });

  // Opaque path strings are tied to a session only by an actual panel opening, never by parsing routes.
  const pageSessions = new Map<string, string>();
  const surfaces = new Map<string, string>();
  const panelHost: PanelHost = {
    ctx, pending, readState, onState, loadElements,
    surfaceFor(sessionId) {
      let surface = surfaces.get(sessionId);
      if (!surface) {
        // Not crypto.randomUUID: that is missing when LearnHarness is opened over plain http on a LAN address.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        surface = `lh-${[...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("")}`;
        surfaces.set(sessionId, surface);
      }
      return surface;
    },
    seen(sessionId) { pageSessions.set(ctx.app.pathname(), sessionId); },
  };

  const panel = ctx.registerSidePanel({
    id: "phone-pen", title: "Phone Pen",
    mount: (container, context) => mountPanel(container, context, panelHost),
  });
  cleanups.push(() => panel.dispose());

  const action: PluginAction = {
    id: "draw-with-phone",
    // Unbound by default; learners can assign a key in Keyboard settings.
    shortcut: { scope: { sessions: ["teaching", "practice"] } },
    get name() {
      const sessionId = pageSessions.get(ctx.app.pathname());
      const waiting = sessionId ? pending.count(sessionId) : 0;
      return waiting ? `Draw with your phone (${waiting} ready)` : "Draw with your phone";
    },
    run(context) {
      if (context.surface !== "session") return;
      pageSessions.set(ctx.app.pathname(), context.sessionId);
      panel.open(context.surfaceTarget);
    },
  };
  cleanups.push(ctx.registerAction(action));
  cleanups.push(ctx.placeAction({ id: "session-draw-with-phone", actionId: "draw-with-phone", location: "top-bar", sessions: ["teaching", "practice"] }));

  cleanups.push(ctx.registerSubmissionInterceptor(createInterceptor(pending, live)));

  cleanups.push(ctx.registerSettings((container, signal) => mountSettings(container, signal, { ctx, readState, onState, accept })));
  cleanups.push(ctx.onNotification(event => {
    if (event.pluginId !== ctx.manifest.id || event.topic !== "state-changed") return;
    try { accept(parsePublicState(event.data)); } catch { /* A malformed notification changes nothing. */ }
  }));
  cleanups.push(ctx.onResync(() => { void readState().then(accept, () => {}); }));

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups.splice(0)) cleanup();
    stateListeners.clear(); pending.dispose(); pageSessions.clear(); surfaces.clear();
  };
  ctx.cleanup(dispose);
  return dispose;
}
