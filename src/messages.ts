/** Plain-language wording for everything that can stop a phone session.
 * Shared by the backend (session creation) and the panel (failures while a
 * session is live). Raw server text is never shown to the learner. */

export interface Problem {
  code: string;
  /** One or two plain sentences: what happened and what to do next. */
  message: string;
  /** Where the fix lives, so the panel can offer the right button. */
  fix: "settings" | "retry" | "none";
}

const SITE = "remotedraw.com";

const FREE_USED_UP = "You have used this month's free RemoteDraw sessions (10 per month). They come back next month, or you can allow paid wallet sessions in the Phone Pen settings.";

/** `hint` is the service's own wording for the refusal. It only helps choose
 * between plain messages (the free tier answers several different limits with
 * one code); it is never shown. */
export function describeProblem(code: string, billing: "free" | "wallet" = "free", hint?: string): Problem {
  switch (code) {
    case "no_api_key":
      return { code, fix: "settings", message: "Phone Pen needs your own RemoteDraw API key. Add it in the Phone Pen settings." };
    case "invalid_api_key":
    case "missing_authorization":
      return { code, fix: "settings", message: "RemoteDraw did not accept this API key. Check that you pasted the whole key, or create a new one and save it in the Phone Pen settings." };
    case "insufficient_scope":
      return { code, fix: "settings", message: "This API key is not allowed to start sessions. Create a key that may create sessions and save it in the Phone Pen settings." };
    case "beta_access_required":
    case "capability_not_granted":
      return { code, fix: "none", message: "Your RemoteDraw account does not have access to this feature yet." };
    case "included_capacity_exhausted":
      return { code, fix: "settings", message: billing === "free"
        ? FREE_USED_UP
        : "The free part of your RemoteDraw plan is used up and this session could not be charged to your wallet. Check your wallet at " + SITE + "." };
    case "wallet_balance_exhausted":
      return { code, fix: "settings", message: "Your RemoteDraw wallet is empty. Top it up at " + SITE + " (from $5), or switch back to free sessions only in the Phone Pen settings." };
    case "billing_not_configured":
      return { code, fix: "settings", message: "Paid sessions need a RemoteDraw wallet. Set one up at " + SITE + ", or switch back to free sessions only in the Phone Pen settings." };
    case "billing_limit_reached":
      // Free sessions have no spending cap: RemoteDraw uses this code for every free-tier limit.
      if (billing === "free") {
        if (hint && /\bactive at a time\b/i.test(hint))
          return { code, fix: "retry", message: "Another free phone session is still open, and RemoteDraw's free tier allows one at a time. Press End on that session, or wait two minutes after closing or reloading its window, then try again." };
        if (hint && /\bmonth\b/i.test(hint)) return { code, fix: "settings", message: FREE_USED_UP };
        if (hint && /\bhas ended\b|\bcapacity is used\b/i.test(hint))
          return { code, fix: "retry", message: "This free phone session reached its limit (30 minutes or 500 strokes). Insert what you need, then press Draw with your phone to start a new session." };
        return { code, fix: "settings", message: "RemoteDraw's free tier stopped this phone session. It allows one session at a time, 30 minutes and 500 strokes per session, and 10 sessions per month. If another session is still open, end it or wait two minutes; otherwise you can allow paid wallet sessions in the Phone Pen settings." };
      }
      return { code, fix: "settings", message: "This session reached its spending cap. Raise the cap per session in the Phone Pen settings, or check the limits in your RemoteDraw account." };
    case "session_policy_exceeded":
    case "too_many_requests":
      return { code, fix: "retry", message: "Too many phone sessions were started in a short time. Wait a minute and try again." };
    case "subject_session_conflict":
      return { code, fix: "retry", message: "An earlier phone session is still open. End it on the phone or wait two minutes, then try again." };
    case "upstream_unavailable":
    case "network_error":
    case "request_timeout":
    case "temporarily_unavailable":
    case "internal_error":
      return { code, fix: "retry", message: "Could not reach RemoteDraw. Check your internet connection and try again. If your connection is fine, the service may be having trouble; try again in a few minutes." };
    case "bad_api_base":
      return { code, fix: "none", message: "The developer override for the RemoteDraw address is not valid. It must be an https address, or http on this computer." };
    case "invalid_receiver_token":
    case "session_not_found":
    case "session_not_active":
    case "receiver_lease_expired":
    case "expired":
    case "ended":
      return { code, fix: "retry", message: "This phone session has ended. Press Draw with your phone to start a new one." };
    case "plugin_disabled":
      return { code, fix: "none", message: "Phone Pen is turned off." };
    default:
      return { code, fix: "retry", message: `RemoteDraw could not start a phone session (${code.replace(/[^a-z0-9_]/gi, "").slice(0, 60) || "unknown"}). Try again.` };
  }
}
