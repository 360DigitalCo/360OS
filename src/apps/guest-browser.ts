import { createStreamLink, createWland, type Wland } from "wland/client";
import { prepareGuest } from "./terminal";
import type { KernelHandle, Subprocess } from "unkernel/web";
import type { OSUser } from "../os/types";

interface GuestBrowserSession {
  kernel: KernelHandle;
  container: HTMLElement;
  desktop: Wland;
  processes: Set<Subprocess>;
  disposed: boolean;
}

const sessions = new WeakMap<HTMLElement, Promise<GuestBrowserSession>>();
const processOptions = { pty: false as const, user: "user", cwd: "/home/user" };

export async function mountGuestBrowser(container: HTMLElement, user: OSUser, initialUrl?: string): Promise<() => void> {
  const pending = bootGuestBrowser(container, user, initialUrl);
  sessions.set(container, pending);
  let session: GuestBrowserSession;
  try {
    session = await pending;
  } catch (error) {
    if (sessions.get(container) === pending) sessions.delete(container);
    throw error;
  }

  return () => {
    if (sessions.get(container) === pending) sessions.delete(container);
    void disposeSession(session);
  };
}

export async function openGuestBrowserUrl(container: HTMLElement, address: string): Promise<void> {
  const pending = sessions.get(container);
  if (!pending) throw new Error("The guest browser is not ready. Close and reopen its window.");
  const session = await pending;
  if (session.disposed) throw new Error("The guest browser is closing.");
  await spawnOrbit(session, [parseBrowserUrl(address)]);
}

export function showGuestBrowserError(container: HTMLElement, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  container.innerHTML =
    '<div class="browser-guest-error">' +
      '<h2>Orbit could not start inside 360 OS</h2>' +
      '<p>' + escapeHtml(message) + '</p>' +
      '<p>Orbit runs in the Debian guest. Check that this installation includes the Linux browser and that the guest is healthy.</p>' +
    '</div>';
}

async function bootGuestBrowser(container: HTMLElement, user: OSUser, initialUrl?: string): Promise<GuestBrowserSession> {
  const kernel = await prepareGuest(user);
  const vsock = kernel.vsock;
  const shm = kernel.shm;
  if (!vsock) throw new Error("The Linux guest has no vsock transport for its Wayland desktop.");
  if (!shm) throw new Error("The Linux guest has no shared-memory device for its Wayland desktop.");

  let session: GuestBrowserSession | null = null;
  let initialUrlSent = false;
  const desktop = await createWland({
    container,
    link: createStreamLink(vsock.listen(1023)),
    buffers: {
      open: handle => {
        if (handle.kind !== "kwshm") {
          throw new Error("The Wayland relay sent a buffer that is not backed by guest shared memory.");
        }
        return shm.openId(handle.id);
      },
      view(file, offset, length) {
        if (!file.inPlace) return null;
        try { return file.views(offset, length); } catch { return null; }
      },
      read: async (file, offset, destination) => {
        destination.set(await file.read(offset, destination.length));
      },
      close: file => void file.close()
    },
    onWindowsChange() {
      if (!session || initialUrlSent || !initialUrl || !session.desktop.windows().length) return;
      initialUrlSent = true;
      void spawnOrbit(session, [parseBrowserUrl(initialUrl)]).catch(error => {
        if (!session?.disposed) showGuestBrowserError(container, error);
      });
    }
  });

  session = { kernel, container, desktop, processes: new Set(), disposed: false };
  container.dataset.guestBrowserReady = "true";
  try {
    await spawnOrbit(session, ["--new-instance"]);
  } catch (error) {
    desktop.dispose();
    throw error;
  }

  if (initialUrl && desktop.windows().length && !initialUrlSent) {
    initialUrlSent = true;
    await spawnOrbit(session, [parseBrowserUrl(initialUrl)]);
  }
  return session;
}

async function spawnOrbit(session: GuestBrowserSession, args: string[]): Promise<void> {
  if (session.disposed) throw new Error("The guest browser is closing.");
  const process = await session.kernel.spawn(
    "/usr/lib/kw/bin/wland",
    ["/usr/bin/orbit", ...args],
    processOptions
  );

  if (session.disposed) {
    process.kill("SIGTERM");
    await process.close().catch(() => undefined);
    return;
  }

  session.processes.add(process);
  void process.stdout.cancel().catch(() => undefined);
  void process.stderr.cancel().catch(() => undefined);
  void process.ended.then(result => {
    session.processes.delete(process);
    if (session.disposed || (result.type === "exit" && result.code === 0)) return;
    const detail = result.type === "exit"
      ? "Orbit exited with status " + result.code + "."
      : result.type === "signal"
        ? "Orbit was stopped by signal " + result.signal + "."
        : "The Orbit guest process disconnected.";
    showGuestBrowserError(session.container, detail);
  }).catch(error => {
    session.processes.delete(process);
    if (!session.disposed) console.error("[360 OS] Orbit process monitoring failed.", error);
  });
}

async function disposeSession(session: GuestBrowserSession): Promise<void> {
  if (session.disposed) return;
  session.disposed = true;
  session.desktop.dispose();
  const processes = [...session.processes];
  session.processes.clear();
  await Promise.all(processes.map(async process => {
    process.kill("SIGTERM");
    await process.close().catch(() => undefined);
  }));
}

function parseBrowserUrl(address: string): string {
  let parsed: URL;
  try { parsed = new URL(address); } catch { throw new Error("Enter a valid HTTP or HTTPS address."); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Orbit only opens HTTP and HTTPS addresses from 360 OS.");
  }
  return parsed.toString();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character] ?? character);
}
