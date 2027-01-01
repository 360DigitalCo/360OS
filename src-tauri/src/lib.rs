use std::sync::Mutex;
use std::process::Stdio;

use serde::Serialize;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

struct TaskManagerState {
    system: Mutex<System>,
}

impl TaskManagerState {
    fn new() -> Self {
        Self {
            system: Mutex::new(System::new_all().unwrap_or_default()),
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
    let cpu_usage = system.global_cpu_usage() / cpu_count as f32;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(TaskManagerState::new())
        .invoke_handler(tauri::generate_handler![launch_orbit, task_manager_snapshot])
        .run(tauri::generate_context!())
        .expect("failed to run 360 OS");
}
