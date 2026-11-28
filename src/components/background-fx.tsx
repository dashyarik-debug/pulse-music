export function BackgroundFX() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-0 overflow-hidden bg-[#050508]" aria-hidden>
      {/* ambient orbs follow the selected accent */}
      <div className="orb absolute -top-32 left-[8%] h-[420px] w-[420px] rounded-full bg-accent/[0.06] blur-[110px]" />
      <div
        className="orb absolute bottom-[-15%] right-[-10%] h-[520px] w-[520px] rounded-full bg-violet-600/[0.09] blur-[130px]"
        style={{ animationDelay: '-7s' }}
      />
      <div
        className="orb absolute left-[-20%] top-[35%] h-[380px] w-[380px] rounded-full bg-fuchsia-600/[0.05] blur-[110px]"
        style={{ animationDelay: '-3.5s' }}
      />
      {/* film grain */}
      <div
        className="absolute inset-0 opacity-[0.05] mix-blend-overlay"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
        }}
      />
      {/* desktop side wordmarks */}
      <span className="absolute left-6 top-1/2 hidden -translate-y-1/2 select-none font-display text-[84px] font-black uppercase tracking-tighter text-white/[0.025] [writing-mode:vertical-rl] lg:block">
        Без рекламы
      </span>
      <span className="absolute right-6 top-1/2 hidden -translate-y-1/2 select-none font-display text-[84px] font-black uppercase tracking-tighter text-white/[0.025] [writing-mode:vertical-rl] lg:block">
        Pulse
      </span>
    </div>
  );
}
