import type { PluginFrontendContext, PluginSidePanelContext } from "learnharness-plugin-api";
import type { RemoteDrawCaptureElement } from "@remotedraw/elements";
import { createKeyLink } from "./account-link.ts";
import type { SessionResult } from "./backend.ts";
import { dollars, type PublicState } from "./config.ts";
import { describeProblem, type Problem } from "./messages.ts";
import type { PendingDrawings } from "./pending.ts";

export interface PanelHost {
  ctx: PluginFrontendContext;
  pending: PendingDrawings;
  /** Read the backend's current state (never the key itself). */
  readState(): Promise<PublicState>;
  onState(listener: (state: PublicState) => void): () => void;
  /** Load and register the RemoteDraw custom elements once per window. */
  loadElements(): Promise<void>;
  /** An opaque per-window key, so no LearnHarness session id leaves this computer. */
  surfaceFor(sessionId: string): string;
  seen(sessionId: string): void;
}

type Mode = "loading" | "no-session" | "no-key" | "capture" | "load-failed";

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
const appMode = (): "light" | "dark" => document.documentElement.classList.contains("light") ? "light" : "dark";

/** One mount per panel opening. Returns cleanup; all child UI is scoped to the mount signal. */
export function mountPanel(container: HTMLElement, context: PluginSidePanelContext, host: PanelHost): () => void {
  const { ctx, pending } = host, signal = context.signal;
  const sessionId = context.surface === "session" ? context.sessionId : undefined;
  if (sessionId) host.seen(sessionId);

  const root = node("div", "phone-pen-panel");
  root.append(node("h2", "phone-pen-title", "Draw with your phone"));
  const alert = node("div", "phone-pen-alert"); alert.setAttribute("role", "alert"); alert.hidden = true;
  const stage = node("div", "phone-pen-stage");
  // Calm confirmations (session ended, board kept): a status line, not an error.
  const notice = node("p", "phone-pen-notice"); notice.setAttribute("role", "status"); notice.hidden = true;
  const tray = node("section", "phone-pen-tray");
  const foot = node("p", "phone-pen-foot");
  // Above the stage: the element keeps room for its code card, so a line below it could fall off a small window.
  root.append(alert, notice, stage, tray, foot);
  // RemoteDraw's code card closes on any press outside it. A press inside the alert must not close it:
  // Try again then shows the new code in the card that is still open.
  alert.addEventListener("pointerdown", event => event.stopPropagation(), { signal });
  container.append(root);

  let mode: Mode | undefined, state: PublicState | undefined, disposed = false;
  let capture: RemoteDrawCaptureElement | undefined;
  let stageScope = new AbortController(), trayScope = new AbortController(), alertScope = new AbortController();
  const previews = new Map<number, string>();

  type NoticeKind = "ended" | "code-hidden" | "board-kept";
  function showNotice(kind: NoticeKind, text: string): void {
    if (disposed) return;
    notice.textContent = text; notice.dataset.kind = kind; notice.hidden = false;
  }
  function clearNotice(...kinds: NoticeKind[]): void {
    if (kinds.length && !kinds.includes(notice.dataset.kind as NoticeKind)) return;
    notice.hidden = true; notice.textContent = ""; delete notice.dataset.kind;
  }

  /** `retry` starts the session again with one press; it is offered for everything that stopped a session. */
  function showProblem(problem: Problem, retry?: () => void): void {
    if (disposed) return;
    alertScope.abort(); alertScope = new AbortController();
    alert.replaceChildren(node("p", undefined, problem.message));
    if (retry) {
      const slot = node("span"); alert.append(slot);
      ctx.ui.mountButton(slot, { label: "Try again", size: "sm", title: "Start the phone session again", onClick: retry },
        { signal: AbortSignal.any([signal, alertScope.signal]) });
    }
    if (problem.fix === "settings") {
      const slot = node("span"); alert.append(slot);
      ctx.ui.mountButton(slot, { label: "Open Phone Pen settings", variant: "outline", size: "sm", onClick: () => ctx.app.openSettings() },
        { signal: AbortSignal.any([signal, alertScope.signal]) });
    }
    alert.dataset.code = problem.code;
    alert.hidden = false;
  }
  function clearProblem(): void { alertScope.abort(); alert.hidden = true; alert.replaceChildren(); delete alert.dataset.code; }

  function renderFoot(): void {
    if (mode !== "capture" || !state) { foot.textContent = ""; return; }
    const billing = state.billing === "wallet" && state.maxCostMinor !== null
      ? `Paid wallet sessions are allowed, capped at ${dollars(state.maxCostMinor)} per session.`
      : "Free sessions only (10 per month).";
    foot.textContent = `${billing} Your strokes travel through RemoteDraw's hosted service.` +
      (state.devApiBaseUrl ? ` Developer override: ${state.devApiBaseUrl}` : "");
  }

  function renderTray(): void {
    trayScope.abort(); trayScope = new AbortController();
    const drawings = sessionId ? pending.list(sessionId) : [];
    for (const [id, url] of previews) if (!drawings.some(drawing => drawing.id === id)) { URL.revokeObjectURL(url); previews.delete(id); }
    tray.replaceChildren();
    tray.hidden = !sessionId;
    if (!sessionId) return;
    tray.dataset.count = String(drawings.length);
    tray.append(node("h3", "phone-pen-subtitle", "Ready to send"));
    if (!drawings.length) {
      tray.append(node("p", "phone-pen-note", "Nothing waiting. Press Insert drawing to attach what is on the board to your next answer."));
      return;
    }
    tray.append(node("p", "phone-pen-note", drawings.length === 1
      ? "This drawing will be attached to the next thing you send in this session."
      : `These ${drawings.length} drawings will be attached to the next thing you send in this session.`));
    const list = node("ul", "phone-pen-drawings");
    drawings.forEach((drawing, index) => {
      let url = previews.get(drawing.id);
      if (!url) { url = URL.createObjectURL(new Blob([drawing.png as BlobPart], { type: "image/png" })); previews.set(drawing.id, url); }
      const item = node("li", "phone-pen-drawing"), image = node("img");
      image.src = url; image.alt = `Drawing ${index + 1} of ${drawings.length}, not sent yet`;
      const slot = node("span");
      item.append(image, slot); list.append(item);
      ctx.ui.mountButton(slot, { label: "Remove", variant: "ghost", size: "xs", title: "Remove this drawing; it will not be sent",
        onClick: () => { pending.remove(sessionId, drawing.id); } }, { signal: AbortSignal.any([signal, trayScope.signal]) });
    });
    tray.append(list);
  }

  function setMode(next: Mode): void {
    if (disposed || mode === next) { renderFoot(); return; }
    mode = next;
    stageScope.abort(); stageScope = new AbortController();
    // Removing the element only detaches: a session left behind ends by itself after its two-minute lease.
    capture = undefined;
    clearNotice();
    stage.replaceChildren();
    stage.dataset.mode = next;
    const scoped = { signal: AbortSignal.any([signal, stageScope.signal]) };
    if (next === "loading") stage.append(node("p", "phone-pen-note", "Loading…"));
    else if (next === "no-session") stage.append(node("p", "phone-pen-note", "Open a lesson or a practice session to draw an answer with your phone."));
    else if (next === "no-key") {
      clearProblem();
      const empty = node("div", "phone-pen-empty");
      empty.append(node("h3", "phone-pen-subtitle", "Set up Phone Pen once"));
      empty.append(node("p", undefined, "Phone Pen uses your own free RemoteDraw account: 10 sessions a month, up to 30 minutes each, no card needed. Your strokes travel through RemoteDraw's hosted service."));
      const steps = node("ol"), create = node("li"), paste = node("li");
      create.append(createKeyLink(), " opens in your browser. Sign up, create a key there (any name will do) and copy it. RemoteDraw shows it only once.");
      const settings = node("button", "phone-pen-link", "Phone Pen settings"); settings.type = "button";
      settings.addEventListener("click", () => ctx.app.openSettings(), scoped);
      paste.append("Paste the key in ", settings, ". It is saved on the computer that runs LearnHarness and only sent to RemoteDraw.");
      steps.append(create, paste); empty.append(steps); stage.append(empty);
    } else if (next === "load-failed") {
      stage.append(node("p", "phone-pen-note", "The drawing component could not be loaded."));
      const slot = node("span"); stage.append(slot);
      ctx.ui.mountButton(slot, { label: "Try again", variant: "outline", onClick: () => start() }, scoped);
    } else if (sessionId) {
      stage.append(node("p", "phone-pen-note", "Press the button and scan the code with your phone's camera. Draw there, then press Insert drawing to attach it to your next answer. The board is cleared after each insert, so one session can be used for several drawings."));
      const element = document.createElement("remotedraw-capture") as RemoteDrawCaptureElement;
      element.setAttribute("surface", host.surfaceFor(sessionId));
      element.setAttribute("label", "Draw with your phone");
      // Keep the phone connected after Insert: a new answer does not cost a new session or a new scan.
      element.setAttribute("close-on-insert", "false");
      element.setAttribute("theme", appMode());
      // The code card: open or closed. After a refusal it stays open on "Code unavailable".
      let passOpen = false;
      // open() is RemoteDraw's documented resume: it starts a new session, or reads a paused one again.
      const retry = () => {
        clearProblem();
        void element.open().then(() => {
          if (!passOpen && element.state?.phase === "pairing") showNotice("code-hidden", "A new phone session is ready. Press Draw with your phone to show its code.");
        }, () => { /* The provider or the error event has already said why. */ });
      };
      element.provider = async request => {
        let result: SessionResult;
        try {
          result = await ctx.call<SessionResult>("session", request.action === "end"
            ? { action: "end", surface: request.surface, sessionId: request.sessionId }
            : { action: "create", surface: request.surface });
        } catch {
          const problem: Problem = { code: "backend_unreachable", fix: "retry", message: "Phone Pen could not reach LearnHarness on this computer. Check that LearnHarness is still running and try again." };
          if (request.action === "create") showProblem(problem, retry);
          throw Object.assign(new Error(problem.message), { code: problem.code });
        }
        if (!result.ok) {
          if (request.action === "create") showProblem(result.problem, retry);
          throw Object.assign(new Error(result.problem.message), { code: result.problem.code });
        }
        if ("grant" in result) { clearProblem(); return result.grant; }
        return undefined;
      };
      element.onImage = ({ png, width, height }) => {
        try { pending.add(sessionId, png, width, height); clearProblem(); }
        catch (error) {
          showProblem({ code: "not_queued", fix: "none", message: error instanceof Error ? error.message : "The drawing could not be attached." });
          throw error;
        }
      };
      element.addEventListener("remotedraw-error", event => {
        const { disposition, code, message } = event.detail;
        // The provider already explained its own failure in plain words.
        if (code === "provider_failed" || alert.dataset.code === code) return;
        if (disposition === "paused" || disposition === "terminal") showProblem(describeProblem(code, state?.billing, message), retry);
      }, scoped);
      element.addEventListener("remotedraw-ended", event => showProblem(describeProblem(event.detail.reason, state?.billing), retry), scoped);
      element.addEventListener("remotedraw-open-change", event => { passOpen = event.detail.open; if (passOpen) clearNotice("code-hidden"); }, scoped);
      // Fires after a drawing was handed over and queued. Clear the board, so the next drawing does not repeat this one.
      element.addEventListener("remotedraw-image", event => {
        const board = element.state?.snapshot;
        // Strokes that arrived after the picture was taken are not in it: keep them rather than wipe them unseen.
        if (board && (board.drafts.length > 0 || (board.revision !== undefined && board.revision !== event.detail.revision))) {
          showNotice("board-kept", "Drawing inserted. New strokes arrived while it was being inserted, so the board was not cleared. Press Clear, in the pill with your phone's name, before the next drawing to start empty.");
          return;
        }
        void element.clear().then(() => clearNotice("board-kept"), () => {
          showProblem({ code: "clear_failed", fix: "none", message: "The drawing was inserted, but the board could not be cleared. Press Clear, in the pill with your phone's name, before the next drawing; otherwise the next image also contains these strokes." });
        });
      }, scoped);
      // The element's own Insert and End are small icons behind the pill with the phone's name; say them in words too.
      const actions = node("div", "phone-pen-actions"), insertSlot = node("span"), endSlot = node("span");
      actions.append(insertSlot, endSlot);
      const showPhase = (phase: string | undefined) => {
        actions.hidden = phase !== "connected" && phase !== "delivering";
        // "closed" is only reached by End (ours or the pill's): the board disappears, so say what happened.
        if (phase === "closed") showNotice("ended", "Phone session ended. Drawings under Ready to send stay there until you send or remove them.");
        else if (phase === "creating" || phase === "pairing" || phase === "connected") clearNotice("ended");
        if (phase !== "pairing") clearNotice("code-hidden");
      };
      ctx.ui.mountButton(insertSlot, { label: "Insert drawing", size: "sm", title: "Attach what is on the board to your next answer",
        onClick: () => { void element.insert().catch(() => {
          if (alert.hidden) showProblem({ code: "insert_failed", fix: "none", message: "The drawing could not be inserted. Check that the phone is still connected and press Insert drawing again." });
        }); } }, scoped);
      ctx.ui.mountButton(endSlot, { label: "End phone session", variant: "outline", size: "sm", title: "Disconnect the phone and end this RemoteDraw session now",
        onClick: () => { void element.close().catch(() => {}); } }, scoped);
      element.addEventListener("remotedraw-phase", event => {
        stage.dataset.phase = event.detail.phase;
        showPhase(event.detail.phase);
        if (event.detail.phase === "pairing" || event.detail.phase === "connected") clearProblem();
      }, scoped);
      stageScope.signal.addEventListener("abort", () => { element.provider = undefined; element.onImage = undefined; element.remove(); }, { once: true });
      capture = element;
      stage.append(element, actions);
      // A reopened panel joins a session that is already connected (or ended), so no phase event follows.
      showPhase(element.state?.phase);
    }
    renderFoot();
  }

  function applyState(next: PublicState): void {
    if (disposed) return;
    state = next;
    if (!sessionId) return setMode("no-session");
    if (!next.hasKey) return setMode("no-key");
    if (mode === "capture" || mode === "load-failed") return setMode(mode);
    host.loadElements().then(() => { if (!disposed && state?.hasKey) setMode("capture"); },
      () => { if (!disposed) setMode("load-failed"); });
  }
  function start(): void {
    setMode(sessionId ? "loading" : "no-session");
    if (!sessionId) return;
    host.readState().then(applyState, () => {
      if (disposed) return;
      setMode("load-failed");
      showProblem({ code: "backend_unreachable", fix: "retry", message: "Phone Pen could not read its settings. Check that LearnHarness is still running and try again." });
    });
  }

  const offState = host.onState(applyState);
  const offPending = pending.subscribe(() => { if (!disposed) renderTray(); });
  const themeObserver = new MutationObserver(() => capture?.setAttribute("theme", appMode()));
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  renderTray();
  start();

  return () => {
    if (disposed) return;
    disposed = true;
    offState(); offPending(); themeObserver.disconnect();
    stageScope.abort(); trayScope.abort(); alertScope.abort();
    for (const url of previews.values()) URL.revokeObjectURL(url);
    previews.clear();
    root.remove();
  };
}
