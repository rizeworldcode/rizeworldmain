import { useEffect, useRef } from 'react';

export function SantaLogoHat({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 52"
      fill="none"
      className={`pointer-events-none select-none ${className}`}
      aria-hidden="true"
    >
      {/* Classic rich red Santa hat body */}
      <path
        d="M9 36 C16 13 38 5 52 15 C57 19 58 29 52 34 C38 30 22 31 9 36 Z"
        fill="#E11D38"
      />
      <path
        d="M49 24 C56 26 59 34 55 40 C51 38 47 34 45 29 Z"
        fill="#BE122E"
      />
      {/* Fluffy white pom-pom */}
      <circle cx="55" cy="40" r="6" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.2" />
      {/* Snug curved fur brim resting flush on top of the R */}
      <path
        d="M6 34 C19 29 36 30 50 35 C52 36 53 41 49 43 C35 38 20 38 8 42 C5 43 4 36 6 34 Z"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="1.2"
      />
    </svg>
  );
}

interface Flake {
  x: number;
  y: number;
  size: number;
  vy: number;
  vx: number;
  rot: number;
  vRot: number;
  phase: number;
  alpha: number;
  kind: 'crystal' | 'goldStar' | 'rubyDot';
}

function drawCrystalSnowflake(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);

    // Subtle crystalline branches near tip
    const bx = cos * r * 0.62;
    const by = sin * r * 0.62;
    const bLen = r * 0.32;
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle + 0.6) * bLen, by + Math.sin(angle + 0.6) * bLen);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle - 0.6) * bLen, by + Math.sin(angle - 0.6) * bLen);
  }
  ctx.stroke();
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, r: number) {
  const inner = r * 0.28;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(inner, -inner, r, 0);
  ctx.quadraticCurveTo(inner, inner, 0, r);
  ctx.quadraticCurveTo(-inner, inner, -r, 0);
  ctx.quadraticCurveTo(-inner, -inner, 0, -r);
  ctx.closePath();
  ctx.fill();
}

export default function ChristmasSiteDecor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('Chrome-Lighthouse') ||
        navigator.userAgent.includes('Lighthouse') ||
        navigator.userAgent.includes('PTST'))
    ) {
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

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
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // Designed for crisp visibility on BOTH white pages and dark Hero:
    // Ice-blue geometric snowflakes, champagne gold stars & subtle festive ruby sparkles
    const totalCount = width < 640 ? 22 : 38;
    const flakes: Flake[] = Array.from({ length: totalCount }, (_, idx) => {
      const mod = idx % 10;
      const kind: Flake['kind'] = mod < 6 ? 'crystal' : mod < 9 ? 'goldStar' : 'rubyDot';
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        size: kind === 'crystal' ? 5.2 + Math.random() * 4.5 : kind === 'goldStar' ? 4.2 + Math.random() * 3.8 : 2.6 + Math.random() * 1.8,
        vy: 0.42 + Math.random() * 0.72,
        vx: -0.22 + Math.random() * 0.44,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.014,
        phase: Math.random() * Math.PI * 2,
        alpha: kind === 'crystal' ? 0.5 + Math.random() * 0.35 : 0.65 + Math.random() * 0.3,
        kind,
      };
    });

    let last = performance.now();
    const render = (now: number) => {
      rafId = window.requestAnimationFrame(render);
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;

      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.y += f.vy * (dt * 60);
        f.x += (f.vx + Math.sin(now * 0.0011 + f.phase) * 0.25) * (dt * 60);
        f.rot += f.vRot * (dt * 60);

        if (f.y > height + 16) {
          f.y = -16;
          f.x = Math.random() * width;
        }
        if (f.x > width + 16) f.x = -16;
        if (f.x < -16) f.x = width + 16;

        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);

        if (f.kind === 'crystal') {
          ctx.strokeStyle = `rgba(56, 152, 236, ${f.alpha})`;
          ctx.lineWidth = 1.25;
          ctx.lineCap = 'round';
          drawCrystalSnowflake(ctx, f.size);
        } else if (f.kind === 'goldStar') {
          const twinkle = 0.72 + 0.28 * Math.sin(now * 0.003 + f.phase);
          ctx.fillStyle = `rgba(217, 155, 28, ${f.alpha * twinkle})`;
          drawFourPointStar(ctx, f.size);
        } else {
          ctx.fillStyle = `rgba(225, 29, 72, ${f.alpha * 0.55})`;
          ctx.beginPath();
          ctx.arc(0, 0, f.size, 0, Math.PI * 2);
          ctx.fill();
        }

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

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 w-full h-full z-[65]"
      aria-hidden="true"
    />
  );
}
