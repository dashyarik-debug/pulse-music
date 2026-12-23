'use client';
import { useRouter } from 'next/navigation';
import { Download, ChevronRight } from 'lucide-react';
import { useInstall } from '@/store/install';
import { useMounted } from '@/lib/hooks';

export function isAppleMobile() {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}
export function InstallBanner({ guide = false }: { guide?: boolean }) {
  const mounted = useMounted();
  const router = useRouter();
  const { standalone, promptEvent } = useInstall();
  if (!mounted || standalone || (guide && !promptEvent)) return null;
  async function install() {
    if (!promptEvent) return router.push('/install');
    useInstall.getState().setPromptEvent(null);
    try {
      await promptEvent.prompt();
      if ((await promptEvent.userChoice).outcome === 'accepted') useInstall.getState().markInstalled();
    } catch {
      router.push('/install');
    }
  }
  return (
    <button
      type="button"
      onClick={install}
      className="flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-3 text-xs font-bold text-accent transition hover:bg-accent/20"
    >
      <Download size={16} />
      Установить приложение
      {isAppleMobile() && <span className="hidden sm:inline"> · Поделиться → На экран «Домой»</span>}
      <ChevronRight size={15} />
    </button>
  );
}
