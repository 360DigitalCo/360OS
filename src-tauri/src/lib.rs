use std::process::Stdio;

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
        .invoke_handler(tauri::generate_handler![launch_orbit])
        .run(tauri::generate_context!())
        .expect("failed to run 360 OS");
}
