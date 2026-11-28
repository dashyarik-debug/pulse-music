'use client';

import Link from 'next/link';
import { ArrowRight, Smartphone } from 'lucide-react';
import { motion } from 'framer-motion';
import { useInstall } from '@/store/install';
import { useMounted } from '@/lib/hooks';

export function InstallBanner() {
  const mounted = useMounted();
  const standalone = useInstall((s) => s.standalone);

  if (mounted && standalone) return null;

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
      <Link
        href="/install"
        className="group flex items-center gap-4 overflow-hidden rounded-3xl border border-accent/25 bg-gradient-to-r from-accent/[0.12] via-accent/[0.05] to-transparent p-4 transition-colors hover:border-accent/45"
      >
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent text-black shadow-lg shadow-accent/20">
          <Smartphone size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold leading-tight text-white">Установить как приложение</span>
          <span className="mt-0.5 block truncate text-xs text-white/50">
            С телефона — в один тап. Иконка на рабочем столе, офлайн-режим.
          </span>
        </span>
        <ArrowRight size={20} className="shrink-0 text-accent transition-transform group-hover:translate-x-1" />
      </Link>
    </motion.div>
  );
}
