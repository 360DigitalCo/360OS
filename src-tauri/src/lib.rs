use std::{
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::Duration,
};

use serde::Serialize;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

struct TaskManagerState {
    system: Mutex<System>,
}

struct OrbitEmbeddingState {
    child: Mutex<Option<OrbitChild>>,
}

struct OrbitChild {
    process: Child,
    hwnd: isize,
}

impl Drop for OrbitChild {
    fn drop(&mut self) {
        let _ = self.process.kill();
    }
}


// Keep sysinfo's fallible initialization and metadata APIs handled on Windows.
impl TaskManagerState {
    fn new() -> Self {
        Self {
            system: Mutex::new(System::new_all().expect("Could not initialize system metrics")),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskProcess {
    pid: u32,
    name: String,
    executable: String,
    status: String,
    cpu_usage: f32,
    memory_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskSnapshot {
    os_name: String,
    os_version: String,
    cpu_count: usize,
    cpu_usage: f32,
    total_memory: u64,
    used_memory: u64,
    process_count: usize,
    processes: Vec<TaskProcess>,
}

#[tauri::command]
fn task_manager_snapshot(state: tauri::State<'_, TaskManagerState>) -> Result<TaskSnapshot, String> {
    let mut system = state
        .system
        .lock()
        .map_err(|_| "Task Manager could not access system metrics.".to_string())?;

    system.refresh_cpu_usage();
    system.refresh_memory();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_exe(UpdateKind::OnlyIfNotSet)
            .without_tasks(),
    );

    let cpu_count = system.cpus().len().max(1);
    let cpu_usage = system.global_cpu_usage();

    let mut processes = system
        .processes()
        .iter()
        .map(|(pid, process)| {
            let executable = process
                .exe()
                .and_then(|path| path.file_name())
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| process.name().to_string_lossy().into_owned());

            TaskProcess {
                pid: pid.to_string().parse().unwrap_or(0),
                name: process.name().to_string_lossy().into_owned(),
                executable,
                status: format!("{:?}", process.status()),
                cpu_usage: process.cpu_usage() / cpu_count as f32,
                memory_bytes: process.memory(),
            }
        })
        .collect::<Vec<_>>();

    processes.sort_by(|left, right| right.cpu_usage.total_cmp(&left.cpu_usage));
    processes.truncate(150);

    Ok(TaskSnapshot {
        os_name: System::name().unwrap_or_else(|_| "Windows".into()),
        os_version: System::long_os_version().unwrap_or_else(|_| "Unknown version".into()),
        cpu_count,
        cpu_usage,
        total_memory: system.total_memory(),
        used_memory: system.used_memory(),
        process_count: system.processes().len(),
        processes,
    })
}

#[cfg(windows)]
mod embedded_orbit_window {
    use std::ffi::c_void;

    type Hwnd = *mut c_void;

    const SW_HIDE: i32 = 0;
    const SW_SHOW: i32 = 5;
    const GWL_STYLE: i32 = -16;
    const WS_CHILD: isize = 0x4000_0000;
    const WS_POPUP: isize = 0x8000_0000u32 as isize;
    const WS_CAPTION: isize = 0x00C0_0000;
    const WS_THICKFRAME: isize = 0x0004_0000;
    const WS_SYSMENU: isize = 0x0008_0000;
    const WS_MINIMIZEBOX: isize = 0x0002_0000;
    const WS_MAXIMIZEBOX: isize = 0x0001_0000;
    const WS_CLIPSIBLINGS: isize = 0x0400_0000;
    const WS_CLIPCHILDREN: isize = 0x0200_0000;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            callback: Option<unsafe extern "system" fn(Hwnd, isize) -> i32>,
            parameter: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: Hwnd, process_id: *mut u32) -> u32;
        fn GetWindowLongPtrW(window: Hwnd, index: i32) -> isize;
        fn SetWindowLongPtrW(window: Hwnd, index: i32, value: isize) -> isize;
        fn SetParent(window: Hwnd, parent: Hwnd) -> Hwnd;
        fn SetWindowPos(
            window: Hwnd,
            insert_after: Hwnd,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
        fn ShowWindow(window: Hwnd, command: i32) -> i32;
        fn IsWindow(window: Hwnd) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn SetLastError(error: u32);
        fn GetLastError() -> u32;
    }

    struct Search {
        process_id: u32,
        found: isize,
    }

    unsafe extern "system" fn find_window(window: Hwnd, parameter: isize) -> i32 {
        let search = &mut *(parameter as *mut Search);
        let mut process_id = 0;
        GetWindowThreadProcessId(window, &mut process_id);

        if process_id == search.process_id {
            search.found = window as isize;
            0
        } else {
            1
        }
    }

    pub fn find_top_level_window(process_id: u32) -> Option<isize> {
        let mut search = Search {
            process_id,
            found: 0,
        };

        unsafe {
            EnumWindows(
                Some(find_window),
                &mut search as *mut Search as isize,
            );
        }

        (search.found != 0).then_some(search.found)
    }

    pub fn attach_and_position(
        window: isize,
        parent: isize,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    ) -> Result<(), String> {
        let hwnd = window as Hwnd;
        let parent = parent as Hwnd;

        unsafe {
            if IsWindow(hwnd) == 0 || IsWindow(parent) == 0 {
                return Err("The embedded Orbit or 360 OS window is no longer available.".into());
            }

            let current_style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let new_style = (current_style
                & !(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX))
                | WS_CHILD
                | WS_CLIPSIBLINGS
                | WS_CLIPCHILDREN;

            SetLastError(0);
            let previous_style = SetWindowLongPtrW(hwnd, GWL_STYLE, new_style);
            if previous_style == 0 && GetLastError() != 0 {
                return Err("Windows could not prepare the Orbit child-window style.".into());
            }

            SetLastError(0);
            let previous_parent = SetParent(hwnd, parent);
            if previous_parent.is_null() && GetLastError() != 0 {
                return Err("Windows could not attach Orbit to the 360 OS window.".into());
            }

            if SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                x,
                y,
                width.min(i32::MAX as u32) as i32,
                height.min(i32::MAX as u32) as i32,
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            ) == 0 {
                return Err("Windows could not position the embedded Orbit window.".into());
            }

            ShowWindow(hwnd, SW_SHOW);
        }

        Ok(())
    }

    pub fn position(
        window: isize,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        visible: bool,
    ) -> Result<(), String> {
        let hwnd = window as Hwnd;

        unsafe {
            if IsWindow(hwnd) == 0 {
                return Err("The embedded Orbit window is no longer available.".into());
            }

            if width > 0 && height > 0
                && SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    x,
                    y,
                    width.min(i32::MAX as u32) as i32,
                    height.min(i32::MAX as u32) as i32,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                ) == 0
            {
                return Err("Windows could not position the embedded Orbit window.".into());
            }

            ShowWindow(hwnd, if visible { SW_SHOW } else { SW_HIDE });
        }

        Ok(())
    }
}

#[tauri::command]
fn launch_orbit(app: tauri::AppHandle, url: Option<String>) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, url);
        return Err("Orbit is currently bundled with Windows builds only.".into());
    }

    #[cfg(windows)]
    {
        use std::{path::Path, process::Command};
        use std::os::windows::process::CommandExt;
        use tauri::{path::BaseDirectory, Manager};

        let executable = app
            .path()
            .resolve("orbit/orbit.exe", BaseDirectory::Resource)
            .map_err(|error| format!("Could not locate Orbit: {error}"))?;

        if !Path::new(&executable).is_file() {
            return Err("Orbit is missing from this 360 OS installation.".into());
        }

        let mut command = Command::new(executable);

        if let Some(address) = url {
            let address = address.trim();
            if address.len() > 4096 || address.contains('\0') {
                return Err("The address is too long or contains an invalid character.".into());
            }
            if !address.is_empty() {
                command.arg(address);
            }
        }

        command
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Could not start Orbit: {error}"))?;

        Ok(())
    }
}

#[tauri::command]
fn launch_orbit_embedded(
    app: tauri::AppHandle,
    state: tauri::State<'_, OrbitEmbeddingState>,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    url: Option<String>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, state, x, y, width, height, url);
        return Err("Embedded Orbit is currently supported on Windows builds.".into());
    }

    #[cfg(windows)]
    {
        use tauri::Manager;
        use std::{path::Path, os::windows::process::CommandExt};

        if width < 240 || height < 160 || width > 10000 || height > 10000 {
            return Err("The embedded browser bounds are outside the supported size.".into());
        }

        let address = url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());

        if let Some(address) = address {
            let parsed = tauri::Url::parse(address)
                .map_err(|_| "Enter a valid web address for Orbit.".to_string())?;
            if parsed.scheme() != "https" && parsed.scheme() != "http" {
                return Err("Orbit only accepts HTTP and HTTPS links from 360 OS.".into());
            }
            if address.len() > 4096 || address.contains('\0') {
                return Err("The address is too long or contains an invalid character.".into());
            }
        }

        let executable = app
            .path()
            .resolve("orbit/orbit.exe", tauri::path::BaseDirectory::Resource)
            .map_err(|error| format!("Could not locate Orbit: {error}"))?;

        if !Path::new(&executable).is_file() {
            return Err("Orbit is missing from this 360 OS installation.".into());
        }

        let parent = app
            .get_webview_window("main")
            .ok_or_else(|| "The 360 OS main window is unavailable.".to_string())?
            .hwnd()
            .map_err(|error| format!("Could not access the 360 OS window handle: {error}"))?
            .0 as isize;

        let mut slot = state
            .child
            .lock()
            .map_err(|_| "The embedded browser state is unavailable.".to_string())?;

        let running = match slot.as_mut() {
            Some(child) => child
                .process
                .try_wait()
                .map_err(|error| format!("Could not inspect Orbit's process: {error}"))?
                .is_none(),
            None => false,
        };

        if running {
            if let Some(address) = address {
                Command::new(&executable)
                    .arg("--360os-embedded")
                    .arg(address)
                    .creation_flags(0x08000000)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .map_err(|error| format!("Could not open the link in Orbit: {error}"))?;
            }

            let child = slot.as_ref().expect("running child is present");
            return embedded_orbit_window::position(child.hwnd, x, y, width, height, true);
        }

        *slot = None;

        let mut command = Command::new(&executable);
        command
            .args([
                "--new-instance".to_string(),
                "--360os-embedded".to_string(),
            ])
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        if let Some(address) = address {
            command.arg(address);
        }

        let mut process = command
            .spawn()
            .map_err(|error| format!("Could not start embedded Orbit: {error}"))?;
        let process_id = process.id();
        let mut child_window = None;

        for _ in 0..80 {
            if let Some(hwnd) = embedded_orbit_window::find_top_level_window(process_id) {
                child_window = Some(hwnd);
                break;
            }

            if let Some(status) = process
                .try_wait()
                .map_err(|error| format!("Could not inspect Orbit's startup: {error}"))?
            {
                return Err(format!("Orbit exited during startup ({status})."));
            }

            thread::sleep(Duration::from_millis(100));
        }

        let hwnd = match child_window {
            Some(hwnd) => hwnd,
            None => {
                let _ = process.kill();
                return Err("Orbit did not create its embedded browser window.".into());
            }
        };

        embedded_orbit_window::attach_and_position(hwnd, parent, x, y, width, height)?;
        *slot = Some(OrbitChild { process, hwnd });

        Ok(())
    }
}

#[tauri::command]
fn close_orbit(state: tauri::State<'_, OrbitEmbeddingState>) -> Result<(), String> {
    let mut slot = state
        .child
        .lock()
        .map_err(|_| "The embedded browser state is unavailable.".to_string())?;

    *slot = None;
    Ok(())
}

#[tauri::command]
fn set_orbit_bounds(
    state: tauri::State<'_, OrbitEmbeddingState>,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    visible: bool,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (state, x, y, width, height, visible);
        return Ok(());
    }

    #[cfg(windows)]
    {
        let mut slot = state
            .child
            .lock()
            .map_err(|_| "The embedded browser state is unavailable.".to_string())?;

        let Some(child) = slot.as_mut() else {
            return Ok(());
        };

        if child
            .process
            .try_wait()
            .map_err(|error| format!("Could not inspect Orbit's process: {error}"))?
            .is_some()
        {
            *slot = None;
            return Ok(());
        }

        if visible && (width == 0 || height == 0) {
            return Ok(());
        }

        embedded_orbit_window::position(child.hwnd, x, y, width, height, visible)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(TaskManagerState::new())
        .manage(OrbitEmbeddingState { child: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![launch_orbit, launch_orbit_embedded, set_orbit_bounds, close_orbit, task_manager_snapshot])
        .run(tauri::generate_context!())
        .expect("failed to run 360 OS");
}
