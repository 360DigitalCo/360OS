# 360 OS

A native Windows desktop environment built with Tauri and Rust, connected to a 360 account.

## Current foundation

- Tauri 2 and Rust provide the Windows desktop host.
- TypeScript and Vite build the desktop interface.
- The desktop follows 360 Design 2.0 refined foundations and uses Didact Gothic.
- Supabase Auth signs users in or creates their 360 account.
- The desktop reads the signed-in user's row from the existing `public.profiles` table. The existing signup trigger creates that row. No database schema or RLS changes are made.
- A versioned local application registry feeds the start menu and App Center.
- The taskbar, app launcher, app windows, focus, minimize, maximize, resize, and close interactions are implemented.
- Dark, light, ocean, and graphite desktop themes are available, with reduced-motion-aware window and menu transitions.
- Cloudflare Turnstile protects both sign-in and account creation before Supabase Auth receives the CAPTCHA token.
- The Terminal app runs an Alpine Linux guest on unkernel's WebAssembly kernel, with a PTY-backed shell in xterm.js.
- The guest includes Bash, curl, Python 3, sudo, and the 360 CLI. The CLI is available as `360`.
- Orbit is bundled as the native browser and launched from the Browser app.
- Application icons are static SVG assets, using Microsoft Fluent System Icons and Orbit's own browser mark.
- unkernel's WASI Preview 1 host is started with the kernel, allowing executable `.wasm` programs to run as guest processes.

## Terminal runtime

[unkernel](https://github.com/pithings/unkernel) is the Linux kernel and process runtime, not a command simulator. Its kernel is compiled to WebAssembly and handles Linux syscalls, scheduling, memory management, and the guest shell. xterm.js renders the PTY and forwards input and terminal size changes.

The terminal boots an Alpine Linux image built from the pinned unkernel source and attached locally as a Tauri resource. The read-only image sits under unkernel's writable overlay, with the existing guest data disk backed by the WebView's local IndexedDB storage. Files in the guest home and other writable paths survive closing and reopening 360 OS on the same Windows profile. This data stays on the device and is not written to Supabase.

The Alpine image includes the 360 CLI and its runtime dependencies: Bash, curl, and Python 3. Run `360` for the interactive menu or `360 --help` for commands. The CLI source is pinned to a Git commit and the AGPL license and README are included in the guest image. Alpine's sudo command delegates to its doas-based shim; it is passwordless administrative access inside this isolated Linux guest, not Windows administrator access.

The guest's network is disabled unless a Wisp WebSocket proxy is configured through `VITE_UNKERNEL_WISP_URL`. The proxy must accept connections from the Tauri WebView origin. Without it, local shell commands and the CLI's help and offline utilities work, but network-backed CLI features cannot reach their services. The terminal does not silently route guest traffic through an unrelated third-party proxy.

The terminal stores the signed-in 360 username and display name in the guest user's managed `~/.360os-account` file. The separate `~/.360osrc` file is reserved for shell customizations such as aliases, functions, and environment settings, and is created only when missing so personal changes survive later terminal sessions. The shell's `whoami` function reloads both files whenever it runs, so `whoami` reports the 360 account username. Linux account inspection remains truthful: `id -un` reports the guest account (`user`), and `sudo id -un` reports `root`. Both files are local to the guest filesystem and are not uploaded to Supabase.

The runtime also starts unkernel's WASI Preview 1 server. WASI `.wasm` programs that are placed in the guest filesystem and marked executable can be run from the Linux shell. This WASI host supports Preview 1 command modules, not WebAssembly Component Model packages.

Orbit is built from a pinned commit of [360DigitalCo/Orbit](https://github.com/360DigitalCo/Orbit) and bundled as a separate native Windows executable. Selecting Browser launches Orbit as the system browser window. Orbit is AGPL-3.0-only; its license, credits, and source reference are installed alongside the executable.

Reference projects have separate roles:

- [unkernel](https://github.com/pithings/unkernel): primary real Linux kernel and WASM runtime.
- [linuxontab](https://github.com/kilian-ai/linuxontab): terminal layout and PTY interaction reference.
- [v86](https://github.com/copy/v86): optional x86 PC emulator for systems requiring hardware emulation. It is not the primary kernel.
- [webassembly.sh](https://webassembly.sh/): WASM shell and application-runner inspiration.
- [AnuraOS](https://github.com/MercuryWorkshop/anuraOS): desktop and extensible app-registry inspiration.

## 360 account

Sign-in and account creation use the existing 360 Supabase Auth project. Signup sends the username as Auth metadata; the existing `handle_new_user` trigger creates the `public.profiles` row. The app only reads the signed-in user's profile fields. It does not create a separate OS identity or password.

Only the public Supabase publishable key is used in the client. Never add a service-role key or database credential.

## Windows build

The distributable target is a Windows NSIS setup executable (`*-setup.exe`). The release workflow builds x64 Windows only and attaches the installer to a draft GitHub Release.

Requirements: Node.js 24.20+, npm, Rust stable, Microsoft C++ Build Tools, and an Evergreen WebView2 runtime with JavaScript Promise Integration (Edge 137 or newer). The terminal checks for JSPI at startup and reports a clear compatibility error when it is unavailable. Building the Alpine guest image locally also needs Docker, Zig 0.16, and zstd; the image script fetches the pinned unkernel and 360 CLI source revisions itself.

```sh
npm install
npm run build:guest-image
npm run tauri:dev
npm run tauri:build
```

The Windows Actions workflow builds and smoke-tests the Alpine guest image on Ubuntu, then downloads it in the Windows installer job. It also compiles the pinned Orbit browser source before packaging. Run **Windows build** manually from Actions to produce a downloadable workflow artifact, or push a version tag such as `v0.1.0` to build the NSIS installer and attach it to a draft GitHub Release. The first installers are unsigned because no Windows code-signing certificate has been configured.

## Design

The interface follows [360 Design 2.0 refined foundations](https://github.com/360DigitalCo/Design/tree/design-v2/refined-foundations) and uses [360-Beta](https://github.com/360DigitalCo/360-Beta) as an additional visual reference. OrbitOS informs the desktop concept, while the original 360 OS implementation informs account and system behavior.
