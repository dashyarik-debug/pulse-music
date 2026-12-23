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
    </div>
  );
}
