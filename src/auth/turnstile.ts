const TURNSTILE_SCRIPT_ID = "cloudflare-turnstile-api";
const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_SITE_KEY = "0x4AAAAAAFkrpeNNuDpfEolT";
const TURNSTILE_LOAD_TIMEOUT_MS = 15000;

interface TurnstileRenderOptions {
  sitekey: string;
  theme: "auto" | "light" | "dark";
  size: "normal";
  appearance: "always";
  callback(token: string): void;
  "expired-callback"(): void;
  "error-callback"(errorCode: string): void;
}

interface TurnstileApi {
  ready(callback: () => void): void;
  render(container: HTMLElement, options: TurnstileRenderOptions): string;
  getResponse(widgetId: string): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface TurnstileWidget {
  getToken(): string | null;
  reset(): void;
  remove(): void;
}

export interface TurnstileCallbacks {
  onExpired?(): void;
  onError?(message: string): void;
}

let turnstilePromise: Promise<TurnstileApi> | null = null;

function waitForTurnstile(api: TurnstileApi): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error("Cloudflare Turnstile did not become ready in time."));
    }, TURNSTILE_LOAD_TIMEOUT_MS);

    try {
      api.ready(() => {
        window.clearTimeout(timeout);
        resolve(api);
      });
    } catch (error) {
      window.clearTimeout(timeout);
      reject(error);
    }
  });
}

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) {
    return waitForTurnstile(window.turnstile);
  }

  if (!turnstilePromise) {
    turnstilePromise = new Promise<TurnstileApi>((resolve, reject) => {
      let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;

      if (script?.dataset.loadState === "loaded" && !window.turnstile) {
        script.remove();
        script = null;
      }

      let settled = false;
      const timeout = window.setTimeout(() => {
        finish(new Error("Cloudflare Turnstile could not be loaded. Check the network connection and the Turnstile domain allowlist."));
      }, TURNSTILE_LOAD_TIMEOUT_MS);

      const finish = (error?: Error, api?: TurnstileApi): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);

        if (error) {
          if (script) {
            script.dataset.loadState = "failed";
          }
          reject(error);
          return;
        }

        if (!api) {
          reject(new Error("Cloudflare Turnstile loaded without exposing its API."));
          return;
        }

        void waitForTurnstile(api).then(resolve, reject);
      };

      const handleLoad = (): void => {
        const api = window.turnstile;
        if (!api) {
          finish(new Error("Cloudflare Turnstile loaded without exposing its API."));
          return;
        }
        if (script) script.dataset.loadState = "loaded";
        finish(undefined, api);
      };

      const handleError = (): void => {
        finish(new Error("Cloudflare Turnstile could not be downloaded. Check your connection and content blockers."));
      };

      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        script.dataset.loadState = "loading";
        script.addEventListener("load", handleLoad, { once: true });
        script.addEventListener("error", handleError, { once: true });
        document.head.append(script);
        return;
      }

      script.addEventListener("load", handleLoad, { once: true });
      script.addEventListener("error", handleError, { once: true });

      if (window.turnstile) {
        handleLoad();
      } else if (script.dataset.loadState !== "loading") {
        script.remove();
        const replacement = document.createElement("script");
        replacement.id = TURNSTILE_SCRIPT_ID;
        replacement.src = TURNSTILE_SCRIPT_URL;
        replacement.async = true;
        replacement.defer = true;
        replacement.dataset.loadState = "loading";
        replacement.addEventListener("load", handleLoad, { once: true });
        replacement.addEventListener("error", handleError, { once: true });
        script = replacement;
        document.head.append(replacement);
      }
    }).catch(error => {
      turnstilePromise = null;
      throw error;
    });
  }

  return turnstilePromise;
}

export async function mountTurnstile(
  container: HTMLElement,
  callbacks: TurnstileCallbacks = {}
): Promise<TurnstileWidget> {
  const api = await loadTurnstile();

  if (!container.isConnected) {
    throw new Error("The security verification panel is no longer available.");
  }

  let token: string | null = null;
  let removed = false;
  let widgetId: string;

  try {
    widgetId = api.render(container, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: "auto",
      size: "normal",
      appearance: "always",
      callback(value): void {
        token = value;
      },
      "expired-callback"(): void {
        token = null;
        callbacks.onExpired?.();
      },
      "error-callback"(errorCode): void {
        token = null;
        callbacks.onError?.(errorCode);
      }
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Cloudflare Turnstile could not render the security check.");
  }

  if (!widgetId) {
    throw new Error("Cloudflare Turnstile did not create a verification widget.");
  }

  return {
    getToken(): string | null {
      if (removed) return null;
      return token || api.getResponse(widgetId) || null;
    },
    reset(): void {
      if (removed) return;
      token = null;
      api.reset(widgetId);
    },
    remove(): void {
      if (removed) return;
      removed = true;
      token = null;
      api.remove(widgetId);
    }
  };
}
