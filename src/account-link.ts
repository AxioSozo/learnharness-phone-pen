/** The one page a new learner needs. RemoteDraw's sign-up continues to its API keys page; someone who is already
 * signed in goes straight there. It carries no source tag and nothing about this computer. */
export const CREATE_KEY_URL = "https://remotedraw.com/sign-up?redirect_url=%2Fapi%2Fkeys";

/** A plain link, so it opens in the browser: LearnHarness's desktop app hands external links to it. */
export function createKeyLink(): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = "phone-pen-link";
  link.href = CREATE_KEY_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Create account and key";
  return link;
}
