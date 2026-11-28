'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CloudOff,
  Compass,
  Copy,
  Download,
  FileDown,
  FolderOpen,
  Globe,
  Heart,
  MoreVertical,
  Plus,
  QrCode,
  Settings,
  Share,
  Share2,
  Smartphone,
  SquarePlus,
  WifiOff,
} from 'lucide-react';
import { useInstall } from '@/store/install';
import { useMounted } from '@/lib/hooks';

export default function InstallPage() {
  const mounted = useMounted();
  const promptEvent = useInstall((s) => s.promptEvent);
  const standalone = useInstall((s) => s.standalone);
  const [asked, setAsked] = useState(false);
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  const [guideTab, setGuideTab] = useState<'android' | 'ios'>('android');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
      if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
        setGuideTab('ios');
      }
    }
  }, []);

  const installUrl = origin ? `${origin}/install` : '';

  const triggerInstall = async () => {
    if (!promptEvent) return;
    setAsked(true);
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') useInstall.getState().markInstalled();
    else setAsked(false);
  };

  const copyLink = async () => {
    if (!installUrl) return;
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* ignore */
    }
  };

  const shareLink = async () => {
    if (!installUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Pulse — музыка без границ',
          text: 'Скачать и установить музыкальное приложение Pulse (бесплатно и без рекламы)',
          url: installUrl,
        });
        return;
      } catch {
        /* fallback to copy */
      }
    }
    void copyLink();
  };

  return (
    <div className="px-4 pb-10">
      <header
        className="sticky top-0 z-30 -mx-4 flex items-center gap-3 bg-[#08080d]/85 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <Link
          href="/"
          aria-label="Назад"
          className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition-colors hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>
        <h1 className="font-display text-lg font-bold tracking-tight text-white">Установка на телефон</h1>
      </header>

      {/* Hero */}
      <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="pt-4 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/icon-192.png"
          alt="Pulse"
          className="mx-auto h-24 w-24 rounded-[26px] shadow-accent/25 shadow-2xl ring-1 ring-white/10"
        />
        <h2 className="mt-5 font-display text-[25px] font-black leading-tight tracking-tight text-white">
          Настоящее приложение Pulse
          <br />
          для Android и iPhone
        </h2>
        <p className="mx-auto mt-2.5 max-w-[340px] text-sm leading-relaxed text-white/55">
          Подписанный APK для Android, профиль для iPhone — собственная иконка Pulse, полноэкранный режим, без рекламы.
        </p>
      </motion.section>

      {/* 1. Real Android APK + iOS profile + fallback installation methods */}
      <section className="space-y-2.5 pt-6">
        <a
          href="/api/download-app?type=android"
          download="Pulse-Android.apk"
          className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-accent py-4 text-[15px] font-black text-black shadow-accent/30 shadow-xl transition-transform active:scale-[0.98]"
        >
          <Download size={20} strokeWidth={2.8} />
          Скачать настоящее приложение Android (.APK)
        </a>
        <div className="flex items-start gap-2 rounded-2xl border border-accent/20 bg-accent/[0.06] px-3.5 py-3">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-accent" />
          <p className="text-[11px] leading-relaxed text-white/65">
            Подписанный пакет <strong className="text-white">app.pulse.music</strong> · собственная иконка · Android 7.0+ · без значка Chrome. После загрузки открой APK и нажми «Установить».
          </p>
        </div>

        <a
          href="/api/download-app?type=ios"
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/12 bg-white/[0.05] py-3.5 text-[13px] font-bold text-white/85 transition-colors hover:border-white/25 hover:text-white active:scale-[0.98]"
        >
          <Smartphone size={17} className="text-accent" />
          Скачать установочный файл для iPhone (.mobileconfig)
        </a>

        {mounted && standalone ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] py-3 text-xs font-bold text-white/60">
            <CheckCircle2 size={14} className="text-accent" /> Веб-версия уже установлена
          </div>
        ) : promptEvent ? (
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={triggerInstall}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] py-3 text-xs font-bold text-white/60"
          >
            <SquarePlus size={15} />
            {asked ? 'Подтверди установку…' : 'Запасной вариант: установить PWA'}
          </motion.button>
        ) : null}

        <a
          href="/api/download-app?type=file"
          download="Pulse-App.html"
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-transparent py-2.5 text-[11px] font-semibold text-white/35 hover:text-white/60"
        >
          <FileDown size={14} /> Универсальный файл Pulse-App.html
        </a>
      </section>

      {/* 2. Direct Link + QR Code for Phone Camera */}
      <section className="mt-6 rounded-3xl border border-white/10 bg-white/[0.035] p-5">
        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.18em] text-accent">
          <QrCode size={15} /> Открыть на телефоне по ссылке или QR
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-white/50">
          Если открыл эту страницу на компьютере — просто наведи камеру телефона на QR-код или скопируй прямую ссылку ниже:
        </p>

        {installUrl && (
          <>
            <div className="my-4 flex justify-center">
              <div className="overflow-hidden rounded-2xl border border-accent/30 bg-[#0c0c13] p-3 shadow-lg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/download-app?type=qr&url=${encodeURIComponent(installUrl)}`}
                  alt="QR-код для скачивания на телефон"
                  width={184}
                  height={184}
                  className="h-[184px] w-[184px]"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-white/80">{installUrl}</span>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-extrabold text-black"
              >
                {copied ? <Check size={13} strokeWidth={3} /> : <Copy size={13} />}
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void shareLink()}
              className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] py-2.5 text-xs font-bold text-white/80 hover:text-white"
            >
              <Share2 size={14} className="text-accent" /> Отправить ссылку в Telegram / WhatsApp
            </button>
          </>
        )}
      </section>

      {/* Important tip about Telegram / In-App Browser */}
      <section className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.07] p-4">
        <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-300" />
        <p className="text-xs leading-relaxed text-amber-100/85">
          <strong className="text-amber-200">Важно:</strong> если ссылка открыта внутри Telegram, WhatsApp или ВК, нажми меню{' '}
          <strong>⋮</strong> (или значок компаса/браузера) и выбери{' '}
          <strong>«Открыть в Chrome»</strong> (на Android) или <strong>«Открыть в Safari»</strong> (на iPhone).
        </p>
      </section>

      {/* 3. Interactive Detailed Step-by-Step Guide (Android / iPhone) */}
      <section className="pt-7">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/40">
          Подробная инструкция по установке
        </h3>

        <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
          <button
            type="button"
            onClick={() => setGuideTab('android')}
            className={`rounded-xl py-2.5 text-xs font-extrabold transition-colors ${
              guideTab === 'android' ? 'bg-accent text-black' : 'text-white/60 hover:text-white'
            }`}
          >
            🤖 На Android
          </button>
          <button
            type="button"
            onClick={() => setGuideTab('ios')}
            className={`rounded-xl py-2.5 text-xs font-extrabold transition-colors ${
              guideTab === 'ios' ? 'bg-accent text-black' : 'text-white/60 hover:text-white'
            }`}
          >
            🍏 На iPhone (iOS)
          </button>
        </div>

        {guideTab === 'android' ? (
          <div className="space-y-3">
            <InstructionCard
              icon={<Smartphone size={22} className="text-accent" />}
              title="Способ 1 (рекомендуется) · Подписанный APK"
              subtitle="Настоящий пакет app.pulse.music — без значка и панели Chrome"
              steps={[
                {
                  icon: <Download size={16} />,
                  text: 'Нажми большую лаймовую кнопку «Скачать настоящее приложение Android (.APK)» вверху страницы.',
                },
                {
                  icon: <FolderOpen size={16} />,
                  text: 'После загрузки нажми на уведомление или открой «Файлы» → «Загрузки» → Pulse-Android.apk.',
                },
                {
                  icon: <Settings size={16} />,
                  text: 'Если Android спросит разрешение, включи «Разрешить установку из этого источника» для браузера и вернись назад.',
                },
                {
                  icon: <CheckCircle2 size={16} />,
                  text: 'Нажми «Установить». В меню приложений появится Pulse с собственной иконкой. Открывается на весь экран без логотипа Chrome.',
                },
              ]}
            />

            <InstructionCard
              icon={<Compass size={22} className="text-accent" />}
              title="Запасной способ 2 · PWA из браузера"
              steps={[
                {
                  icon: <MoreVertical size={16} />,
                  text: 'В Яндекс Браузере нажми на три полоски (☰) или три точки (⋮) справа от адресной строки. В Samsung Internet — три полоски внизу справа.',
                },
                {
                  icon: <Plus size={16} />,
                  text: 'Выбери «Добавить ярлык на телефон» / «Добавить на главный экран» (или значок «+» в адресной строке Samsung).',
                },
                {
                  icon: <CheckCircle2 size={16} />,
                  text: 'Подтверди добавление — приложение появится на экране «Домой» и будет открываться на весь экран.',
                },
              ]}
            />

            <InstructionCard
              icon={<FolderOpen size={22} className="text-accent" />}
               title="Запасной способ 3 · Файл Pulse-App.html"
              steps={[
                {
                  icon: <FileDown size={16} />,
                  text: 'Нажми кнопку «Скачать приложением через файл (Pulse-App.html)» вверху этой страницы.',
                },
                {
                  icon: <FolderOpen size={16} />,
                  text: 'Открой «Файлы» (Проводник) → папку «Загрузки» (Downloads) и нажми на файл Pulse-App.html → выбери Chrome.',
                },
                {
                  icon: <CheckCircle2 size={16} />,
                  text: 'Из него сразу доступны встроенное Радио 24/7, плеер локальных MP3 с телефона и переход в полный каталог Pulse.',
                },
              ]}
            />
          </div>
        ) : (
          <div className="space-y-3">
            <InstructionCard
              icon={<Compass size={22} className="text-accent" />}
              title="Способ 1 (лучший) · Через Safari за 10 секунд"
              subtitle="Официальный способ Apple без App Store и компьютера"
              steps={[
                {
                  icon: <Compass size={16} />,
                  text: 'Открой эту ссылку именно в стандартном браузере Safari на iPhone (в нижней или верхней панели).',
                },
                {
                  icon: <Share size={16} />,
                  text: 'Нажми кнопку «Поделиться» (квадрат со стрелкой вверх ↑ внизу экрана по центру).',
                },
                {
                  icon: <SquarePlus size={16} />,
                  text: 'Прокрути список действий чуть вниз и нажми «На экран "Домой"» (Add to Home Screen).',
                },
                {
                  icon: <Plus size={16} />,
                  text: 'В правом верхнем углу нажми «Добавить». Иконка Pulse появится на рабочем столе iPhone и будет работать на весь экран без адресной строки!',
                },
              ]}
            />

            <InstructionCard
              icon={<Settings size={22} className="text-accent" />}
              title="Способ 2 · Через установочный файл (.mobileconfig)"
              subtitle="Если хочешь установить именно через скачивание файла"
              steps={[
                {
                  icon: <FileDown size={16} />,
                  text: 'Открой эту страницу в Safari и нажми «Скачать установочный файл для iPhone (.mobileconfig)» → во всплывающем окне нажми «Разрешить».',
                },
                {
                  icon: <Settings size={16} />,
                  text: 'Открой стандартные «Настройки» iPhone — прямо под твоим именем (Apple ID) появится пункт «Профиль загружен» (или зайди в Основные → VPN и управление устройством).',
                },
                {
                  icon: <CheckCircle2 size={16} />,
                  text: 'Нажми на профиль «Pulse — музыка без границ» → «Установить» (справа вверху) → введи код-пароль экрана iPhone → ещё раз «Установить». Иконка сразу появится на экране «Домой»!',
                },
              ]}
            />
          </div>
        )}
      </section>

      {/* Why */}
      <section className="pt-7">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/40">Что внутри приложения</h3>
        <div className="grid grid-cols-2 gap-2.5">
          {[
            { icon: <WifiOff size={18} />, title: 'Полные треки', text: 'никаких 30-секундных обрезков и каверов' },
            { icon: <Smartphone size={18} />, title: 'Полноэкранный режим', text: 'отдельная иконка на телефоне без браузерной строки' },
            { icon: <Heart size={18} />, title: 'Лайки и Свои MP3', text: 'облачная коллекция и загрузка файлов с телефона' },
            { icon: <CloudOff size={18} />, title: '0% рекламы', text: 'всё бесплатно, без подписок и рекламных пауз' },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
              <span className="text-accent">{f.icon}</span>
              <p className="mt-2.5 text-[13px] font-bold leading-tight text-white">{f.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-white/45">{f.text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function InstructionCard({
  icon,
  title,
  subtitle,
  steps,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  steps: { icon: React.ReactNode; text: string }[];
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5"
    >
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/[0.06]">{icon}</span>
        <div>
          <p className="font-display text-[15px] font-bold tracking-tight text-white">{title}</p>
          {subtitle ? <p className="mt-0.5 text-[11px] text-white/45">{subtitle}</p> : null}
        </div>
      </div>
      <ol className="mt-4 space-y-3">
        {steps.map((s, i) => (
          <li key={i} className="flex items-start gap-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
              {s.icon}
            </span>
            <p className="pt-1 text-[13px] leading-snug text-white/70">
              <span className="mr-1.5 font-bold text-accent">{i + 1}.</span>
              {s.text}
            </p>
          </li>
        ))}
      </ol>
    </motion.div>
  );
}
