# 360 OS

A native Windows desktop environment built with Tauri and Rust, connected to an existing 360 account.

## Current foundation

- Tauri 2 and Rust provide the native Windows desktop host.
- TypeScript and Vite build the desktop interface.
- The desktop follows 360 Design 2.0 refined foundations and uses Didact Gothic.
- Supabase Auth signs users in or creates their 360 account.
- The desktop reads the user's own row from the existing `public.profiles` table.
- The existing 360 auth trigger creates the profile row after signup. 360 OS does not insert profiles or create a second account system.
- No database schema, RLS policy, or Edge Function changes were made.
- A versioned local app registry feeds the start menu and App Center.
- The taskbar, app launcher, app windows, window focus, minimize, maximize, resize, and close interactions are part of the desktop shell.

## Runtime direction

The intended terminal runtime is [unkernel](https://github.com/pithings/unkernel), which compiles a real Linux kernel to WebAssembly and exposes an interactive PTY. [linuxontab](https://github.com/kilian-ai/linuxontab) informs terminal layout and PTY interaction. [v86](https://github.com/copy/v86) is a secondary x86 PC emulator for workloads that need full machine emulation. [webassembly.sh](https://webassembly.sh/) informs the standalone WASI command runner. [AnuraOS](https://github.com/MercuryWorkshop/anuraOS) informs the extensible desktop and app registry.

## Account setup

The app uses the existing 360 Supabase project. The project URL and publishable key are public client values in `src/auth/supabase.ts`; optional Vite overrides are listed in `.env.example`. No service-role key or database credential belongs in the app.

Sign-up calls Supabase Auth with the requested 360 username as user metadata. The existing 360 `handle_new_user` trigger creates the row in `public.profiles`. Sign-in reads only the authenticated user's profile fields and checks the existing banned/deleted flags. No separate OS identity or password is created.

## Windows build

The distributable target is a Windows NSIS setup executable (`*-setup.exe`). The release workflow will build the x64 Windows app and attach the installer to a GitHub Release.

Requirements: Node.js 24.20+, npm, Rust stable, Microsoft C++ Build Tools, and WebView2.

```sh
npm install
npm run tauri:dev
npm run tauri:build
```

Push a version tag such as `v0.1.0` to create a draft release with the Windows installer attached.

## Design

The interface follows [360 Design 2.0 refined foundations](https://github.com/360DigitalCo/Design/tree/design-v2/refined-foundations) and uses [360-Beta](https://github.com/360DigitalCo/360-Beta) as an additional visual reference. OrbitOS and AnuraOS inform the desktop and app catalog concepts.
