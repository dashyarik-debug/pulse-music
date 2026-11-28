# Pulse — Музыка без границ

Полнофункциональный аналог Spotify: миллионы оригинальных треков, бесплатное прослушивание без рекламы, скачивание в офлайн, персональные рекомендации и встроенное Радио 24/7.

## Технологии
- **Frontend/Backend**: Next.js 16 (App Router)
- **Database**: PostgreSQL + Drizzle ORM
- **Styling**: Tailwind CSS
- **State Management**: Zustand
- **PWA**: Полная поддержка офлайн-режима, Service Worker (stale-while-revalidate), Манифест
- **Audio**: Custom extraction engine (M4A remuxing), MediaSession API for lock-screen controls

## Инструкция по деплою (Бесплатно)

### Вариант 1: Vercel (Рекомендуется)
1. Создайте новый приватный репозиторий на GitHub и загрузите туда содержимое этой папки.
2. Зарегистрируйтесь на [vercel.com](https://vercel.com).
3. Нажмите **Add New** -> **Project** и выберите ваш репозиторий.
4. Добавьте переменную окружения (Environment Variable):
   - `DATABASE_URL`: URL вашего PostgreSQL (можно бесплатно получить на [Supabase](https://supabase.com) или [Neon](https://neon.tech)).
5. Нажмите **Deploy**.

### Вариант 2: Railway
1. Создайте проект на [railway.app](https://railway.app).
2. Выберите **Deploy from GitHub repo**.
3. Добавьте плагин **PostgreSQL** в проект.
4. Railway автоматически привяжет переменную `DATABASE_URL`.

## Настройка базы данных
После деплоя (или локально) запустите миграции:
```bash
npx drizzle-kit push
```

## Локальный запуск
1. Установите зависимости: `npm install`
2. Создайте файл `.env` с вашей `DATABASE_URL`.
3. Запустите: `npm run dev`

## Особенности сборки Android APK
В папке `android-twa` находится проект для сборки нативного приложения.
Для смены домена отредактируйте `android-twa/twa-manifest.json` (поле `host`) и пересоберите через [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap).

---
Создано специально для Pulse. Музыка предоставляется открытыми каталогами Audius, SoundCloud, FreeToUse и Internet Archive.
