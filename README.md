# 360 OS

A native Windows desktop environment built with Tauri and Rust, connected to a 360 account.

## Current foundation

- Tauri 2 and Rust provide the Windows desktop host.
- TypeScript and Vite build the desktop interface.
- The desktop uses the refined 360 Design 2.0 tokens and Didact Gothic.
- A versioned local application registry feeds the start menu and App Center.
- The taskbar, app launcher, app windows, window focus, minimize, maximize, resize, and close interactions are part of the desktop shell.
- 360 account sign-in and the Linux runtime are implemented in separate follow-up commits.

## Runtime direction

The intended terminal runtime is [unkernel](https://github.com/pithings/unkernel), which compiles a real Linux kernel to WebAssembly and exposes an interactive PTY. [linuxontab](https://github.com/kilian-ai/linuxontab) informs terminal layout and PTY interaction. [v86](https://github.com/copy/v86) is a secondary x86 PC emulator for workloads that need full machine emulation. [webassembly.sh](https://webassembly.sh/) informs the standalone WASI command runner. [AnuraOS](https://github.com/MercuryWorkshop/anuraOS) informs the extensible desktop and app registry.

## 360 account model

A 360 account is the only OS identity. There is no separate local password or OS signup. The app reads the signed-in user's record from the existing `public.profiles` table. Account registration uses Supabase Auth, which invokes the existing 360 profile trigger. This project does not create new Supabase tables or change existing policies.

Only the public Supabase publishable key belongs in the client. Never add a service-role key or database credentials.

## Windows build

The distributable target is a Windows NSIS setup executable (`*-setup.exe`). The release workflow will build the x64 Windows app and attach the installer to a GitHub Release.

Development requirements: Node.js 24.20+, npm, Rust stable, Microsoft C++ Build Tools, and the WebView2 runtime.

```sh
npm install
npm run tauri:dev
```

Build locally on Windows:

```sh
npm run tauri:build
```

Create a release by pushing a version tag such as `v0.1.0`. The workflow will build the Windows installer and attach it to a draft GitHub Release.

## Design

The interface follows [360 Design 2.0 refined foundations](https://github.com/360DigitalCo/Design/tree/design-v2/refined-foundations) and uses [360-Beta](https://github.com/360DigitalCo/360-Beta) as an additional visual reference. OrbitOS informs the desktop concept; 360 OS provides the existing account and OS behavior reference.
