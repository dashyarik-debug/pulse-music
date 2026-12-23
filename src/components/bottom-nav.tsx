'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { AudioLines, House, Search, Radio, LibraryBig } from 'lucide-react';

const ITEMS = [
  { href: '/', label: 'Главная', icon: House },
  { href: '/search', label: 'Поиск', icon: Search },
  { href: '/radio', label: 'Радио', icon: Radio },
  { href: '/library', label: 'Медиатека', icon: LibraryBig },
];

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      className="border-t border-white/[0.06] bg-[#0a0a10]/90 backdrop-blur-2xl"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Навигация"
    >
      <div className="hidden min-[1100px]:flex items-center gap-2 text-2xl tracking-tight font-bold mb-10 pl-4">
        <AudioLines className="text-accent" size={29} />
        Pulse
      </div>
      <div className="grid grid-cols-4">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || (href !== '/' && pathname.startsWith(href));
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                if (!navigator.onLine) {
                  e.preventDefault();
                  location.assign(href);
                }
              }}
              className={`relative flex flex-col items-center gap-1 py-2.5 transition-colors ${
                active ? 'text-white' : 'text-white/60'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="nav-glow"
                  className="absolute -top-px h-[2px] w-10 rounded-full bg-accent"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <Icon size={21} strokeWidth={active ? 2.4 : 2} />
              <span className={`text-[10px] font-semibold tracking-wide ${active ? 'text-accent' : ''}`}>
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
