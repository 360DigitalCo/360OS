import "./styles/tokens.css";
import "./styles/app.css";
import { createAuthSession } from "./auth/session";
import { mountTurnstile, type TurnstileWidget } from "./auth/turnstile";
import { mountDesktop } from "./os/desktop";
import type { OSUser } from "./os/types";

const appElement = document.querySelector<HTMLDivElement>("#app");

if (!appElement) {
  throw new Error("The 360 OS application root is missing.");
}

const app: HTMLDivElement = appElement;

let authMode: "sign-in" | "sign-up" = "sign-in";
let turnstileWidget: TurnstileWidget | null = null;

function setAuthStatus(message: string, tone: "neutral" | "success" | "error" = "error"): void {
  const status = app.querySelector<HTMLElement>("#auth-status");
  if (status) {
    status.textContent = message;
    status.dataset.tone = tone;
  }
}

function removeTurnstile(): void {
  turnstileWidget?.remove();
  turnstileWidget = null;
}

const auth = createAuthSession({
  onAuthenticated(user: OSUser): void {
    removeTurnstile();
    mountDesktop(app, user);
  },
  onSignedOut(): void {
    renderAuthScreen();
  },
  onStatus(message, tone): void {
    const status = app.querySelector<HTMLElement>("#auth-status");
    if (status) {
      status.textContent = message;
      status.dataset.tone = tone;
    }
  },
  onBusy(busy): void {
    const submit = app.querySelector<HTMLButtonElement>("#auth-submit");
    if (submit) {
      submit.disabled = busy;
      submit.setAttribute("aria-busy", String(busy));
    }
  }
});

function renderAuthScreen(): void {
  removeTurnstile();

  app.innerHTML = `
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
          <button id="sign-in-tab" class="auth-tab" type="button" role="tab">Sign in</button>
          <button id="sign-up-tab" class="auth-tab" type="button" role="tab">Create account</button>
        </div>
        <div class="auth-copy">
          <h2 id="auth-title"></h2>
          <p id="auth-description"></p>
        </div>
        <form id="auth-form" class="auth-form">
          <div id="username-field" class="field">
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
          <div class="turnstile-field">
            <div class="turnstile-label">Security verification</div>
            <div id="turnstile-widget" class="turnstile-widget" aria-label="Cloudflare security verification"></div>
          </div>
          <button id="auth-submit" class="primary-button" type="submit"></button>
          <p id="auth-status" class="auth-status" role="status" aria-live="polite"></p>
        </form>
        <p class="auth-note">360 OS uses your existing 360 account. It does not create a separate OS password.</p>
      </section>
    </main>
  `;

  const signInTab = app.querySelector<HTMLButtonElement>("#sign-in-tab");
  const signUpTab = app.querySelector<HTMLButtonElement>("#sign-up-tab");
  const form = app.querySelector<HTMLFormElement>("#auth-form");
  const usernameField = app.querySelector<HTMLElement>("#username-field");
  const usernameInput = app.querySelector<HTMLInputElement>("#account-username");
  const passwordInput = app.querySelector<HTMLInputElement>("#account-password");
  const turnstileHost = app.querySelector<HTMLElement>("#turnstile-widget");

  function setMode(mode: "sign-in" | "sign-up"): void {
    turnstileWidget?.reset();
    authMode = mode;
    const signingUp = mode === "sign-up";

    signInTab?.classList.toggle("active", !signingUp);
    signUpTab?.classList.toggle("active", signingUp);
    signInTab?.setAttribute("aria-selected", String(!signingUp));
    signUpTab?.setAttribute("aria-selected", String(signingUp));

    if (usernameField) usernameField.hidden = !signingUp;
    if (usernameInput) usernameInput.required = signingUp;
    if (passwordInput) passwordInput.autocomplete = signingUp ? "new-password" : "current-password";

    const title = app.querySelector<HTMLElement>("#auth-title");
    const description = app.querySelector<HTMLElement>("#auth-description");
    const submit = app.querySelector<HTMLButtonElement>("#auth-submit");
    if (title) title.textContent = signingUp ? "Create your 360 account" : "Sign in to 360";
    if (description) {
      description.textContent = signingUp
        ? "Use the account you will also use across 360."
        : "Your 360 account is your 360 OS account.";
    }
    if (submit) submit.textContent = signingUp ? "Create 360 account" : "Sign in";
    const status = app.querySelector<HTMLElement>("#auth-status");
    if (status) {
      status.textContent = "";
      status.dataset.tone = "neutral";
    }
  }

  setMode(authMode);

  if (turnstileHost) {
    setAuthStatus("Loading security verification…", "neutral");
    void mountTurnstile(turnstileHost, {
      onExpired(): void {
        setAuthStatus("The security check expired. Complete it again to continue.");
      },
      onError(errorCode): void {
        setAuthStatus("Cloudflare verification failed (" + errorCode + "). Retry the check or review the Turnstile domain settings.");
      }
    }).then(widget => {
      if (turnstileHost.isConnected) {
        turnstileWidget = widget;
        setAuthStatus("Complete the security check to continue.", "neutral");
      } else {
        widget.remove();
      }
    }).catch(error => {
      setAuthStatus(error instanceof Error ? error.message : "Security verification is unavailable.");
    });
  }

  signInTab?.addEventListener("click", () => setMode("sign-in"));
  signUpTab?.addEventListener("click", () => setMode("sign-up"));

  form?.addEventListener("submit", event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const captchaToken = turnstileWidget?.getToken();
    if (!captchaToken) {
      setAuthStatus(turnstileWidget
        ? "Complete the security check before continuing."
        : "Security verification is still loading or unavailable. Check your connection and retry.");
      return;
    }

    const values = new FormData(form);
    void auth.submit({
      mode: authMode,
      email: String(values.get("email") ?? "").trim(),
      password: String(values.get("password") ?? ""),
      username: String(values.get("username") ?? ""),
      captchaToken
    }).finally(() => {
      turnstileWidget?.reset();
    });
  });

}

window.addEventListener("360os:request-sign-out", () => {
  void auth.signOut();
});

renderAuthScreen();
void auth.restore();
