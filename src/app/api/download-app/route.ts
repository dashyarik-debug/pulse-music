import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import QRCode from 'qrcode';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function resolvePublicOrigin(req: NextRequest): string {
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = fwdHost || req.headers.get('host') || req.nextUrl.host;
  const fwdProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = fwdProto || (host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}

async function getIconBase64(): Promise<string> {
  try {
    const iconPath = path.join(process.cwd(), 'public', 'icons', 'icon-192.png');
    const buf = await readFile(iconPath);
    return buf.toString('base64');
  } catch {
    return '';
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const type = sp.get('type') ?? 'file';
  const origin = resolvePublicOrigin(req);

  // 0. Real signed Android APK (TWA package app.pulse.music.v2 — own icon, no Chrome badge/bar)
  if (type === 'android' || type === 'apk') {
    try {
      const apkPath = path.join(process.cwd(), 'public', 'downloads', 'Pulse-v2-Final.apk');
      const apk = await readFile(apkPath);
      return new Response(new Uint8Array(apk), {
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="Pulse-v2-Final.apk"',
          'Content-Length': String(apk.length),
          'Cache-Control': 'public, max-age=3600',
        },
      });
    } catch {
      return new Response('APK is not available', { status: 404 });
    }
  }

  // 1. Crisp SVG QR-code for scanning with phone camera
  if (type === 'qr') {
    const targetUrl = sp.get('url') || `${origin}/install`;
    const svg = await QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 1,
      width: 240,
      color: {
        dark: 'var(--color-accent)',
        light: '#0c0c13',
      },
    });
    return new Response(svg, {
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const iconB64 = await getIconBase64();

  // 2. Official iOS / iPadOS WebClip installer file (.mobileconfig)
  if (type === 'ios') {
    const iconBlock = iconB64
      ? `      <key>Icon</key>
      <data>${iconB64}</data>`
      : '';

    const mobileconfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>Pulse</string>
      <key>PayloadDescription</key>
      <string>Устанавливает приложение Pulse на главный экран iPhone</string>
      <key>PayloadDisplayName</key>
      <string>Pulse Music</string>
      <key>PayloadIdentifier</key>
      <string>app.pulse.music.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webclip.managed</string>
      <key>PayloadUUID</key>
      <string>9B2D7A10-4E3C-4F18-9A11-7C6E8201F4A1</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${origin}/?source=ios_profile</string>
${iconBlock}
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Полноэкранное музыкальное приложение Pulse — бесплатно и без рекламы.</string>
  <key>PayloadDisplayName</key>
  <string>Pulse — музыка без границ</string>
  <key>PayloadIdentifier</key>
  <string>app.pulse.music.profile</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>2F9E4C12-8D31-41B2-8E19-3A5F9120D8B2</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;

    return new Response(mobileconfig, {
      headers: {
        'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
        'Content-Disposition': 'attachment; filename="Pulse-iPhone.mobileconfig"',
        'Cache-Control': 'no-store',
      },
    });
  }

  // 3. Universal Portable Mobile App File (Pulse-App.html) — works on Android & iPhone from Downloads
  const iconSrc = iconB64 ? `data:image/png;base64,${iconB64}` : `${origin}/icons/icon-192.png`;
  const portableHtml = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#08080d" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <title>Pulse — Музыка без границ</title>
  <link rel="icon" href="${iconSrc}" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    html, body { height: 100%; background: #08080d; color: #fff; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    .wrap { max-width: 480px; margin: 0 auto; min-height: 100dvh; display: flex; flex-direction: column; padding: 24px 18px; }
    .card { background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.1); border-radius: 26px; padding: 24px 20px; text-align: center; }
    .logo { width: 84px; height: 84px; border-radius: 22px; box-shadow: 0 16px 50px rgba(167,139,250,0.28); margin-bottom: 14px; }
    h1 { font-size: 24px; font-weight: 900; letter-spacing: -0.02em; }
    .dot { color: #a78bfa; }
    p.sub { color: rgba(255,255,255,0.55); font-size: 13px; line-height: 1.5; margin-top: 8px; }
    .btn { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; border: none; border-radius: 16px; padding: 15px 18px; font-size: 15px; font-weight: 800; cursor: pointer; text-decoration: none; margin-top: 16px; transition: transform .12s; }
    .btn:active { transform: scale(0.97); }
    .btn-primary { background: #a78bfa; color: #000; box-shadow: 0 12px 34px rgba(167,139,250,0.35); }
    .btn-sec { background: rgba(255,255,255,0.07); color: #fff; border: 1px solid rgba(255,255,255,0.12); font-size: 13px; padding: 13px 16px; margin-top: 10px; }
    .section { margin-top: 18px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 22px; padding: 16px; }
    .sec-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.16em; color: rgba(255,255,255,0.45); font-weight: 800; margin-bottom: 10px; }
    .radio-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .rbtn { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: #fff; padding: 11px 10px; border-radius: 14px; font-size: 12px; font-weight: 700; cursor: pointer; text-align: left; }
    .rbtn.active { border-color: #a78bfa; background: rgba(167,139,250,0.14); color: #a78bfa; }
    .list { margin-top: 10px; max-height: 210px; overflow-y: auto; }
    .trow { display: flex; justify-content: space-between; padding: 9px 10px; border-radius: 11px; font-size: 13px; cursor: pointer; }
    .trow:hover, .trow.active { background: rgba(167,139,250,0.13); color: #a78bfa; }
    audio { width: 100%; margin-top: 12px; height: 38px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <img class="logo" src="${iconSrc}" alt="Pulse" />
      <h1>PULSE<span class="dot">.</span></h1>
      <p class="sub">Обновлённая версия: полные оригинальные треки, работа с выключенным экраном, авто-ss скачивание с YouTube прямо в приложение и радио 24/7 — без рекламы.</p>
      <a class="btn btn-primary" href="${origin}/?source=file">Открыть приложение Pulse</a>
      <a class="btn btn-sec" href="${origin}/library?tab=downloads">Скачать треки с YouTube (авто-ss)</a>
      <a class="btn btn-sec" href="${origin}/install">Установить иконку на главный экран</a>
    </div>

    <div class="section">
      <div class="sec-title">Встроенное радио 24/7 (прямо из файла)</div>
      <div class="radio-grid">
        <button class="rbtn" onclick="playStream('https://rusradio.hostingradio.ru/rusradio96.aacp', this)">Русское Радио</button>
        <button class="rbtn" onclick="playStream('https://pub0201.101.ru/stream/trust/mp3/128/24?', this)">Relax FM</button>
        <button class="rbtn" onclick="playStream('https://listen9.myradio24.com/6262', this)">Спокойное 320kbps</button>
        <button class="rbtn" onclick="playStream('${origin}/api/stream/rd_europaplus', this)">Европа Плюс</button>
      </div>
      <audio id="player" controls preload="none"></audio>
    </div>

    <div class="section">
      <div class="sec-title">Локальный плеер файлов с телефона</div>
      <input id="finput" type="file" accept="audio/*" multiple style="display:none" onchange="loadFiles(this.files)" />
      <button class="btn btn-sec" style="margin-top:0" onclick="document.getElementById('finput').click()">Выбрать MP3 / FLAC из памяти телефона</button>
      <div id="flist" class="list"></div>
    </div>
  </div>
  <script>
    const player = document.getElementById('player');
    let localUrls = [];
    function playStream(url, btn) {
      document.querySelectorAll('.rbtn, .trow').forEach(el => el.classList.remove('active'));
      if (btn) btn.classList.add('active');
      player.src = url;
      player.play().catch(() => {});
    }
    function loadFiles(files) {
      const list = document.getElementById('flist');
      list.innerHTML = '';
      localUrls.forEach(u => URL.revokeObjectURL(u));
      localUrls = [];
      Array.from(files).forEach((file, idx) => {
        const url = URL.createObjectURL(file);
        localUrls.push(url);
        const row = document.createElement('div');
        row.className = 'trow';
        row.textContent = (idx + 1) + '. ' + file.name.replace(/\\.[a-z0-9]{2,5}$/i, '');
        row.onclick = () => playStream(url, row);
        list.appendChild(row);
        if (idx === 0) row.click();
      });
    }
  </script>
</body>
</html>`;

  return new Response(portableHtml, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': 'attachment; filename="Pulse-App.html"',
      'Cache-Control': 'no-store',
    },
  });
}
