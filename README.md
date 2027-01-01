# 360 OS

A native desktop environment built with Tauri and Rust, with a WebAssembly-powered Linux environment and a 360-account sign-in.

## Project status

The first foundation release establishes the native desktop shell, 360 account authentication, local OS session, app registry, and release pipeline. The Linux terminal is backed by the unkernel WebAssembly Linux runtime. Features are added as real capabilities rather than simulated commands.

## Stack

- Tauri 2 and Rust for the native desktop host.
- TypeScript, Vite, and the 360 Design 2.0 tokens for the interface.
- Supabase Auth and the existing 360 `public.profiles` table for 360 accounts.
- unkernel for a real Linux kernel compiled to WebAssembly and an interactive Linux shell.
- xterm.js for terminal rendering and PTY interaction.
- v86 remains a possible secondary whole-machine emulator for legacy x86 images. It is not the default Linux engine.
- The local app registry is source controlled at `apps/registry.json`. No Supabase schema changes are needed for this first phase.

## Account model

360 OS does not create a separate password or identity system. Users sign in or sign up with their existing 360 account. A 360 account is the OS identity. The desktop session is derived from the Supabase Auth session and the user's own row in `public.profiles`.

No service-role key or database password belongs in the client. The public Supabase publishable key is used with the signed-in user's JWT and existing RLS policies. Account creation writes through Supabase Auth, which is necessary for signup. The profile row is created by the existing 360 auth trigger.

## Applications

The app catalog is a local, versioned registry. Each entry has an id, label, icon, category, launch target, and availability state. Built-in apps are desktop windows. Future installable WASM apps can be registered through the same contract after package validation and permissions are implemented.

## Terminal and Linux runtime

The terminal uses xterm.js for display and unkernel for the guest Linux kernel and shell. unkernel is a real Linux kernel compiled to WebAssembly, not a list of fake commands or a shell prompt simulation. The initial runtime boots its bundled base environment. A verified Alpine or Debian distro image and persistent guest disk can be enabled as the image and storage lifecycle is finalized.

The references have distinct roles:

- [unkernel](https://github.com/pithings/unkernel): primary Linux kernel and guest process/PTY runtime.
- [linuxontab](https://github.com/kilian-ai/linuxontab): reference for an xterm terminal UI wired to a real guest.
- [v86](https://github.com/copy/v86): optional whole-PC x86 emulator for images or systems that need hardware emulation.
- [webassembly.sh](https://webassembly.sh/): reference for running standalone WASI packages as shell commands.
- [AnuraOS](https://github.com/MercuryWorkshop/anuraOS): reference for an extensible desktop and application system.

### Licensing note

unkernel's published package identifies the combination as MIT and GPL-2.0-only: its JavaScript SDK is MIT-licensed and the Linux kernel component is GPL-2.0-only. Keep its upstream license and source notices with distributed builds. The v86 project is BSD-2-Clause. Third-party notices are maintained in `THIRD-PARTY.md`.

## Development

Requirements: Node.js 24.20+, npm, Rust stable, and the Tauri platform prerequisites for your OS.

```sh
npm install
npm run tauri dev
```

For a frontend-only preview:

```sh
npm run dev
```

Build the desktop app:

```sh
npm run tauri build
```

Supabase's 360 project URL and publishable key are public client configuration in `src/lib/supabase.ts`. They are not privileged credentials. Never add a service-role key.

## Releases

Push a version tag such as `v0.1.0` to build Windows, macOS, and Linux bundles and attach them to a draft GitHub Release. The workflow can also be started manually from Actions.

```sh
git tag v0.1.0
git push origin v0.1.0
```

## Design references

The design implementation follows [360 Design 2.0 refined foundations](https://github.com/360DigitalCo/Design/tree/design-v2/refined-foundations), with the identity and interface patterns from [360-Beta](https://github.com/360DigitalCo/360-Beta). OrbitOS and AnuraOS inform the desktop and app-launcher concepts. The product is not a web page styled as an OS: it is a native Tauri application with a local desktop session and a real Linux runtime.
