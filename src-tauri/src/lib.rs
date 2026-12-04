use std::{
    net::{SocketAddr, TcpStream},
    path::PathBuf,
    process::{Child, Command},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position,
    Size, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowTextW, IsWindowVisible, IsZoomed,
        SetWindowPos, ShowWindow, SWP_NOACTIVATE, SWP_NOZORDER, SW_MAXIMIZE, SW_RESTORE,
    },
};

static PREVIOUS_APP_RECT: Mutex<Option<(isize, RECT, bool)>> = Mutex::new(None);
static LAST_WORKSPACE_WINDOW: Mutex<Option<isize>> = Mutex::new(None);
static CONNECTED_WORKSPACES: Mutex<Vec<isize>> = Mutex::new(Vec::new());
static BUNDLED_BACKEND_PROCESS: Mutex<Option<Child>> = Mutex::new(None);
static PANEL_OPEN: AtomicBool = AtomicBool::new(false);

fn local_backend_is_running() -> bool {
    let address: SocketAddr = "127.0.0.1:8765".parse().expect("valid loopback address");
    TcpStream::connect_timeout(&address, Duration::from_millis(180)).is_ok()
}

fn start_bundled_backend(app: &tauri::App) {
    if local_backend_is_running() {
        return;
    }
    let installed_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|directory| directory.join("binaries").join("astra-backend-v2.exe"));
    let development_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join("astra-backend-v2.exe");
    let backend = installed_path
        .filter(|path| path.exists())
        .unwrap_or(development_path);
    if !backend.exists() {
        eprintln!("Astra backend sidecar is not bundled at {}", backend.display());
        return;
    }
    match Command::new(&backend).spawn() {
        Ok(child) => {
            if let Ok(mut process) = BUNDLED_BACKEND_PROCESS.lock() {
                *process = Some(child);
            }
        }
        Err(error) => eprintln!("Could not start Astra local backend: {error}"),
    }
}

#[derive(Serialize)]
struct WorkspaceWindow {
    handle: isize,
    title: String,
}

struct WindowEnumeration {
    own_handle: isize,
    windows: Vec<WorkspaceWindow>,
}

unsafe extern "system" fn collect_workspace_windows(
    hwnd: HWND,
    lparam: LPARAM,
) -> windows_sys::core::BOOL {
    let context = unsafe { &mut *(lparam as *mut WindowEnumeration) };
    if hwnd.is_null()
        || hwnd as isize == context.own_handle
        || unsafe { IsWindowVisible(hwnd) } == 0
    {
        return 1;
    }
    let mut buffer = [0u16; 512];
    let length = unsafe { GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
    if length > 0 {
        let title = String::from_utf16_lossy(&buffer[..length as usize])
            .trim()
            .to_string();
        if !title.is_empty() && !title.starts_with("Astra OS") {
            context.windows.push(WorkspaceWindow {
                handle: hwnd as isize,
                title,
            });
        }
    }
    1
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let _ = dock_assistant_window(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            start_bundled_backend(app);
            let pet = WebviewWindowBuilder::new(app, "pet", WebviewUrl::App("index.html".into()))
                .title("Astra OS Pet")
                .inner_size(116.0, 116.0)
                .min_inner_size(116.0, 116.0)
                .max_inner_size(116.0, 116.0)
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .shadow(false)
                .build()?;
            let own_hwnd = pet.hwnd()?.0;
            let monitor = unsafe { MonitorFromWindow(own_hwnd, MONITOR_DEFAULTTONEAREST) };
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if unsafe { GetMonitorInfoW(monitor, &mut info) } != 0 {
                let work = info.rcWork;
                let scale = pet.scale_factor()?;
                pet.set_position(Position::Logical(LogicalPosition::new(
                    work.right as f64 / scale - 126.0,
                    work.bottom as f64 / scale - 126.0,
                )))?;
            }
            let watcher_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                if let Some(astra_window) = watcher_handle.get_webview_window("pet") {
                    if let Ok(own_hwnd) = astra_window.hwnd() {
                        let foreground = unsafe { GetForegroundWindow() };
                        let dashboard_hwnd = watcher_handle
                            .get_webview_window("main")
                            .and_then(|dashboard| dashboard.hwnd().ok())
                            .map(|handle| handle.0);
                        if !foreground.is_null()
                            && foreground != own_hwnd.0
                            && Some(foreground) != dashboard_hwnd
                        {
                            if let Ok(mut remembered) = LAST_WORKSPACE_WINDOW.lock() {
                                *remembered = Some(foreground as isize);
                            }
                            if PANEL_OPEN.load(Ordering::Relaxed) {
                                let _ = dock_assistant_window(&watcher_handle);
                            }
                        }
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(120));
            });
            let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let _ = app.global_shortcut().register(shortcut);
            let fallback = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
            app.global_shortcut().register(fallback)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            dock_assistant,
            restore_workspace,
            connect_workspace,
            list_workspace_windows,
            connect_workspace_windows,
            remove_workspace_windows,
            get_connected_workspace_windows,
            get_connected_workspace_handles,
            open_full_workspace,
            close_full_workspace,
            quit_astra
        ])
        .run(tauri::generate_context!())
        .expect("error while running Astra OS");
}

fn dock_assistant_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("pet")
        .ok_or_else(|| "Astra OS window was not found".to_string())?;
    let own_hwnd = window.hwnd().map_err(|error| error.to_string())?.0;

    let mut target = unsafe { GetForegroundWindow() };
    if target == own_hwnd {
        target = LAST_WORKSPACE_WINDOW
            .lock()
            .ok()
            .and_then(|remembered| *remembered)
            .map(|hwnd| hwnd as _)
            .unwrap_or(std::ptr::null_mut());
    }

    if !target.is_null() && target != own_hwnd {
        if let Some((previous_hwnd, previous_rect, was_maximized)) = PREVIOUS_APP_RECT
            .lock()
            .map_err(|_| "Workspace lock failed")?
            .take()
        {
            if previous_hwnd != target as isize {
                unsafe {
                    ShowWindow(previous_hwnd as _, SW_RESTORE);
                    SetWindowPos(
                        previous_hwnd as _,
                        std::ptr::null_mut(),
                        previous_rect.left,
                        previous_rect.top,
                        previous_rect.right - previous_rect.left,
                        previous_rect.bottom - previous_rect.top,
                        SWP_NOACTIVATE | SWP_NOZORDER,
                    );
                    if was_maximized {
                        ShowWindow(previous_hwnd as _, SW_MAXIMIZE);
                    }
                }
            } else {
                *PREVIOUS_APP_RECT
                    .lock()
                    .map_err(|_| "Workspace lock failed")? =
                    Some((previous_hwnd, previous_rect, was_maximized));
            }
        }
        let mut rect = RECT::default();
        unsafe { GetWindowRect(target, &mut rect) };
        if rect.right > rect.left && rect.bottom > rect.top {
            let was_maximized = unsafe { IsZoomed(target) != 0 };
            *PREVIOUS_APP_RECT
                .lock()
                .map_err(|_| "Workspace lock failed")? =
                Some((target as isize, rect, was_maximized));
        }
    }

    let monitor = unsafe {
        MonitorFromWindow(
            if !target.is_null() { target } else { own_hwnd },
            MONITOR_DEFAULTTONEAREST,
        )
    };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
        return Err("Could not read screen bounds".to_string());
    }

    let work = info.rcWork;
    let work_width = work.right - work.left;
    let work_height = work.bottom - work.top;
    let panel_width = (work_width as f32 * 0.30).round() as i32;
    let app_width = (work_width - panel_width).max(320);

    if !target.is_null() && target != own_hwnd {
        unsafe {
            if IsZoomed(target) != 0 {
                ShowWindow(target, SW_RESTORE);
            }
            SetWindowPos(
                target,
                std::ptr::null_mut(),
                work.left,
                work.top,
                app_width,
                work_height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
        }
    }

    window.show().map_err(|error| error.to_string())?;
    window
        .set_size(Size::Physical(PhysicalSize::new(
            panel_width as u32,
            work_height as u32,
        )))
        .map_err(|error| error.to_string())?;
    window
        .set_position(Position::Physical(PhysicalPosition::new(
            work.left + app_width,
            work.top,
        )))
        .map_err(|error| error.to_string())?;
    window
        .eval(
            "window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; document.getElementById('open-toggle').checked = true; document.getElementById('pet').style.display = 'none'; document.getElementById('panel').style.display = 'flex'; setTimeout(function(){ window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; }, 50);",
        )
        .map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    PANEL_OPEN.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn dock_assistant(app: AppHandle) -> Result<(), String> {
    dock_assistant_window(&app)
}

#[tauri::command]
fn restore_workspace(app: AppHandle) -> Result<(), String> {
    PANEL_OPEN.store(false, Ordering::Relaxed);
    if let Some((hwnd, rect, was_maximized)) = PREVIOUS_APP_RECT
        .lock()
        .map_err(|_| "Workspace lock failed")?
        .take()
    {
        unsafe {
            ShowWindow(hwnd as _, SW_RESTORE);
            SetWindowPos(
                hwnd as _,
                std::ptr::null_mut(),
                rect.left,
                rect.top,
                rect.right - rect.left,
                rect.bottom - rect.top,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
            if was_maximized {
                ShowWindow(hwnd as _, SW_MAXIMIZE);
            }
        }
    }
    let window = app
        .get_webview_window("pet")
        .ok_or_else(|| "Astra OS window was not found".to_string())?;
    let own_hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    let monitor = unsafe { MonitorFromWindow(own_hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(monitor, &mut info) } != 0 {
        let work = info.rcWork;
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        window
            .set_size(Size::Logical(LogicalSize::new(116.0, 116.0)))
            .map_err(|error| error.to_string())?;
        window
            .set_position(Position::Logical(LogicalPosition::new(
                work.right as f64 / scale - 126.0,
                work.bottom as f64 / scale - 126.0,
            )))
            .map_err(|error| error.to_string())?;
    }
    window
        .eval(
            "document.getElementById('open-toggle').checked = false; document.getElementById('panel').style.display = 'none'; document.getElementById('pet').style.display = 'grid';",
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn connect_workspace() -> Result<String, String> {
    let hwnd = LAST_WORKSPACE_WINDOW
        .lock()
        .map_err(|_| "Workspace lock failed")?
        .ok_or_else(|| "Open an app first, then connect its screen.".to_string())?;
    let mut buffer = [0u16; 512];
    let length = unsafe { GetWindowTextW(hwnd as _, buffer.as_mut_ptr(), buffer.len() as i32) };
    if length <= 0 {
        return Err("Could not read the active app title.".to_string());
    }
    Ok(String::from_utf16_lossy(&buffer[..length as usize]))
}

#[tauri::command]
fn open_full_workspace(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Astra dashboard was not found".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn close_full_workspace(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn quit_astra(app: AppHandle) -> Result<(), String> {
    if let Ok(mut process) = BUNDLED_BACKEND_PROCESS.lock() {
        if let Some(child) = process.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *process = None;
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn list_workspace_windows(app: AppHandle) -> Result<Vec<WorkspaceWindow>, String> {
    let own_handle = app
        .get_webview_window("pet")
        .ok_or_else(|| "Astra OS window was not found".to_string())?
        .hwnd()
        .map_err(|error| error.to_string())?
        .0 as isize;
    let mut context = WindowEnumeration {
        own_handle,
        windows: Vec::new(),
    };
    let enumerated = unsafe {
        EnumWindows(
            Some(collect_workspace_windows),
            &mut context as *mut WindowEnumeration as LPARAM,
        )
    };
    if enumerated == 0 {
        return Err("Windows could not enumerate the open app windows.".to_string());
    }
    Ok(context.windows)
}

#[tauri::command]
fn connect_workspace_windows(handles: Vec<isize>) -> Result<Vec<String>, String> {
    if handles.is_empty() {
        return Err("Choose at least one app screen.".to_string());
    }
    let mut names = Vec::new();
    for handle in &handles {
        let mut buffer = [0u16; 512];
        let length =
            unsafe { GetWindowTextW(*handle as _, buffer.as_mut_ptr(), buffer.len() as i32) };
        if length > 0 {
            names.push(String::from_utf16_lossy(&buffer[..length as usize]));
        }
    }
    if names.is_empty() {
        return Err("Those app windows are no longer available.".to_string());
    }
    *CONNECTED_WORKSPACES
        .lock()
        .map_err(|_| "Workspace lock failed")? = handles;
    Ok(names)
}

#[tauri::command]
fn remove_workspace_windows(handles: Vec<isize>) -> Result<Vec<String>, String> {
    if handles.is_empty() {
        return Err("Select one or more connected screens to remove.".to_string());
    }
    let mut connected = CONNECTED_WORKSPACES
        .lock()
        .map_err(|_| "Workspace lock failed")?;
    connected.retain(|handle| !handles.contains(handle));
    let mut remaining = Vec::new();
    for handle in connected.iter() {
        let mut buffer = [0u16; 512];
        let length =
            unsafe { GetWindowTextW(*handle as _, buffer.as_mut_ptr(), buffer.len() as i32) };
        if length > 0 {
            remaining.push(String::from_utf16_lossy(&buffer[..length as usize]));
        }
    }
    Ok(remaining)
}

#[tauri::command]
fn get_connected_workspace_windows() -> Result<Vec<String>, String> {
    let handles = CONNECTED_WORKSPACES
        .lock()
        .map_err(|_| "Workspace lock failed")?
        .clone();
    let mut names = Vec::new();
    for handle in handles {
        let mut buffer = [0u16; 512];
        let length =
            unsafe { GetWindowTextW(handle as _, buffer.as_mut_ptr(), buffer.len() as i32) };
        if length > 0 {
            names.push(String::from_utf16_lossy(&buffer[..length as usize]));
        }
    }
    Ok(names)
}

#[tauri::command]
fn get_connected_workspace_handles() -> Result<Vec<isize>, String> {
    Ok(CONNECTED_WORKSPACES
        .lock()
        .map_err(|_| "Workspace lock failed")?
        .clone())
}
