'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, Share, CheckCircle2 } from 'lucide-react';
import { InstallBanner, isAppleMobile } from '@/components/install-banner';
import { useMounted } from '@/lib/hooks';
import { useInstall } from '@/store/install';

const instructions = {
  iPhone: [
    'Открой Pulse в Safari и нажми «Поделиться».',
    'Выбери «На экран Домой». Если пункта нет, открой «Изменить действия».',
    'Включи «Открывать как веб-приложение», если есть такой переключатель. Нажми «Добавить».',
  ],
  Android: [
    'Открой Pulse в Chrome.',
    'Нажми «Установить приложение» или открой меню ⋮ и выбери «Добавить на главный экран».',
    'Выбери «Установить» и запусти Pulse с новой иконки.',
  ],
  ПК: [
    'Открой Pulse в Chrome или Edge.',
    'Нажми значок установки в адресной строке или выбери установку приложения в меню браузера.',
    'На Mac в Safari открой «Файл» → «Добавить в Dock».',
  ],
};
export default function InstallPage() {
  const mounted = useMounted();
  const standalone = useInstall((s) => s.standalone);
  const [selected, select] = useState<keyof typeof instructions>();
  const [notice, setNotice] = useState('');
  const platform =
    selected ??
    (mounted && isAppleMobile() ? 'iPhone' : mounted && /android/i.test(navigator.userAgent) ? 'Android' : 'ПК');
  async function share() {
    const url = location.origin + '/install';
    try {
      if (navigator.share) await navigator.share({ url, title: 'Pulse Music' });
      else {
        await navigator.clipboard.writeText(url);
        setNotice('Ссылка скопирована');
      }
    } catch {
      setNotice(url);
    }
  }
  return (
    <div className="mx-auto max-w-lg px-5 pt-[calc(16px+env(safe-area-inset-top))]">
      <Link href="/" className="flex items-center gap-2 text-sm text-white/65">
        <ArrowLeft size={18} />
        Главная
      </Link>
      <div className="my-7 flex items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" width={76} height={76} alt="" className="rounded-2xl" />
        <div>
          <h1 className="text-2xl font-bold">Pulse Music</h1>
          <p className="text-sm text-white/65">Музыка в отдельном окне</p>
        </div>
      </div>
      {standalone ? (
        <p className="flex gap-2 text-accent">
          <CheckCircle2 />
          Приложение установлено
        </p>
      ) : (
        <>
          <InstallBanner guide />
          <div className="my-5 flex gap-1 rounded-full bg-white/5 p-1">
            {(Object.keys(instructions) as (keyof typeof instructions)[]).map((key) => (
              <button
                key={key}
                aria-pressed={key === platform}
                onClick={() => select(key)}
                className="flex-1 rounded-full py-3 text-sm font-bold aria-pressed:bg-accent aria-pressed:text-black"
              >
                {key}
              </button>
            ))}
          </div>
          <ol className="space-y-4">
            {instructions[platform].map((step, i) => (
              <li className="flex gap-3 text-[15px] leading-relaxed" key={step}>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent/10 text-sm text-accent">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="mt-8 border-t border-white/10 pt-5">
        <button onClick={share} className="flex items-center gap-2 text-sm font-bold text-accent">
          <Share size={17} />
          Поделиться ссылкой
        </button>
        <p className="break-all py-2 text-xs">{notice}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/api/download-app?type=qr"
          alt="QR-код для установки на телефон"
          width={152}
          height={152}
          className="rounded-xl"
        />
      </div>
    </div>
  );
}
