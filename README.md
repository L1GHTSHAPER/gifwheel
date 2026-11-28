# GifWheel

Локальный Windows-конвертер **MP4 → GIF** с радиальным колесом **Material 3** прямо под курсором и нативным движком **Gifski**.

> Потяните видеофайл в Проводнике Windows → нажмите **Shift** → отпустите файл на нужном пресете. Готовый GIF сохранится рядом с оригиналом.

## Возможности
- **Вызов под курсором:** прозрачное окно без рамок появляется в точке курсора по `ЛКМ + Shift`.
- **Качество Gifski:** кросс-кадровая палитра и чистые градиенты без временных файлов на диске (поток из `ffmpeg` напрямую в Rust-библиотеку `gifski`).
- **Без апскейла:** видео меньше выбранного пресета не растягивается.
- **Уведомление Material 3:** показывает имя, итоговый размер, путь и кнопку **«Показать в папке»**.
- **100% локально:** файлы никуда не отправляются.

## Пресеты колеса
| Пресет | Макс. ширина | FPS | Качество | Для чего |
| :--- | :---: | :---: | :---: | :--- |
| **Баланс** | 600 px | 15 | 75 | Универсальный вариант |
| **Для чата** | 480 px | 12 | 65 | Минимальный вес для мессенджеров |
| **Чёткий HQ** | 720 px | 20 | 80 | Плавное видео и мелкие детали |
| **Скринкаст** | 800 px | 10 | 75 | Записи экрана, баг-репорты, UI |

## Стек
- **Tauri v2** (Rust + TypeScript + Vite)
- **Gifski** (нативный Rust crate)
- **FFmpeg / FFprobe** (sidecar)
- **WinAPI** (`windows` crate для отслеживания `Shift + Drag`)

## Запуск и сборка из исходников

Требования: **Windows 10/11 (x64)**, **Node.js**, **Rust (MSVC)**.

1. Клонируйте репозиторий и установите зависимости:

```powershell
git clone https://github.com/L1GHTSHAPER/gifwheel.git
cd gifwheel
npm install
```

2. Скачайте `ffmpeg` и `ffprobe` в `src-tauri/binaries` (не хранятся в Git из-за лимита размера):

```powershell
New-Item -ItemType Directory -Force -Path "src-tauri\binaries" | Out-Null
$zip = "$env:TEMP\ffmpeg.zip"; $ext = "$env:TEMP\ffmpeg-ext"
Invoke-WebRequest "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -OutFile $zip
Expand-Archive $zip -DestinationPath $ext -Force
$bin = (Get-ChildItem $ext -Directory | Select-Object -First 1).FullName
Copy-Item "$bin\bin\ffmpeg.exe"  "src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe"  -Force
Copy-Item "$bin\bin\ffprobe.exe" "src-tauri\binaries\ffprobe-x86_64-pc-windows-msvc.exe" -Force
Remove-Item $zip, $ext -Recurse -Force
```

3. Запуск в режиме разработки или сборка `.exe` / `.msi`:

```powershell
npm run tauri dev
npm run tauri build
```