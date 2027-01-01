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
- The Terminal app runs a real Linux kernel compiled to WebAssembly using unkernel. It opens a PTY-backed shell in xterm.js.
- unkernel's WASI Preview 1 host is started with the kernel, allowing executable `.wasm` programs to run as guest processes.

## Terminal runtime

[unkernel](https://github.com/pithings/unkernel) is the Linux kernel and process runtime, not a command simulator. Its kernel is compiled to WebAssembly and handles Linux syscalls, scheduling, memory management, and the guest shell. xterm.js renders the PTY and forwards input and terminal size changes.

The first runtime boots unkernel's lightweight base Linux shell. It is a real Linux environment with a persistent guest data disk backed by the WebView's local IndexedDB storage, so guest file changes survive closing and reopening 360 OS on the same Windows profile. This data stays on the device and is not written to Supabase. The base shell does not yet include a full Alpine or Debian package image or a guest network backend; those are follow-up runtime tasks. Browser-hosted distro images require hosting the image yourself because upstream release assets are not CORS-enabled for the Web SDK.

The runtime also starts unkernel's WASI Preview 1 server. WASI `.wasm` programs that are placed in the guest filesystem and marked executable can be run from the Linux shell. This WASI host is a prototype and supports Preview 1 command modules, not WebAssembly Component Model packages.

For a regular non-root shell with administrative commands, set `VITE_UNKERNEL_DISTRO_URL` to a hosted Alpine `.erofs` image. The image host must allow the app's origin through CORS and support HTTP range requests. In this mode the terminal opens as the image's `user` account and Alpine's `sudo` compatibility command delegates to its doas-based sudo shim. This is passwordless administrative access inside the guest image, not Windows administrator access. Without the image URL, the terminal stays in the minimal BusyBox environment as root; that image has no separate `sudo` command.

The terminal stores the signed-in 360 username and display name in the guest user's managed `~/.360os-account` file. The separate `~/.360osrc` file is reserved for shell customizations such as aliases, functions, and environment settings, and is created only when missing so personal changes survive later terminal sessions. The shell's `whoami` function reads both files whenever it runs, so `whoami` reports the 360 account username. Linux account inspection remains truthful: `id -un` reports the guest account (`user` with the Alpine image), and `sudo id -un` reports `root`. Both files are local to the guest filesystem and are not uploaded to Supabase.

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

Requirements: Node.js 24.20+, npm, Rust stable, Microsoft C++ Build Tools, and an Evergreen WebView2 runtime with JavaScript Promise Integration (Edge 137 or newer). The terminal checks for JSPI at startup and reports a clear compatibility error when it is unavailable.

```sh
npm install
npm run tauri:dev
npm run tauri:build
```

Run **Windows build** manually from Actions to produce a downloadable workflow artifact, or push a version tag such as `v0.1.0` to build the NSIS installer and attach it to a draft GitHub Release. The first installers are unsigned because no Windows code-signing certificate has been configured.

## Design

The interface follows [360 Design 2.0 refined foundations](https://github.com/360DigitalCo/Design/tree/design-v2/refined-foundations) and uses [360-Beta](https://github.com/360DigitalCo/360-Beta) as an additional visual reference. OrbitOS informs the desktop concept, while the original 360 OS implementation informs account and system behavior.
