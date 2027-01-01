import { invoke } from "@tauri-apps/api/core";
import registryData from "../../apps/registry.json";
import { icon } from "./icons";
import { mountTerminal, shutdownGuest } from "../apps/terminal";
import { mountFiles } from "../apps/files";
import { mountTaskManager } from "../apps/task-manager";
import type { AppDefinition, OSUser } from "./types";

const registry = registryData as AppDefinition[];
const openWindows = new Map<string, HTMLElement>();
const appDisposers = new Map<string, () => void>();
let activeAppId: string | null = null;
let highestZIndex = 20;
let clockTimer: number | undefined;
let desktopListeners: AbortController | null = null;

export function disposeDesktop(root: HTMLElement): void {
  if (clockTimer !== undefined) {
    window.clearInterval(clockTimer);
    clockTimer = undefined;
  }

  desktopListeners?.abort();
  desktopListeners = null;

  appDisposers.forEach(dispose => dispose());
  appDisposers.clear();
  openWindows.clear();
  activeAppId = null;
  root.querySelectorAll(".os-window").forEach(windowElement => windowElement.remove());

  void Promise.all([
    invoke("close_orbit"),
    shutdownGuest()
  ]).catch(error => {
    showDesktopNotice(root, error instanceof Error ? error.message : String(error));
  });
}

export function mountDesktop(root: HTMLElement, user: OSUser): void {
  if (clockTimer !== undefined) window.clearInterval(clockTimer);
  desktopListeners?.abort();
  desktopListeners = new AbortController();
  appDisposers.forEach(dispose => dispose());
  appDisposers.clear();

  root.innerHTML = `
    <main class="desktop" data-style="signature">
      <div class="desktop-wallpaper"></div>
      <header class="desktop-header">
        <div class="desktop-brand"><span class="brand-mark">360</span><span>OS</span></div>
        <div class="desktop-header-right"><span id="desktop-date"></span><span id="desktop-clock"></span></div>
      </header>
      <section id="desktop-icons" class="desktop-icons" aria-label="Desktop apps">
        ${registry.filter(app => app.launchable && app.kind === "builtin").map(app => `
          <button class="desktop-icon" type="button" data-open-app="${app.id}">
            <span class="desktop-icon-art">${icon(app.icon)}</span><span>${app.name}</span>
          </button>
        `).join("")}
      </section>
      <section id="window-layer" class="window-layer" aria-label="Application windows"></section>
      <div id="desktop-notice" class="desktop-notice" role="status" aria-live="polite"></div>
      <nav class="taskbar" aria-label="Desktop taskbar">
        <button id="start-button" class="start-button" type="button" aria-label="Open app menu" aria-expanded="false"><span class="start-mark">360</span></button>
        <div id="taskbar-apps" class="taskbar-apps"></div>
        <div class="taskbar-tray">
          <button id="taskbar-user" class="taskbar-user" type="button" aria-label="Account options">
            <span class="user-avatar">${escapeHtml(user.displayName.slice(0, 1).toUpperCase() || "3")}</span>
            <span class="taskbar-user-name">${escapeHtml(user.displayName)}</span>
          </button>
        </div>
      </nav>
      <section id="start-menu" class="start-menu" aria-label="Start menu" hidden>
        <div class="start-menu-heading"><div><h2>Applications</h2><p>Open something to get started.</p></div><span class="start-menu-mark">360</span></div>
        <div class="start-menu-list">
          ${registry.filter(app => app.kind === "builtin").map(app => `
            <button class="start-app" type="button" data-open-app="${app.id}" ${app.launchable ? "" : "disabled"}>
              <span class="start-app-icon">${icon(app.icon)}</span>
              <span class="start-app-copy"><strong>${escapeHtml(app.name)}</strong><small>${escapeHtml(app.description)}</small></span>
              ${app.launchable ? "" : '<span class="coming-soon">Soon</span>'}
            </button>
          `).join("")}
        </div>
        <div class="start-menu-footer"><span class="start-user-name">${escapeHtml(user.displayName)}</span><button id="sign-out-button" type="button" class="sign-out-button">Sign out</button></div>
      </section>
      <div id="run-dialog-backdrop" class="run-dialog-backdrop" hidden>
        <section id="run-dialog" class="run-dialog" role="dialog" aria-modal="true" aria-labelledby="run-dialog-title">
          <header class="run-dialog-header"><span class="run-dialog-mark">360</span><h2 id="run-dialog-title">Run</h2></header>
          <form id="run-dialog-form">
            <label for="run-dialog-input">Open an application or address</label>
            <input id="run-dialog-input" name="command" type="text" autocomplete="off" spellcheck="false" placeholder="App name or https://example.com">
            <p>Enter an app name such as Terminal, Files, Settings, or a web address.</p>
            <div class="run-dialog-actions">
              <button id="run-dialog-cancel" type="button" class="secondary-button">Cancel</button>
              <button type="submit" class="run-dialog-open">Open</button>
            </div>
          </form>
        </section>
      </div>
    </main>
  `;

  openWindows.clear();
  activeAppId = null;
  highestZIndex = 20;

  const desktop = root.querySelector<HTMLElement>(".desktop");
  const savedTheme = localStorage.getItem("360os:theme");
  const availableThemes = ["dark", "light", "ocean", "graphite"];
  const initialTheme = savedTheme && availableThemes.includes(savedTheme) ? savedTheme : "dark";
  desktop?.setAttribute("data-theme", initialTheme);

  const clock = root.querySelector<HTMLElement>("#desktop-clock");
  const date = root.querySelector<HTMLElement>("#desktop-date");
  const updateClock = (): void => {
    const now = new Date();
    if (clock) clock.textContent = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(now);
    if (date) date.textContent = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(now);
  };

  updateClock();
  clockTimer = window.setInterval(updateClock, 15000);

  root.querySelectorAll<HTMLElement>("[data-open-app]").forEach(button => {
    button.addEventListener("click", () => {
      const appId = button.dataset.openApp;
      if (appId) launchApp(root, appId, user);
      closeStartMenu(root);
    });
  });

  root.querySelector<HTMLButtonElement>("#start-button")?.addEventListener("click", () => toggleStartMenu(root));
  root.querySelector<HTMLButtonElement>("#taskbar-user")?.addEventListener("click", () => toggleStartMenu(root));
  root.querySelector<HTMLButtonElement>("#sign-out-button")?.addEventListener("click", () => {
    window.dispatchEvent(new CustomEvent("360os:request-sign-out"));
  });

  root.addEventListener("pointerdown", event => {
    if (!(event.target instanceof Element)) return;
    const menu = root.querySelector<HTMLElement>("#start-menu");
    const startButton = root.querySelector<HTMLElement>("#start-button");
    if (menu && !menu.hidden && !menu.contains(event.target) && !startButton?.contains(event.target)) closeStartMenu(root);
  }, { signal: desktopListeners.signal });

  root.querySelector<HTMLButtonElement>("#run-dialog-cancel")?.addEventListener("click", () => closeRunDialog(root));
  root.querySelector<HTMLElement>("#run-dialog-backdrop")?.addEventListener("pointerdown", event => {
    if (event.target === event.currentTarget) closeRunDialog(root);
  });
  root.querySelector<HTMLFormElement>("#run-dialog-form")?.addEventListener("submit", event => {
    event.preventDefault();
    const input = root.querySelector<HTMLInputElement>("#run-dialog-input");
    if (input) executeRunCommand(root, user, input.value);
  });

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      closeRunDialog(root);
      closeStartMenu(root);
    }
    if ((event.metaKey && event.key.toLowerCase() === "r") || (event.altKey && event.key === "F2")) {
      event.preventDefault();
      openRunDialog(root);
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === " ") {
      event.preventDefault();
      toggleStartMenu(root);
    }
  }, { signal: desktopListeners.signal });
}

function launchApp(root: HTMLElement, appId: string, user: OSUser, initialUrl?: string): void {
  const definition = registry.find(app => app.id === appId);
  if (!definition || !definition.launchable) return;

  const existing = openWindows.get(appId);
  if (existing) {
    existing.classList.remove("minimized");
    if (appId === "browser") launchEmbeddedOrbit(existing, initialUrl);
    focusWindow(existing, appId);
    return;
  }

  const layer = root.querySelector<HTMLElement>("#window-layer");
  const taskbar = root.querySelector<HTMLElement>("#taskbar-apps");
  if (!layer || !taskbar) return;

  const windowElement = document.createElement("section");
  windowElement.className = "os-window";
  windowElement.dataset.appId = appId;
  windowElement.style.left = `${140 + openWindows.size * 34}px`;
  windowElement.style.top = `${76 + openWindows.size * 28}px`;
  windowElement.style.zIndex = String(++highestZIndex);
  windowElement.innerHTML = `
    <header class="window-titlebar">
      <span class="window-app-icon">${icon(definition.icon)}</span>
      <span class="window-title">${escapeHtml(definition.name)}</span>
      <div class="window-controls">
        <button type="button" class="window-control close" data-window-action="close" aria-label="Close">${icon("close")}</button>
        <button type="button" class="window-control" data-window-action="minimize" aria-label="Minimize">${icon("minimize")}</button>
        <button type="button" class="window-control" data-window-action="maximize" aria-label="Maximize">${icon("maximize")}</button>
      </div>
    </header>
    <div class="window-content">${renderAppContent(definition)}</div>
    <div class="window-resize-handle" aria-hidden="true"></div>
  `;

  layer.append(windowElement);
  openWindows.set(appId, windowElement);

  if (appId === "terminal") {
    const terminalHost = windowElement.querySelector<HTMLElement>(".terminal-mount");
    if (terminalHost) {
      void mountTerminal(terminalHost, user).then(dispose => {
        if (windowElement.isConnected) {
          appDisposers.set(appId, dispose);
        } else {
          dispose();
        }
      });
    }
  }

  if (appId === "files") {
    const filesHost = windowElement.querySelector<HTMLElement>(".files-mount");
    if (filesHost) {
      void mountFiles(filesHost, user).then(dispose => {
        if (windowElement.isConnected) {
          appDisposers.set(appId, dispose);
        } else {
          dispose();
        }
      }).catch(error => {
        filesHost.textContent = error instanceof Error ? error.message : String(error);
      });
    }
  }

  if (appId === "task-manager") {
    const taskManagerHost = windowElement.querySelector<HTMLElement>(".task-manager-mount");
    if (taskManagerHost) {
      void mountTaskManager(taskManagerHost, user).then(dispose => {
        if (windowElement.isConnected) {
          appDisposers.set(appId, dispose);
        } else {
          dispose();
        }
      }).catch(error => {
        taskManagerHost.textContent = error instanceof Error ? error.message : String(error);
      });
    }
  }

  if (appId === "browser") {
    launchEmbeddedOrbit(windowElement, initialUrl);
  }

  createTaskbarButton(taskbar, definition);
  focusWindow(windowElement, appId);
  wireWindow(root, windowElement, appId);
}

function renderAppContent(app: AppDefinition): string {
  switch (app.id) {
    case "files":
      return `<div class="files-mount"></div>`;
    case "task-manager":
      return `<div class="task-manager-mount"></div>`;
    case "terminal":
      return `<div class="app-page app-terminal"><div class="terminal-toolbar"><span class="terminal-dot"></span><span>Linux terminal</span><span class="terminal-state" id="terminal-state">Starting</span></div><div class="terminal-mount"></div></div>`;
    case "browser":
      return `<div class="browser-mount" aria-label="Orbit browser"></div>`;
    case "settings":
      return `<div class="app-page"><div class="app-page-heading"><h2>Settings</h2><p>Make 360 OS work the way you do.</p></div><div class="settings-list">
        <div class="settings-row"><div><strong>Appearance</strong><p>Choose the desktop theme.</p></div><select id="theme-select" aria-label="Desktop theme"><option value="dark">Dark</option><option value="light">Light</option><option value="ocean">Ocean</option><option value="graphite">Graphite</option></select></div>
        <div class="settings-row"><div><strong>Account</strong><p>Connected through your 360 account.</p></div><span class="settings-value">360 account</span></div>
        <div class="settings-row settings-network-row"><div><strong>Linux networking</strong><p>Wisp proxy used by apt and Linux network commands.</p></div><div class="settings-network-control"><input id="guest-wisp-url" type="url" spellcheck="false" placeholder="wss://your-wisp-server/"><button id="save-guest-wisp" type="button">Save</button></div></div>
        <p id="guest-wisp-status" class="settings-note">A Wisp endpoint is required to enable network access inside the Linux guest.</p>
        <div class="settings-row"><div><strong>Version</strong><p>Desktop foundation</p></div><span class="settings-value">0.1.0</span></div></div></div>`;
    case "app-center":
      return `<div class="app-page"><div class="app-page-heading"><h2>App Center</h2><p>Applications registered with 360 OS.</p></div><div class="registry-list">${registry.map(item => `
        <div class="registry-row"><span class="registry-icon">${icon(item.icon)}</span><div class="registry-copy"><strong>${escapeHtml(item.name)}</strong><p>${escapeHtml(item.description)}</p></div><span class="registry-state">${item.launchable ? "Installed" : "Coming soon"}</span></div>
      `).join("")}</div></div>`;
    case "system-info":
      return `<div class="app-page"><div class="app-page-heading"><h2>System information</h2><p>About this 360 OS installation.</p></div><dl class="system-info-list"><div><dt>Product</dt><dd>360 OS</dd></div><div><dt>Desktop</dt><dd>Tauri</dd></div><div><dt>Runtime</dt><dd>WebAssembly Linux</dd></div><div><dt>Version</dt><dd>0.1.0 foundation</dd></div></dl></div>`;
    default:
      return '<div class="empty-state"><h3>Application unavailable</h3></div>';
  }
}

function createTaskbarButton(taskbar: HTMLElement, app: AppDefinition): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "taskbar-app";
  button.dataset.appId = app.id;
  button.innerHTML = `${icon(app.icon)}<span>${escapeHtml(app.name)}</span>`;
  button.addEventListener("click", () => {
    const windowElement = openWindows.get(app.id);
    if (!windowElement) return;
    if (activeAppId === app.id && !windowElement.classList.contains("minimized")) {
      windowElement.classList.add("minimized");
      if (app.id === "browser") updateOrbitBounds(windowElement, false);
      activeAppId = null;
      syncTaskbar(taskbar.closest(".desktop")?.parentElement);
    } else {
      windowElement.classList.remove("minimized");
      focusWindow(windowElement, app.id);
    }
  });
  taskbar.append(button);
}

function wireWindow(root: HTMLElement, windowElement: HTMLElement, appId: string): void {
  const titlebar = windowElement.querySelector<HTMLElement>(".window-titlebar");
  const controls = windowElement.querySelectorAll<HTMLButtonElement>("[data-window-action]");
  const resizeHandle = windowElement.querySelector<HTMLElement>(".window-resize-handle");

  titlebar?.addEventListener("pointerdown", event => {
    if ((event.target as HTMLElement).closest("button") || windowElement.classList.contains("maximized")) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startLeft = windowElement.offsetLeft;
    const startTop = windowElement.offsetTop;
    focusWindow(windowElement, appId);
    titlebar.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent): void => {
      const maxLeft = Math.max(0, windowElement.parentElement!.clientWidth - 160);
      const maxTop = Math.max(0, windowElement.parentElement!.clientHeight - 80);
      windowElement.style.left = `${Math.max(0, Math.min(maxLeft, startLeft + moveEvent.clientX - startX))}px`;
      windowElement.style.top = `${Math.max(0, Math.min(maxTop, startTop + moveEvent.clientY - startY))}px`;
      if (appId === "browser") scheduleOrbitBounds(windowElement, true);
    };
    const finish = (): void => {
      titlebar.removeEventListener("pointermove", move);
      titlebar.removeEventListener("pointerup", finish);
      titlebar.removeEventListener("pointercancel", finish);
    };
    titlebar.addEventListener("pointermove", move);
    titlebar.addEventListener("pointerup", finish);
    titlebar.addEventListener("pointercancel", finish);
  });

  resizeHandle?.addEventListener("pointerdown", event => {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = windowElement.offsetWidth;
    const startHeight = windowElement.offsetHeight;
    resizeHandle.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent): void => {
      const maxWidth = windowElement.parentElement!.clientWidth - windowElement.offsetLeft;
      const maxHeight = windowElement.parentElement!.clientHeight - windowElement.offsetTop;
      windowElement.style.width = `${Math.max(320, Math.min(maxWidth, startWidth + moveEvent.clientX - startX))}px`;
      windowElement.style.height = `${Math.max(220, Math.min(maxHeight, startHeight + moveEvent.clientY - startY))}px`;
      if (appId === "browser") scheduleOrbitBounds(windowElement, true);
    };
    const finish = (): void => {
      resizeHandle.removeEventListener("pointermove", move);
      resizeHandle.removeEventListener("pointerup", finish);
      resizeHandle.removeEventListener("pointercancel", finish);
    };
    resizeHandle.addEventListener("pointermove", move);
    resizeHandle.addEventListener("pointerup", finish);
    resizeHandle.addEventListener("pointercancel", finish);
  });

  controls.forEach(button => {
    button.addEventListener("click", () => {
      const action = button.dataset.windowAction;
      if (action === "close") {
        closeWindow(root, appId);
      } else if (action === "minimize") {
        windowElement.classList.add("minimized");
        if (appId === "browser") updateOrbitBounds(windowElement, false);
        if (activeAppId === appId) activeAppId = null;
        syncTaskbar(root);
      } else if (action === "maximize") {
        windowElement.classList.toggle("maximized");
        button.setAttribute("aria-pressed", String(windowElement.classList.contains("maximized")));
        if (appId === "browser") scheduleOrbitBounds(windowElement, true);
      }
    });
  });

  windowElement.addEventListener("pointerdown", () => focusWindow(windowElement, appId));
  const themeSelect = windowElement.querySelector<HTMLSelectElement>("#theme-select");
  if (themeSelect) {
    themeSelect.value = root.querySelector<HTMLElement>(".desktop")?.dataset.theme ?? "dark";
    themeSelect.addEventListener("change", event => {
      const theme = (event.target as HTMLSelectElement).value;
      if (!["dark", "light", "ocean", "graphite"].includes(theme)) return;
      root.querySelector<HTMLElement>(".desktop")?.setAttribute("data-theme", theme);
      localStorage.setItem("360os:theme", theme);
    });
  }

  const guestWispInput = windowElement.querySelector<HTMLInputElement>("#guest-wisp-url");
  const guestWispSave = windowElement.querySelector<HTMLButtonElement>("#save-guest-wisp");
  const guestWispStatus = windowElement.querySelector<HTMLElement>("#guest-wisp-status");
  if (guestWispInput && guestWispSave) {
    guestWispInput.value = localStorage.getItem("360os:guest-wisp-url") ?? "";
    guestWispStatus && (guestWispStatus.textContent = guestWispInput.value
      ? "A proxy is saved. Restart 360 OS to apply it to the Linux guest."
      : "A Wisp endpoint is required to enable network access inside the Linux guest.");
    guestWispSave.addEventListener("click", () => {
      const value = guestWispInput.value.trim();
      if (value) {
        try {
          const url = new URL(value);
          const localDevelopment = url.protocol === "ws:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
          if (url.protocol !== "wss:" && !localDevelopment) {
            throw new Error("Use a secure wss:// endpoint. ws:// is allowed only for localhost development.");
          }
        } catch (error) {
          guestWispStatus && (guestWispStatus.textContent = error instanceof Error ? error.message : "Enter a valid Wisp URL.");
          return;
        }
        localStorage.setItem("360os:guest-wisp-url", value);
      } else {
        localStorage.removeItem("360os:guest-wisp-url");
      }
      if (guestWispStatus) {
        guestWispStatus.textContent = value
          ? "Saved. Restart 360 OS to apply this proxy to the Linux guest."
          : "Proxy cleared. Restart 360 OS to apply the change.";
      }
    });
  }
}

function openRunDialog(root: HTMLElement): void {
  closeStartMenu(root);
  const backdrop = root.querySelector<HTMLElement>("#run-dialog-backdrop");
  const input = root.querySelector<HTMLInputElement>("#run-dialog-input");
  if (!backdrop || !input) return;
  backdrop.hidden = false;
  input.value = "";
  input.focus();
  const browserWindow = openWindows.get("browser");
  if (browserWindow) updateOrbitBounds(browserWindow, false);
}

function closeRunDialog(root: HTMLElement): void {
  const backdrop = root.querySelector<HTMLElement>("#run-dialog-backdrop");
  if (backdrop) backdrop.hidden = true;
  if (activeAppId === "browser") {
    const browserWindow = openWindows.get("browser");
    if (browserWindow) updateOrbitBounds(browserWindow, true);
  }
}

function executeRunCommand(root: HTMLElement, user: OSUser, value: string): void {
  const command = value.trim();
  if (!command) return;

  const app = registry.find(item =>
    item.launchable &&
    (item.id.toLowerCase() === command.toLowerCase() || item.name.toLowerCase() === command.toLowerCase())
  );

  if (app) {
    closeRunDialog(root);
    launchApp(root, app.id, user);
    return;
  }

  let address = command;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) {
    address = "https://" + address;
  }

  try {
    const parsed = new URL(address);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      closeRunDialog(root);
      launchApp(root, "browser", user, parsed.toString());
      return;
    }
  } catch {
    // The input was not a valid URL; do not interpret it as a shell command.
  }

  showDesktopNotice(root, "No installed application or valid web address matches that entry.");
}

let orbitBoundsFrame = 0;

function getOrbitBounds(windowElement: HTMLElement): { x: number; y: number; width: number; height: number } | null {
  const host = windowElement.querySelector<HTMLElement>(".browser-mount");
  if (!host) return null;

  const rect = host.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  const x = Math.round(rect.left * scale);
  const y = Math.round(rect.top * scale);
  const width = Math.max(1, Math.round(rect.width * scale));
  const height = Math.max(1, Math.round(rect.height * scale));

  if (width < 2 || height < 2) return null;
  return { x, y, width, height };
}

function launchEmbeddedOrbit(windowElement: HTMLElement, url?: string): void {
  const bounds = getOrbitBounds(windowElement);
  if (!bounds) return;

  void invoke("launch_orbit_embedded", {
    ...bounds,
    url: url ?? null
  }).catch(error => {
    const host = windowElement.querySelector<HTMLElement>(".browser-mount");
    if (host) {
      host.innerHTML = `<div class="browser-embed-error"><h2>Orbit could not start</h2><p>${escapeHtml(error instanceof Error ? error.message : String(error))}</p></div>`;
    }
  });
}

function updateOrbitBounds(windowElement: HTMLElement, visible: boolean): void {
  const bounds = getOrbitBounds(windowElement);
  if (!bounds) {
    void invoke("set_orbit_bounds", { x: 0, y: 0, width: 0, height: 0, visible: false }).catch(() => undefined);
    return;
  }

  void invoke("set_orbit_bounds", { ...bounds, visible }).catch(error => {
    showDesktopNotice(windowElement.closest<HTMLElement>(".desktop") ?? document.body, error instanceof Error ? error.message : String(error));
  });
}

function scheduleOrbitBounds(windowElement: HTMLElement, visible: boolean): void {
  if (orbitBoundsFrame) cancelAnimationFrame(orbitBoundsFrame);
  orbitBoundsFrame = requestAnimationFrame(() => {
    orbitBoundsFrame = 0;
    updateOrbitBounds(windowElement, visible);
  });
}

function showDesktopNotice(root: HTMLElement, message: string): void {
  const notice = root.querySelector<HTMLElement>("#desktop-notice");
  if (notice) notice.textContent = message;
}

function focusWindow(windowElement: HTMLElement, appId: string): void {
  highestZIndex += 1;
  windowElement.style.zIndex = String(highestZIndex);
  activeAppId = appId;
  syncTaskbar(windowElement.closest(".desktop")?.parentElement);

  const browserWindow = openWindows.get("browser");
  if (browserWindow) {
    updateOrbitBounds(browserWindow, appId === "browser" && !browserWindow.classList.contains("minimized"));
  }
}

function closeWindow(root: HTMLElement, appId: string): void {
  const windowElement = openWindows.get(appId);
  if (!windowElement) return;
  if (appId === "browser") {
    updateOrbitBounds(windowElement, false);
    void invoke("close_orbit").catch(error => {
      showDesktopNotice(root, error instanceof Error ? error.message : String(error));
    });
  }
  appDisposers.get(appId)?.();
  appDisposers.delete(appId);
  windowElement.remove();
  openWindows.delete(appId);
  root.querySelector<HTMLElement>(`.taskbar-app[data-app-id="${appId}"]`)?.remove();
  if (activeAppId === appId) activeAppId = null;
  syncTaskbar(root);
}

function syncTaskbar(root: Element | null | undefined): void {
  root?.querySelectorAll<HTMLElement>(".taskbar-app").forEach(button => {
    const appId = button.dataset.appId;
    const windowElement = appId ? openWindows.get(appId) : undefined;
    button.classList.toggle("active", Boolean(appId && appId === activeAppId && windowElement && !windowElement.classList.contains("minimized")));
  });
}

function toggleStartMenu(root: HTMLElement): void {
  const menu = root.querySelector<HTMLElement>("#start-menu");
  const button = root.querySelector<HTMLButtonElement>("#start-button");
  if (!menu || !button) return;
  menu.hidden = !menu.hidden;
  button.setAttribute("aria-expanded", String(!menu.hidden));

  const browserWindow = openWindows.get("browser");
  if (browserWindow) {
    updateOrbitBounds(browserWindow, menu.hidden && activeAppId === "browser");
  }
}

function closeStartMenu(root: HTMLElement): void {
  const menu = root.querySelector<HTMLElement>("#start-menu");
  const button = root.querySelector<HTMLButtonElement>("#start-button");
  if (menu) menu.hidden = true;
  button?.setAttribute("aria-expanded", "false");

  const browserWindow = openWindows.get("browser");
  if (browserWindow && activeAppId === "browser") {
    updateOrbitBounds(browserWindow, true);
  }
}

function escapeHtml(value: string): string {
  const replacements: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  };
  return value.replace(/[&<>"']/g, character => replacements[character] ?? character);
}
