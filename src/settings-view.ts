import type { PluginFrontendContext, PluginSettingsSchema } from "learnharness-plugin-api";
import { createKeyLink } from "./account-link.ts";
import { MAX_CAP_MINOR, MIN_CAP_MINOR, SUGGESTED_CAP_MINOR, apiKeyError, capError, dollars, parsePublicState, type PublicState } from "./config.ts";

export interface SettingsHost {
  ctx: PluginFrontendContext;
  readState(): Promise<PublicState>;
  onState(listener: (state: PublicState) => void): () => void;
  /** Publish a state the backend just returned to every open panel in this window. */
  accept(state: PublicState): void;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** The plugin's Settings page: the API key (write-only) and the spending choice. */
export function mountSettings(container: HTMLElement, signal: AbortSignal, host: SettingsHost): () => void {
  const { ctx } = host;
  const root = node("div", "phone-pen-settings");
  container.append(root);
  let disposed = false, state: PublicState | undefined;
  /** The cap shown while free-only is selected; sent with the switch to paid sessions. */
  let capDraftMinor = SUGGESTED_CAP_MINOR;

  // --- API key -----------------------------------------------------------
  const keySection = node("section", "phone-pen-settings-section");
  keySection.append(node("h3", "phone-pen-subtitle", "RemoteDraw API key"));
  const keyStatus = node("p", "phone-pen-note");
  const keyHelp = node("p", "phone-pen-note");
  keyHelp.append("Phone Pen uses your own RemoteDraw account; a free one gives 10 sessions a month and needs no card. ", createKeyLink(),
    " opens in your browser. Paste the key here; it starts with rd_sk_. It is saved in the plugin's credentials.json on the computer that runs LearnHarness, only sent to RemoteDraw, and never shown again.");
  const keyRow = node("div", "phone-pen-key-row");
  const keyInput = node("input", "phone-pen-key-input");
  keyInput.type = "password"; keyInput.autocomplete = "off"; keyInput.spellcheck = false;
  keyInput.setAttribute("aria-label", "RemoteDraw API key");
  const saveSlot = node("span"), removeSlot = node("span");
  keyRow.append(keyInput, saveSlot, removeSlot);
  const keyError = node("p", "phone-pen-field-error"); keyError.setAttribute("role", "alert"); keyError.hidden = true;
  keySection.append(keyStatus, keyHelp, keyRow, keyError);

  const fail = (message: string) => { keyError.textContent = message; keyError.hidden = false; };
  async function saveKey(): Promise<void> {
    const key = keyInput.value.trim(), error = apiKeyError(key);
    if (error) return fail(error);
    keyError.hidden = true;
    try {
      const next = parsePublicState(await ctx.call("set-api-key", { apiKey: key }));
      keyInput.value = "";
      host.accept(next);
    } catch { fail("The key could not be saved. Check that LearnHarness can write to its data folder and try again."); }
  }
  async function removeKey(): Promise<void> {
    keyError.hidden = true;
    try { host.accept(parsePublicState(await ctx.call("clear-api-key"))); keyInput.value = ""; }
    catch { fail("The key could not be removed. Try again."); }
  }
  const saveButton = ctx.ui.mountButton(saveSlot, { label: "Save key", onClick: saveKey }, { signal });
  const removeButton = ctx.ui.mountButton(removeSlot, { label: "Remove key", variant: "outline", disabled: true, onClick: removeKey }, { signal });
  keyInput.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); void saveKey(); } }, { signal });

  // --- Sessions and spending ---------------------------------------------
  const billingSection = node("section", "phone-pen-settings-section");
  billingSection.append(node("h3", "phone-pen-subtitle", "Sessions and spending"));
  const rowsSlot = node("div");
  billingSection.append(rowsSlot, node("p", "phone-pen-note",
    "Free sessions: 10 per month, up to 30 minutes and 500 strokes each, one phone. Paid sessions cost $0.25 per session-hour from a prepaid RemoteDraw wallet (top up from $5), with a minimum of $0.10 per paid session. Phone Pen never starts a paid session unless you allow it here."));
  root.append(keySection, billingSection);

  async function saveBilling(input: { billing: "free" } | { billing: "wallet"; maxCostMinor: number }): Promise<void> {
    host.accept(parsePublicState(await ctx.call("set-billing", input)));
  }
  function rows(current: PublicState): PluginSettingsSchema["rows"] {
    const capMinor = current.maxCostMinor ?? capDraftMinor;
    return [{
      key: "billing", type: "dropdown", label: "Which sessions may Phone Pen start?", value: current.billing,
      options: [{ value: "free", label: "Free sessions only" }, { value: "wallet", label: "Allow paid wallet sessions" }],
      description: current.billing === "wallet"
        ? `Paid sessions are allowed. Each session stops being charged at ${dollars(capMinor)}.`
        : "Only free sessions are started. When this month's free sessions are used up, Phone Pen stops and tells you.",
      onChange: value => saveBilling(value === "wallet" ? { billing: "wallet", maxCostMinor: capMinor } : { billing: "free" }),
    }, {
      key: "cap", type: "number", label: "Spending cap per paid session (US dollars)", value: capMinor / 100,
      min: MIN_CAP_MINOR / 100, max: MAX_CAP_MINOR / 100, step: 0.05,
      description: current.billing === "wallet"
        ? "Required for paid sessions. RemoteDraw stops charging a session when it reaches this amount."
        : "Used when you allow paid wallet sessions. Free sessions are never charged.",
      validate: value => capError(Math.round(value * 100)),
      async onChange(value) {
        const minor = Math.round(value * 100);
        capDraftMinor = minor;
        if (current.billing === "wallet") await saveBilling({ billing: "wallet", maxCostMinor: minor });
        else if (state) render(state);
      },
    }];
  }
  let rowsHandle: ReturnType<PluginFrontendContext["ui"]["mountSettingsRows"]> | undefined;
  function render(next: PublicState): void {
    if (disposed) return;
    state = next;
    if (next.maxCostMinor !== null) capDraftMinor = next.maxCostMinor;
    root.dataset.hasKey = String(next.hasKey);
    keyStatus.textContent = next.hasKey
      ? "A key is saved. Paste a new key to replace it."
      : "No key saved yet. Without a key, Phone Pen cannot start a phone session.";
    keyInput.placeholder = next.hasKey ? "Saved" : "rd_sk_…";
    removeButton.update({ disabled: !next.hasKey });
    if (rowsHandle) rowsHandle.update({ rows: rows(next) });
    else rowsHandle = ctx.ui.mountSettingsRows(rowsSlot, { rows: rows(next) }, { signal });
  }

  const off = host.onState(render);
  host.readState().then(render, () => { if (!disposed) fail("Phone Pen could not read its settings. Check that LearnHarness is still running."); });
  return () => {
    if (disposed) return;
    disposed = true;
    off(); saveButton.dispose(); removeButton.dispose(); rowsHandle?.dispose();
    keyInput.value = "";
    root.remove();
  };
}
