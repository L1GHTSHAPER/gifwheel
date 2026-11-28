use gifski::{progress::NoProgress, Repeat, Settings};
use imgref::ImgVec;
use rgb::RGBA8;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
use windows::Win32::Foundation::POINT;
#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_SHIFT};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Deserialize)]
pub struct GifPreset {
    pub width: u32,
    pub fps: u32,
    pub quality: u8,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub output_path: String,
    pub file_name: String,
    pub folder: String,
    pub size_bytes: u64,
    pub orig_bytes: u64,
    pub width: u32,
    pub height: u32,
}

fn sidecar_path(name: &str) -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let dir = exe.parent().ok_or("Не удалось определить папку приложения")?;

    #[cfg(windows)]
    let candidate = dir.join(format!("{name}.exe"));
    #[cfg(not(windows))]
    let candidate = dir.join(name);

    if candidate.exists() {
        Ok(candidate)
    } else {
        Ok(PathBuf::from(name))
    }
}

/// Читает исходное разрешение и ограничивает ширину сверху (никогда не апскейлит)
fn probe_dimensions(input: &str, max_width: u32) -> Result<(u32, u32), String> {
    let ffprobe_bin = sidecar_path("ffprobe")?;
    let mut cmd = Command::new(ffprobe_bin);
    cmd.args([
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height",
        "-of", "csv=s=x:p=0",
        input,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| format!("Не найден ffprobe: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next().unwrap_or("").trim();
    let parts: Vec<&str> = first_line.split('x').collect();
    if parts.len() != 2 {
        return Err("Не удалось прочитать разрешение видео".into());
    }
    let orig_w: f64 = parts[0].parse().map_err(|_| "Ошибка ширины")?;
    let orig_h: f64 = parts[1].parse().map_err(|_| "Ошибка высоты")?;

    let final_w = (orig_w.min(max_width as f64).round() as u32).max(2) & !1;
    let final_h = (((orig_h / orig_w) * final_w as f64).round() as u32).max(2) & !1;
    Ok((final_w, final_h))
}

#[tauri::command]
async fn convert_to_gif(
    app: AppHandle,
    input_path: String,
    preset: GifPreset,
) -> Result<ConvertResult, String> {
    let orig_bytes = fs::metadata(&input_path).map(|m| m.len()).unwrap_or(0);
    let (width, height) = probe_dimensions(&input_path, preset.width)?;

    let mut out_path = PathBuf::from(&input_path);
    out_path.set_extension("gif");
    let out_path_str = out_path.to_string_lossy().to_string();
    let file_name = out_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "output.gif".into());
    let folder = out_path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let settings = Settings {
        width: Some(width),
        height: Some(height),
        quality: preset.quality,
        fast: false,
        repeat: Repeat::Infinite,
    };

    let (mut collector, writer) = gifski::new(settings).map_err(|e| e.to_string())?;
    let out_file = File::create(&out_path).map_err(|e| e.to_string())?;
    let writer_handle = thread::spawn(move || writer.write(out_file, &mut NoProgress {}));

    let ffmpeg_bin = sidecar_path("ffmpeg")?;
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args([
        "-i", &input_path,
        "-vf", &format!("fps={},scale={}:{}:flags=lanczos", preset.fps, width, height),
        "-f", "rawvideo",
        "-pix_fmt", "rgba",
        "-",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| format!("Не удалось запустить ffmpeg: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("Нет stdout у ffmpeg")?;
    let frame_bytes = (width * height * 4) as usize;
    let mut buf = vec![0u8; frame_bytes];
    let mut frame_idx: usize = 0;

    while stdout.read_exact(&mut buf).is_ok() {
        let pixels: Vec<RGBA8> = buf
            .chunks_exact(4)
            .map(|c| RGBA8::new(c[0], c[1], c[2], c[3]))
            .collect();

        let img = ImgVec::new(pixels, width as usize, height as usize);
        let pts = frame_idx as f64 / preset.fps as f64;
        collector.add_frame_rgba(frame_idx, img, pts).map_err(|e| e.to_string())?;

        frame_idx += 1;
        if frame_idx % 4 == 0 {
            let _ = app.emit("gif-progress", frame_idx);
        }
    }

    drop(collector);
    let _ = child.wait();
    writer_handle
        .join()
        .map_err(|_| "Сбой потока записи")?
        .map_err(|e| e.to_string())?;

    let size_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);

    Ok(ConvertResult {
        output_path: out_path_str,
        file_name,
        folder,
        size_bytes,
        orig_bytes,
        width,
        height,
    })
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(windows)]
fn start_wheel_watcher(app: AppHandle) {
    thread::spawn(move || {
        let mut was_triggered = false;
        loop {
            unsafe {
                let shift_down = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
                let lmb_down = (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0;

                if shift_down && lmb_down && !was_triggered {
                    was_triggered = true;
                    let mut pt = POINT::default();
                    if GetCursorPos(&mut pt).is_ok() {
                        if let Some(win) = app.get_webview_window("wheel") {
                            let (half_w, half_h) = win
                                .outer_size()
                                .map(|s| ((s.width / 2) as i32, (s.height / 2) as i32))
                                .unwrap_or((230, 230));
                            let _ = win.set_position(PhysicalPosition::new(pt.x - half_w, pt.y - half_h));
                            let _ = win.emit("wheel-opened", ());
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                } else if !lmb_down && was_triggered {
                    was_triggered = false;
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            start_wheel_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![convert_to_gif, reveal_in_explorer])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}