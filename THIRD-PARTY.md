# Third-party notices

360 OS uses the following open-source components. Their upstream notices must be preserved in source and binary distributions.

| Component | Use | License |
| --- | --- | --- |
| [Tauri](https://github.com/tauri-apps/tauri) | Windows desktop host | Apache-2.0 OR MIT |
| [Supabase JS](https://github.com/supabase/supabase-js) | 360 account authentication and profile reads | MIT |
| [xterm.js](https://github.com/xtermjs/xterm) | Terminal rendering | MIT |
| [xterm addon-fit](https://github.com/xtermjs/xterm.js) | Terminal sizing | MIT |
| [unkernel](https://github.com/pithings/unkernel) SDK | WebAssembly Linux kernel, PTY and WASI program service | MIT SDK, GPL-2.0-only kernel |
| [Didact Gothic](https://github.com/360DigitalCo/Design) | 360 interface typeface | SIL Open Font License 1.1 |

The unkernel project is dual-licensed by component: its JavaScript SDK is MIT-licensed and its Linux kernel component is GPL-2.0-only. Both upstream license texts are retained in `licenses/unkernel/`. Its upstream `THIRD-PARTY.md` is also retained. The corresponding upstream source snapshot for the pinned npm package `unkernel@0.3.0-261211-8c60aa6` is available at [pithings/unkernel commit 8c60aa6](https://github.com/pithings/unkernel/tree/8c60aa603a3e57e385b2abc7217702faf9a6cf81). Keep the exact corresponding source available alongside every binary distribution that includes the kernel.

The [v86](https://github.com/copy/v86) emulator is an optional future reference and is not currently bundled. The Wasmer-based webassembly.sh project is a reference; 360 OS currently uses unkernel's own WASI Preview 1 host.
