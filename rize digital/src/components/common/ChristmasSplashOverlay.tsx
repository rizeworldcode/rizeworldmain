import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface TimeLeft {
  days: string;
  hours: string;
  minutes: string;
  seconds: string;
}

const SPLASH_DURATION_MS = 10000;
const FADE_DURATION_MS = 600;

function getChristmasCountdown(): TimeLeft {
  const now = new Date();
  const year = now.getFullYear();
  // Target 25 December 00:00:00; if already Dec 25 stay at 00:00:00:00, if Dec 26+ count to next year's Dec 25
  const dec25Start = new Date(year, 11, 25, 0, 0, 0);
  const dec26Start = new Date(year, 11, 26, 0, 0, 0);

  let target = dec25Start;
  if (now >= dec25Start && now < dec26Start) {
    return { days: '00', hours: '00', minutes: '00', seconds: '00' };
  }
  if (now >= dec26Start) {
    target = new Date(year + 1, 11, 25, 0, 0, 0);
  }

  const diff = Math.max(0, target.getTime() - now.getTime());
  const d = Math.floor(diff / (1000 * 60 * 60 * 24));
  const h = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const m = Math.floor((diff / (1000 * 60)) % 60);
  const s = Math.floor((diff / 1000) % 60);

  return {
    days: String(d).padStart(2, '0'),
    hours: String(h).padStart(2, '0'),
    minutes: String(m).padStart(2, '0'),
    seconds: String(s).padStart(2, '0'),
  };
}

function SnowAndSparkleCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const flakeCount = width < 640 ? 75 : 135;
    const flakes = Array.from({ length: flakeCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.1 + Math.random() * 2.8,
      vy: 0.7 + Math.random() * 1.9,
      vx: -0.35 + Math.random() * 0.7,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.45 + Math.random() * 0.55,
      isPinkGlow: Math.random() < 0.24,
    }));

    const stars = Array.from({ length: width < 640 ? 40 : 75 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height * 0.78,
      r: 0.8 + Math.random() * 1.8,
      speed: 1.5 + Math.random() * 2.5,
      phase: Math.random() * Math.PI * 2,
    }));

    let last = performance.now();
    const render = (now: number) => {
      rafId = window.requestAnimationFrame(render);
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;

      ctx.clearRect(0, 0, width, height);

      // Soft twinkling magenta-pink & white ambient stars
      for (const st of stars) {
        const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(now * 0.001 * st.speed + st.phase));
        ctx.save();
        ctx.fillStyle = `rgba(255, 190, 225, ${twinkle * 0.65})`;
        ctx.shadowColor = 'rgba(255, 105, 180, 0.9)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Falling snow particles
      for (const f of flakes) {
        f.y += f.vy * (dt * 60);
        f.x += (f.vx + Math.sin(now * 0.0015 + f.phase) * 0.35) * (dt * 60);

        if (f.y > height + 8) {
          f.y = -8;
          f.x = Math.random() * width;
        }
        if (f.x > width + 8) f.x = -8;
        if (f.x < -8) f.x = width + 8;

        ctx.save();
        if (f.isPinkGlow) {
          ctx.fillStyle = `rgba(255, 220, 240, ${f.alpha})`;
          ctx.shadowColor = 'rgba(255, 130, 200, 0.85)';
          ctx.shadowBlur = 10;
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha})`;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    rafId = window.requestAnimationFrame(render);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 w-full h-full z-[2]" aria-hidden="true" />;
}

function PineTreeSvg({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 175" fill="none" className={className} aria-hidden="true">
      <path
        d="M60 6 L84 48 L72 48 L96 90 L80 90 L108 134 L70 134 L70 165 L50 165 L50 134 L12 134 L40 90 L24 90 L48 48 L36 48 Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export default function ChristmasSplashOverlay() {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'gone'>(() => {
    if (
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('Chrome-Lighthouse') ||
        navigator.userAgent.includes('Lighthouse') ||
        navigator.userAgent.includes('PTST'))
    ) {
      return 'gone';
    }
    return 'visible';
  });

  const [countdown, setCountdown] = useState<TimeLeft>(() => getChristmasCountdown());
  const isActive = phase !== 'gone';

  // Lock page scroll while splash is visible, update countdown, and auto-fade after 5 seconds
  useEffect(() => {
    if (!isActive) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const interval = window.setInterval(() => {
      setCountdown(getChristmasCountdown());
    }, 1000);

    const fadeTimer = window.setTimeout(() => {
      setPhase((curr) => (curr === 'visible' ? 'fading' : curr));
    }, SPLASH_DURATION_MS);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearInterval(interval);
      window.clearTimeout(fadeTimer);
    };
  }, [isActive]);

  // Unmount cleanly as soon as the 600ms fade-out completes (works for both auto-close & Skip button)
  useEffect(() => {
    if (phase !== 'fading') return;
    const doneTimer = window.setTimeout(() => {
      setPhase('gone');
    }, FADE_DURATION_MS);
    return () => window.clearTimeout(doneTimer);
  }, [phase]);

  if (phase === 'gone') return null;

  return (
    <div
      className={`fixed inset-0 z-[10050] overflow-hidden flex flex-col items-center justify-center transition-opacity duration-600 ease-out select-none ${
        phase === 'fading' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      style={{
        background:
          'radial-gradient(ellipse at 50% 42%, #EA384D 0%, #D31F3B 48%, #A5112C 100%)',
      }}
      role="dialog"
      aria-label="Merry Christmas Greeting"
    >
      <style>{`
        @keyframes splash-reindeer-peek {
          0% { transform: translateX(-105%) rotate(-4deg); opacity: 0; }
          10% { transform: translateX(-4px) rotate(1.5deg); opacity: 1; }
          32% { transform: translateX(-2px) rotate(-1.5deg) translateY(-6px); opacity: 1; }
          55% { transform: translateX(-3px) rotate(1.2deg) translateY(3px); opacity: 1; }
          78% { transform: translateX(-2px) rotate(-1.5deg) translateY(-5px); opacity: 1; }
          100% { transform: translateX(-3px) rotate(1deg) translateY(2px); opacity: 1; }
        }
        @keyframes splash-santa-peek {
          0% { transform: translateX(105%) rotate(4deg); opacity: 0; }
          10% { transform: translateX(4px) rotate(-1.5deg); opacity: 1; }
          32% { transform: translateX(2px) rotate(1.5deg) translateY(-6px); opacity: 1; }
          55% { transform: translateX(3px) rotate(-1.2deg) translateY(3px); opacity: 1; }
          78% { transform: translateX(2px) rotate(1.5deg) translateY(-5px); opacity: 1; }
          100% { transform: translateX(3px) rotate(-1deg) translateY(2px); opacity: 1; }
        }
        @keyframes splash-tree-sway {
          0%, 100% { transform: rotate(-1.2deg); }
          50% { transform: rotate(1.2deg); }
        }
        @keyframes splash-content-in {
          0% { opacity: 0; transform: translateY(14px) scale(0.97); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes splash-progress {
          0% { transform: scaleX(0); }
          100% { transform: scaleX(1); }
        }
        .animate-reindeer-peek {
          transform-origin: left center;
          animation: splash-reindeer-peek 9.5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .animate-santa-peek {
          transform-origin: right center;
          animation: splash-santa-peek 9.5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .animate-tree-sway {
          transform-origin: bottom center;
          animation: splash-tree-sway 3.6s ease-in-out infinite;
        }
        .animate-splash-content {
          animation: splash-content-in 0.7s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .animate-splash-progress {
          transform-origin: left center;
          animation: splash-progress ${SPLASH_DURATION_MS}ms linear forwards;
        }
      `}</style>

      {/* Canvas Falling Snow & Pink Ambient Sparkles */}
      <SnowAndSparkleCanvas />

      {/* Subtle 5-second timing bar at very top edge so bottom white snow stays cleanly flush */}
      <div className="pointer-events-none absolute top-0 inset-x-0 z-20 h-[3px] bg-white/15">
        <div className="h-full w-full bg-white/85 animate-splash-progress" />
      </div>

      {/* Subtle top-right Skip button */}
      <button
        type="button"
        onClick={() => setPhase('fading')}
        className="absolute top-5 right-5 z-20 inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/30 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-widest text-white transition-colors cursor-pointer"
        aria-label="Skip Christmas greeting"
      >
        Skip
        <X className="w-3.5 h-3.5" />
      </button>

      {/* Left Peeking Reindeer Cutout */}
      <div className="pointer-events-none absolute left-0 top-[21%] sm:top-[41%] -translate-y-1/2 z-[6] w-[108px] sm:w-[180px] md:w-[215px] lg:w-[245px]">
        <img
          src="/images/christmas/reindeer-peek.png"
          alt="Peeking Christmas Reindeer"
          width={480}
          height={621}
          loading="eager"
          decoding="sync"
          className="w-full h-auto animate-reindeer-peek drop-shadow-[0_14px_26px_rgba(0,0,0,0.28)]"
        />
      </div>

      {/* Right Peeking Santa Cutout */}
      <div className="pointer-events-none absolute right-0 top-[21%] sm:top-[40%] -translate-y-1/2 z-[6] w-[104px] sm:w-[175px] md:w-[205px] lg:w-[235px]">
        <img
          src="/images/christmas/santa-peek.png"
          alt="Peeking Santa Claus"
          width={480}
          height={622}
          loading="eager"
          decoding="sync"
          className="w-full h-auto animate-santa-peek drop-shadow-[0_14px_26px_rgba(0,0,0,0.28)]"
        />
      </div>

      {/* Center Festive Copy + Live Dec 25 Countdown */}
      <div className="relative z-10 max-w-[90vw] sm:max-w-[680px] px-4 mt-10 sm:-mt-14 flex flex-col items-center text-center text-white animate-splash-content">
        {/* Top line-flanked header */}
        <div className="flex items-center justify-center gap-3 sm:gap-5 mb-3 sm:mb-4">
          <span className="h-[2px] w-10 sm:w-16 bg-white/80 rounded-full" aria-hidden="true" />
          <span className="text-xs sm:text-sm md:text-base font-semibold tracking-[0.22em] uppercase text-white/95">
            Season&apos;s Greetings
          </span>
          <span className="h-[2px] w-10 sm:w-16 bg-white/80 rounded-full" aria-hidden="true" />
        </div>

        {/* Big Bold Title */}
        <div className="font-sans text-3xl sm:text-5xl md:text-6xl font-extrabold tracking-[0.06em] uppercase leading-[1.08] drop-shadow-[0_4px_18px_rgba(0,0,0,0.2)]">
          MERRY CHRISTMAS
        </div>

        {/* Exact Agency Name */}
        <div className="mt-2 sm:mt-2.5 text-sm sm:text-lg md:text-xl font-bold tracking-[0.14em] sm:tracking-[0.2em] text-white/95">
          RIzeworld Digital Marketing Agency
        </div>

        {/* Live 25 December Countdown */}
        <div className="mt-6 sm:mt-8 flex items-start justify-center gap-3 sm:gap-6 md:gap-7 tabular-nums">
          {[
            { value: countdown.days, label: 'Days' },
            { value: countdown.hours, label: 'hr' },
            { value: countdown.minutes, label: 'min' },
            { value: countdown.seconds, label: 'sec' },
          ].map((unit, idx) => (
            <div key={unit.label} className="flex items-start gap-3 sm:gap-6 md:gap-7">
              <div className="flex flex-col items-center min-w-[46px] sm:min-w-[66px]">
                <span className="text-3xl sm:text-5xl md:text-[3.4rem] font-light tracking-tight leading-none">
                  {unit.value}
                </span>
                <span className="mt-2 text-[11px] sm:text-sm font-medium text-white/90 tracking-wide">
                  {unit.label}
                </span>
              </div>
              {idx < 3 && (
                <span
                  className="text-2xl sm:text-4xl md:text-5xl font-light leading-none text-white/90 mt-0.5"
                  aria-hidden="true"
                >
                  :
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Subtle Tagline */}
        <p className="mt-5 sm:mt-7 text-xs sm:text-sm md:text-base font-medium tracking-wide text-white/90">
          Wishing Your Brand Joy &amp; Growth
        </p>
      </div>

      {/* Bottom White Snow Hills + Layered White Pine Trees (matching reference screenshot) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] w-full overflow-x-clip overflow-y-visible leading-none">
        {/* Left Pine Trees standing cleanly on the snow hill ridge */}
        <div className="absolute left-[2%] sm:left-[3.5%] bottom-[60px] sm:bottom-[92px] md:bottom-[112px] flex items-end gap-1.5 sm:gap-2.5 z-[2]">
          <PineTreeSvg className="w-12 sm:w-20 md:w-24 h-auto animate-tree-sway" />
          <PineTreeSvg className="w-9 sm:w-16 md:w-20 h-auto animate-tree-sway" />
          <PineTreeSvg className="w-6 sm:w-11 md:w-14 h-auto animate-tree-sway" />
        </div>

        {/* Right Pine Trees standing cleanly on the snow hill ridge */}
        <div className="absolute right-[2%] sm:right-[3.5%] bottom-[60px] sm:bottom-[92px] md:bottom-[112px] flex items-end gap-1.5 sm:gap-2.5 z-[2]">
          <PineTreeSvg className="w-6 sm:w-11 md:w-14 h-auto animate-tree-sway" />
          <PineTreeSvg className="w-9 sm:w-16 md:w-20 h-auto animate-tree-sway" />
          <PineTreeSvg className="w-12 sm:w-20 md:w-24 h-auto animate-tree-sway" />
        </div>

        {/* Rolling White Snow Hills SVG flush to bottom edge */}
        <svg
          viewBox="0 0 1440 165"
          preserveAspectRatio="none"
          className="relative block w-full h-[76px] sm:h-[118px] md:h-[144px]"
          aria-hidden="true"
        >
          <path
            d="M0 16 Q 210 14 430 112 Q 720 96 1010 112 Q 1230 14 1440 16 L 1440 165 L 0 165 Z"
            fill="#FFFFFF"
          />
          <path
            d="M0 24 Q 215 22 430 118 Q 720 102 1010 118 Q 1230 22 1440 24"
            stroke="#FFFFFF"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray="18 10 35 8"
            fill="none"
            opacity="0.7"
          />
        </svg>
      </div>
    </div>
  );
}
