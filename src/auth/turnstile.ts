const TURNSTILE_SCRIPT_ID = "cloudflare-turnstile-api";
const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_SITE_KEY = "0x4AAAAAAFkrpeNNuDpfEolT";

interface TurnstileRenderOptions {
  sitekey: string;
  theme: "auto" | "light" | "dark";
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

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) {
    return new Promise(resolve => window.turnstile!.ready(() => resolve(window.turnstile!)));
  }

  if (!turnstilePromise) {
    turnstilePromise = new Promise((resolve, reject) => {
      let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;

      const handleLoad = (): void => {
        const api = window.turnstile;
        if (!api) {
          turnstilePromise = null;
          reject(new Error("Cloudflare Turnstile loaded without its API."));
          return;
        }

        api.ready(() => resolve(api));
      };

      const handleError = (): void => {
        turnstilePromise = null;
        reject(new Error("Cloudflare Turnstile could not be loaded."));
      };

      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        script.addEventListener("load", handleLoad, { once: true });
        script.addEventListener("error", handleError, { once: true });
        document.head.append(script);
        return;
      }

      script.addEventListener("load", handleLoad, { once: true });
      script.addEventListener("error", handleError, { once: true });

      if (window.turnstile) {
        handleLoad();
      }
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

  const widgetId = api.render(container, {
    sitekey: TURNSTILE_SITE_KEY,
    theme: "auto",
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
