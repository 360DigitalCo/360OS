import "./styles/tokens.css";
import "./styles/app.css";
import { mountDesktop } from "./os/desktop";
import type { OSUser } from "./os/types";

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("The 360 OS application root is missing.");
}

app.innerHTML = renderAccountScreen();

const signInTab = app.querySelector<HTMLButtonElement>("#sign-in-tab");
const signUpTab = app.querySelector<HTMLButtonElement>("#sign-up-tab");
const usernameField = app.querySelector<HTMLElement>("#username-field");
const authTitle = app.querySelector<HTMLElement>("#auth-title");
const authDescription = app.querySelector<HTMLElement>("#auth-description");
const authSubmit = app.querySelector<HTMLButtonElement>("#auth-submit");
const authStatus = app.querySelector<HTMLElement>("#auth-status");
const authForm = app.querySelector<HTMLFormElement>("#auth-form");

function setAuthMode(mode: "sign-in" | "sign-up"): void {
  const signingUp = mode === "sign-up";

  signInTab?.classList.toggle("active", !signingUp);
  signUpTab?.classList.toggle("active", signingUp);
  signInTab?.setAttribute("aria-selected", String(!signingUp));
  signUpTab?.setAttribute("aria-selected", String(signingUp));
  if (usernameField) usernameField.hidden = !signingUp;
  if (authTitle) authTitle.textContent = signingUp ? "Create your 360 account" : "Sign in to 360";
  if (authDescription) {
    authDescription.textContent = signingUp
      ? "Use the account you will also use across 360."
      : "Your 360 account is your 360 OS account.";
  }
  if (authSubmit) authSubmit.textContent = signingUp ? "Create 360 account" : "Sign in";
  if (authStatus) authStatus.textContent = "";
  authForm?.setAttribute("data-mode", mode);
}

signInTab?.addEventListener("click", () => setAuthMode("sign-in"));
signUpTab?.addEventListener("click", () => setAuthMode("sign-up"));

authForm?.addEventListener("submit", event => {
  event.preventDefault();
  if (authStatus) authStatus.textContent = "360 account authentication is being connected.";
});

window.addEventListener("360os:authenticated", event => {
  const user = (event as CustomEvent<OSUser>).detail;
  if (user) mountDesktop(app, user);
});

function renderAccountScreen(): string {
  return `
    <main class="auth-screen" data-style="signature">
      <section class="auth-brand" aria-label="360 OS">
        <div class="auth-wordmark"><span class="brand-mark">360</span><span class="brand-divider"></span><span>OS</span></div>
        <div class="auth-intro">
          <h1>Your desktop starts with your 360 account.</h1>
          <p>One account for your 360 identity and your desktop session.</p>
        </div>
        <div class="auth-footnote">A desktop environment by 360 Digital, Co.</div>
      </section>
      <section class="auth-panel" aria-labelledby="auth-title">
        <div class="auth-panel-header"><span class="auth-product-mark">360</span><span>360 OS</span></div>
        <div class="auth-tabs" role="tablist" aria-label="Account action">
          <button id="sign-in-tab" class="auth-tab active" type="button" role="tab" aria-selected="true">Sign in</button>
          <button id="sign-up-tab" class="auth-tab" type="button" role="tab" aria-selected="false">Create account</button>
        </div>
        <div class="auth-copy">
          <h2 id="auth-title">Sign in to 360</h2>
          <p id="auth-description">Your 360 account is your 360 OS account.</p>
        </div>
        <form id="auth-form" class="auth-form" data-mode="sign-in">
          <div id="username-field" class="field" hidden>
            <label for="account-username">360 username</label>
            <input id="account-username" name="username" type="text" autocomplete="username" maxlength="32" placeholder="Username">
          </div>
          <div class="field">
            <label for="account-email">Email address</label>
            <input id="account-email" name="email" type="email" autocomplete="username" required placeholder="you@example.com">
          </div>
          <div class="field">
            <label for="account-password">Password</label>
            <input id="account-password" name="password" type="password" autocomplete="current-password" minlength="6" required placeholder="Your 360 password">
          </div>
          <button id="auth-submit" class="primary-button" type="submit">Sign in</button>
          <p id="auth-status" class="auth-status" role="status" aria-live="polite"></p>
        </form>
        <p class="auth-note">360 OS does not create a separate OS password or identity.</p>
      </section>
    </main>
  `;
}
