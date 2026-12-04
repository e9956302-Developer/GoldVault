'use client';
import { useEffect, useRef, type ReactNode } from 'react';

// Scroll reveal for the public landing page (landing reorganisation,
// Part 5): elements are FULLY VISIBLE by default. On mount — and only
// when the visitor has not requested reduced motion — the wrapper arms
// a hidden starting state (opacity 0, slight upward offset) and an
// IntersectionObserver fades it in once, the first time it enters the
// viewport, then unobserves it. With JavaScript disabled, blocked or
// failed, nothing is ever armed and all content is simply visible.
export default function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.classList.add('gv-reveal-armed');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            el.classList.add('gv-reveal-in');
            io.disconnect();
          }
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -2% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={className} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </div>
  );
}
