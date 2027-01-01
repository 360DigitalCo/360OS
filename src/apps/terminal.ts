import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { convertFileSrc } from "@tauri-apps/api/core";
import { resolveResource } from "@tauri-apps/api/path";
import { checkSupport, createKernel, opfsAvailable, serveWasiPrograms } from "unkernel/web";
import type { KernelHandle, Pty } from "unkernel/web";
import type { OSUser } from "../os/types";
import "@xterm/xterm/css/xterm.css";

let kernelPromise: Promise<KernelHandle> | null = null;
let shutdownPromise: Promise<void> | null = null;
let shellConfigPromise: Promise<void> | null = null;
let shellConfigUsername = "";
let wasiServer: ReturnType<typeof serveWasiPrograms> | null = null;

const configuredDistroUrl = import.meta.env.VITE_UNKERNEL_DISTRO_URL?.trim() || "";
const configuredWispUrl = import.meta.env.VITE_UNKERNEL_WISP_URL?.trim() || "";

function getWispUrl(): string {
  const saved = localStorage.getItem("360os:guest-wisp-url")?.trim() || "";
  return saved || configuredWispUrl;
}
let hasDistro = false;
let hasGuestNetwork = false;
let hasGuestAccount = false;
let hasGuestCli = false;
let hasGuestPackageTools = false;
let guestUser = "root";
let guestHome = "/root";

async function resolveDistroUrl(): Promise<string> {
  if (configuredDistroUrl) return configuredDistroUrl;

  try {
    const imagePath = await resolveResource("debian-cli.erofs");
    return convertFileSrc(imagePath);
  } catch {
    return "";
  }
}

function getKernel(): Promise<KernelHandle> {
  if (shutdownPromise) {
    return shutdownPromise.then(() => getKernel());
  }

  if (!kernelPromise) {
    kernelPromise = bootKernel().catch(error => {
      kernelPromise = null;
      throw error;
    });
  }

  return kernelPromise;
}

async function bootKernel(): Promise<KernelHandle> {
  const support = await checkSupport();

  if (!support.ok) {
    throw new Error("This WebView cannot run the Linux kernel: " + support.problems.join("; "));
  }

  const distroUrl = await resolveDistroUrl();
  const wispUrl = getWispUrl();
  hasDistro = Boolean(distroUrl);
  hasGuestNetwork = Boolean(wispUrl);

  const network = wispUrl
    ? { kind: "net" as const, backend: { kind: "wisp" as const, servers: [wispUrl] } }
    : undefined;

  let kernel: KernelHandle;
  try {
    const backend = await opfsAvailable() ? "opfs" : "idb";
    kernel = await createKernel({
      worker: true,
      memoryMiB: 512,
      shm: true,
      distro: distroUrl || undefined,
      net: network,
      disks: [{ kind: "data", template: "bundled", backend }],
      log: message => console.warn("[360 OS kernel]", message)
    });
    console.info("[360 OS] Linux filesystem storage:", backend === "opfs" ? "OPFS files" : "IndexedDB");
  } catch (workerError) {
    console.warn("[360 OS] Worker-backed guest startup failed; retrying with inline IndexedDB storage.", workerError);
    kernel = await createKernel({
      worker: false,
      memoryMiB: 512,
      shm: true,
      distro: distroUrl || undefined,
      net: network,
      disks: [{ kind: "data", template: "bundled" }],
      log: message => console.warn("[360 OS kernel]", message)
    });
  }

  if (hasDistro) {
    const accountCheck = await kernel.exec("id", ["-u", "user"], { user: "root" });
    const cliCheck = await kernel.exec("sh", ["-c", "test -x /usr/bin/360"], { user: "root" });
    const packageToolsCheck = await kernel.exec(
      "sh",
      ["-c", "command -v apt-get >/dev/null 2>&1 && command -v apt >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1 && command -v curl >/dev/null 2>&1"],
      { user: "root" }
    );

    hasGuestAccount = accountCheck.exitCode === 0;
    hasGuestCli = cliCheck.exitCode === 0;
    hasGuestPackageTools = packageToolsCheck.exitCode === 0;
  }

  guestUser = hasDistro && hasGuestAccount ? "user" : "root";
  guestHome = guestUser === "user" ? "/home/user" : "/root";

  if (hasDistro && !hasGuestAccount) {
    console.warn("[360 OS] Debian has no user account named 'user'. Opening a recovery root shell.");
  }
  if (hasDistro && !hasGuestCli) {
    console.warn("[360 OS] The bundled Debian image does not contain the 360 CLI.");
  }
  if (hasDistro && !hasGuestPackageTools) {
    console.warn("[360 OS] The bundled Debian image is missing one or more package-management tools.");
  }

  if (kernel.vsock) {
    try {
      wasiServer = serveWasiPrograms(kernel.vsock, {
        log: message => console.warn("[360 OS WASI]", message)
      });
    } catch (error) {
      console.warn("The WASI program service could not start.", error);
    }
  }

  return kernel;
}

export function shutdownGuest(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  const running = kernelPromise;
  kernelPromise = null;
  shellConfigPromise = null;
  shellConfigUsername = "";

  const server = wasiServer;
  wasiServer = null;
  server?.close();

  if (!running) return Promise.resolve();

  shutdownPromise = (async (): Promise<void> => {
    try {
      const kernel = await running;
      await kernel.sync({ timeout: 10000 });
      await kernel.stop({ reason: "360 OS account signed out" });
    } catch (error) {
      console.warn("[360 OS] The Linux guest could not shut down cleanly.", error);
    }
  })().finally(() => {
    shutdownPromise = null;
  });

  return shutdownPromise;
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function accountShellConfig(user: OSUser): string {
  return [
    "# Managed by 360 OS. This file follows the signed-in account.",
    "OS360_USERNAME=" + shellQuote(user.username),
    "OS360_DISPLAY_NAME=" + shellQuote(user.displayName),
    ""
  ].join("\n");
}

function defaultShellConfig(): string {
  return [
    "# 360 OS shell configuration.",
    "# Add your own aliases, functions, and environment settings here.",
    ""
  ].join("\n");
}

function shellStartupConfig(): string {
  return [
    "# 360 OS interactive shell setup.",
    'if [ -r "$HOME/.360os-account" ]; then',
    '  . "$HOME/.360os-account"',
    "fi",
    'if [ -r "$HOME/.360osrc" ]; then',
    '  . "$HOME/.360osrc"',
    "fi",
    "",
    "whoami() {",
    '  if [ -r "$HOME/.360os-account" ]; then',
    '    . "$HOME/.360os-account"',
    "  fi",
    '  if [ -r "$HOME/.360osrc" ]; then',
    '    . "$HOME/.360osrc"',
    "  fi",
    '  if [ -n "${OS360_USERNAME:-}" ]; then',
    '    if [ -r /usr/share/360-cli/ui/whoami.txt ]; then',
    '      cat /usr/share/360-cli/ui/whoami.txt',
    "    fi",
    '    printf \'%s\\n\' "$OS360_USERNAME"',
    "  else",
    "    command whoami",
    "  fi",
    "}",
    "",
    'PS1="360:${OS360_USERNAME:-user} $ "',
    ""
  ].join("\n");
}

async function configureShell(kernel: KernelHandle, user: OSUser): Promise<void> {
  const accountConfig = shellQuote(accountShellConfig(user));
  const shellConfig = shellQuote(defaultShellConfig());
  const startup = shellQuote(shellStartupConfig());
  const script = hasDistro && hasGuestAccount
    ? [
      "set -eu",
      "id -u user >/dev/null",
      "id -gn user >/dev/null",
      "mkdir -p /etc/profile.d /home/user/Desktop /home/user/Documents /home/user/Downloads /home/user/Pictures /home/user/Music /home/user/Videos",
      "chown user:user /home/user",
      "chmod 700 /home/user",
      "printf '%s' " + accountConfig + " > /home/user/.360os-account",
      "if [ ! -e /home/user/.360osrc ]; then printf '%s' " + shellConfig + " > /home/user/.360osrc; fi",
      "printf '%s' " + shellQuote([
        "# Add 360 OS identity support to unkernel's interactive shell setup.",
        'if [ -r "$HOME/.360os-account" ]; then',
        '  . "$HOME/.360os-account"',
        "fi",
        'if [ -r "$HOME/.360osrc" ]; then',
        '  . "$HOME/.360osrc"',
        "fi",
        "",
        "whoami() {",
        '  if [ -r "$HOME/.360os-account" ]; then',
        '    . "$HOME/.360os-account"',
        "  fi",
        '  if [ -r "$HOME/.360osrc" ]; then',
        '    . "$HOME/.360osrc"',
        "  fi",
        '  if [ -n "${OS360_USERNAME:-}" ]; then',
        '    if [ -r /usr/share/360-cli/ui/whoami.txt ]; then',
        '      cat /usr/share/360-cli/ui/whoami.txt',
        "    fi",
        '    printf \'%s\\n\' "$OS360_USERNAME"',
        "  else",
        "    command whoami",
        "  fi",
        "}",
        'PS1="360:${OS360_USERNAME:-user} $ "',
        ""
      ].join("\n")) + " > /etc/profile.d/kw-360os.sh",
      "chown user:user /home/user/.360os-account /home/user/.360osrc",
      "chmod 600 /home/user/.360os-account /home/user/.360osrc",
      "chmod 644 /etc/profile.d/kw-360os.sh",
      "id -u user >/dev/null",
      "test \"$(id -gn user)\" = user"
    ].join("\n")
    : [
      "set -eu",
      "mkdir -p /root /etc/profile.d /home/user/Desktop /home/user/Documents /home/user/Downloads /home/user/Pictures /home/user/Music /home/user/Videos",
      "printf '%s' " + accountConfig + " > /root/.360os-account",
      "if [ ! -e /root/.360osrc ]; then printf '%s' " + shellConfig + " > /root/.360osrc; fi",
      "printf '%s' " + startup + " > /root/.360os-profile",
      "printf '%s' " + startup + " > /etc/profile.d/kw-360os.sh",
      "chmod 600 /root/.360os-account /root/.360osrc",
      "chmod 600 /root/.360os-profile",
      "chmod 644 /etc/profile.d/kw-360os.sh"
    ].join("\n");

  const result = await kernel.exec("sh", ["-c", script], { user: "root" });
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "The 360 OS shell configuration could not be installed.");
  }
}

export async function prepareGuest(user: OSUser): Promise<KernelHandle> {
  const kernel = await getKernel();

  if (hasDistro && (shellConfigUsername !== user.username || !shellConfigPromise)) {
    shellConfigUsername = user.username;
    shellConfigPromise = configureShell(kernel, user).catch(error => {
      shellConfigPromise = null;
      throw error;
    });
  }

  await shellConfigPromise;
  return kernel;
}

export async function runGuestCommand(
  file: string,
  user: OSUser,
  args: readonly string[] = [],
  options: { cwd?: string; user?: string; input?: Uint8Array | string } = {}
): Promise<string> {
  const kernel = await prepareGuest(user);
  const result = await kernel.exec(file, args, {
    user: options.user ?? guestUser,
    cwd: options.cwd ?? guestHome,
    input: options.input
  });

  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || file + " exited with status " + result.exitCode);
  }

  return result.stdout;
}

export async function mountTerminal(container: HTMLElement, user: OSUser): Promise<() => void> {
  container.innerHTML = '<div class="terminal-screen" role="application" aria-label="Linux terminal"></div>';

  const screen = container.querySelector<HTMLElement>(".terminal-screen");
  const state = document.querySelector<HTMLElement>("#terminal-state");

  if (!screen) {
    throw new Error("The terminal display could not be created.");
  }

  const terminal = new Terminal({
    allowProposedApi: false,
    convertEol: false,
    cursorBlink: true,
    cursorStyle: "block",
    fontFamily: '"Cascadia Code", Consolas, "Courier New", monospace',
    fontSize: 13,
    lineHeight: 1.25,
    scrollback: 5000,
    theme: {
      background: "#080D18",
      foreground: "#E2E8F0",
      cursor: "#60A5FA",
      cursorAccent: "#080D18",
      selectionBackground: "#1E3A8A",
      black: "#080D18",
      red: "#F87171",
      green: "#4ADE80",
      yellow: "#FBBF24",
      blue: "#60A5FA",
      magenta: "#C084FC",
      cyan: "#22D3EE",
      white: "#CBD5E1",
      brightBlack: "#64748B",
      brightRed: "#FCA5A5",
      brightGreen: "#86EFAC",
      brightYellow: "#FDE68A",
      brightBlue: "#93C5FD",
      brightMagenta: "#D8B4FE",
      brightCyan: "#67E8F9",
      brightWhite: "#F8FAFC"
    }
  });

  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(screen);

  let disposed = false;
  let pty: Pty | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  const fitTerminal = (): void => {
    if (disposed) return;

    try {
      fit.fit();
      if (pty) {
        pty.resize(terminal.cols, terminal.rows);
      }
    } catch {
      // The terminal may be measured before its window has a visible size.
    }
  };

  const resizeObserver = new ResizeObserver(fitTerminal);
  resizeObserver.observe(container);
  window.addEventListener("resize", fitTerminal);
  fitTerminal();

  const inputListener = terminal.onData(data => {
    if (disposed || !pty) return;

    void pty.write(data).catch(error => {
      if (!disposed) {
        terminal.writeln("\r\n[360 OS] Input failed: " + errorMessage(error));
      }
    });
  });

  const cleanup = (): void => {
    if (disposed) return;

    disposed = true;
    resizeObserver.disconnect();
    window.removeEventListener("resize", fitTerminal);
    inputListener.dispose();

    if (reader) {
      void reader.cancel().catch(() => undefined);
    }

    if (pty) {
      void pty.close().catch(() => undefined);
      pty = null;
    }

    terminal.dispose();
  };

  terminal.writeln("360 OS · Linux environment");
  terminal.writeln("Starting the WebAssembly kernel…");

  try {
    const kernel = await getKernel();

    if (disposed) return cleanup;

    try {
      await prepareGuest(user);
    } catch (error) {
      terminal.writeln("[360 OS] Shell customization could not be applied: " + errorMessage(error));
    }

    if (disposed) return cleanup;

    terminal.writeln("Kernel ready. Opening a Linux shell…");
    terminal.writeln("360 account identity: " + user.username);
    if (hasDistro) {
      if (hasGuestAccount && hasGuestCli && hasGuestPackageTools) {
        terminal.writeln("Debian userland ready. Run \"360\" to open the preinstalled 360 CLI.");
        terminal.writeln("Use \"sudo apt install <package>\" to install packages.");
      } else {
        const missing: string[] = [];
        if (!hasGuestAccount) {
          missing.push("the Debian user account");
          terminal.writeln("[360 OS] The Debian user account is missing. Opening a recovery root shell; sudo is not required.");
        }
        if (!hasGuestCli) missing.push("the 360 CLI");
        if (!hasGuestPackageTools) missing.push("apt, sudo, or curl");
        terminal.writeln("[360 OS] This bundled Debian image is incomplete: " + missing.join(", ") + " are missing.");
        terminal.writeln("[360 OS] Install an updated 360 OS build to refresh the Linux image.");
        if (hasGuestPackageTools) {
          terminal.writeln(hasGuestAccount
            ? "Use \"sudo apt install <package>\" to install packages."
            : "This is a root shell. Use \"apt install <package>\" without sudo.");
        }
      }
      terminal.writeln("The Linux filesystem is stored persistently in 360 OS app data.");
    } else {
      terminal.writeln("Base BusyBox image: root shell. The Debian guest image is unavailable in this build.");
      terminal.writeln("Set VITE_UNKERNEL_DISTRO_URL to use a hosted Debian image.");
    }
    if (!hasGuestNetwork) {
      terminal.writeln("Guest network is disabled. Add a Wisp WebSocket URL in Settings to enable apt and network commands.");
    }
    fitTerminal();

    pty = await kernel.spawn(undefined, undefined, {
      cols: terminal.cols || 80,
      rows: terminal.rows || 24,
      term: "xterm-256color",
      user: guestUser,
      cwd: guestHome,
      env: {
        ENV: hasDistro ? "/usr/lib/kw/shrc" : "/root/.360os-profile"
      }
    });

    if (disposed) {
      void pty.close();
      pty = null;
      return cleanup;
    }

    if (state) state.textContent = wasiServer ? "Linux + WASI" : "Linux running";

    reader = pty.output.getReader();
    const activeReader = reader;

    void (async() => {
      try {
        while (!disposed) {
          const result = await activeReader.read();
          if (result.done) break;
          if (result.value) terminal.write(result.value);
        }
      } catch (error) {
        if (!disposed) {
          terminal.writeln("\r\n[360 OS] Terminal output stopped: " + errorMessage(error));
        }
      } finally {
        activeReader.releaseLock();
      }
    })();

    void pty.ended.then(result => {
      if (!disposed) {
        const status = result.type === "exit"
          ? "shell exited with status " + result.code
          : "shell ended: " + result.type;
        terminal.writeln("\r\n[360 OS] " + status);
        if (state) state.textContent = "Shell stopped";
      }
    }).catch(error => {
      if (!disposed) {
        terminal.writeln("\r\n[360 OS] " + errorMessage(error));
        if (state) state.textContent = "Terminal error";
      }
    });

    terminal.focus();
  } catch (error) {
    if (!disposed) {
      if (state) state.textContent = "Terminal unavailable";
      terminal.writeln("\r\n[360 OS] " + errorMessage(error));
    }
  }

  return cleanup;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
