import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { checkSupport, createKernel, serveWasiPrograms } from "unkernel/web";
import type { KernelInstance, Pty } from "unkernel/web";
import "@xterm/xterm/css/xterm.css";

let kernelPromise: Promise<KernelInstance> | null = null;
let wasiServer: ReturnType<typeof serveWasiPrograms> | null = null;

function getKernel(): Promise<KernelInstance> {
  if (!kernelPromise) {
    kernelPromise = bootKernel().catch(error => {
      kernelPromise = null;
      throw error;
    });
  }

  return kernelPromise;
}

async function bootKernel(): Promise<KernelInstance> {
  const support = await checkSupport();

  if (!support.ok) {
    throw new Error("This WebView cannot run the Linux kernel: " + support.problems.join("; "));
  }

  const kernel = await createKernel({
    worker: false,
    memoryMiB: 512,
    disks: [{ kind: "data", template: "bundled" }],
    log: message => console.warn("[360 OS kernel]", message)
  });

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

export async function mountTerminal(container: HTMLElement): Promise<() => void> {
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

    terminal.writeln("Kernel ready. Opening a Linux shell…");
    fitTerminal();

    pty = await kernel.spawn(undefined, undefined, {
      cols: terminal.cols || 80,
      rows: terminal.rows || 24,
      term: "xterm-256color",
      user: "root"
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
