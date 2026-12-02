import React, { useEffect, useRef, useState } from 'react';

function formatDecimal(n: number, decimals = 2): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export interface AnimatedPriceProps {
  value: unknown;
  symbolKey?: string;
  decimals?: number;
  formatFn?: (n: number) => string;
  placeholder?: string;
  className?: string;
  title?: string;
  showDeltaArrow?: boolean;
  suffix?: React.ReactNode;
}

export const AnimatedPrice: React.FC<AnimatedPriceProps> = ({
  value,
  symbolKey = '',
  decimals = 2,
  formatFn,
  placeholder = '—',
  className = '',
  title,
  showDeltaArrow = false,
  suffix,
}) => {
  const num = value == null || value === '' ? NaN : Number(value);
  const isValid = Number.isFinite(num);

  const prevRef = useRef<{ sym: string; val: number } | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const [flash, setFlash] = useState<{ dir: 'up' | 'dn' | null; seq: number }>({
    dir: null,
    seq: 0,
  });

  useEffect(() => {
    if (!isValid) {
      prevRef.current = symbolKey ? { sym: symbolKey, val: NaN } : null;
      return;
    }

    const prev = prevRef.current;
    if (prev && prev.sym === symbolKey && Number.isFinite(prev.val) && num !== prev.val) {
      const dir: 'up' | 'dn' = num > prev.val ? 'up' : 'dn';
      setFlash((s) => ({ dir, seq: s.seq + 1 }));
      if (clearTimerRef.current) {
        window.clearTimeout(clearTimerRef.current);
      }
      clearTimerRef.current = window.setTimeout(() => {
        setFlash((s) => (s.dir ? { ...s, dir: null } : s));
        clearTimerRef.current = null;
      }, 680);
    } else if (!prev || prev.sym !== symbolKey) {
      // Symbol switched or re-sorted: reset baseline silently without flashing
      if (clearTimerRef.current) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      setFlash((s) => (s.dir ? { ...s, dir: null } : s));
    }

    prevRef.current = { sym: symbolKey, val: num };
  }, [isValid, num, symbolKey]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  const flashClass =
    flash.dir === 'up'
      ? flash.seq % 2 === 0
        ? 'flash-up'
        : 'flash-up-b'
      : flash.dir === 'dn'
        ? flash.seq % 2 === 0
          ? 'flash-dn'
          : 'flash-dn-b'
        : '';

  const formatted = !isValid ? placeholder : formatFn ? formatFn(num) : formatDecimal(num, decimals);

  return (
    <span
      title={title}
      className={`inline-flex items-baseline gap-0.5 tabular-nums transition-colors duration-300 ${flashClass} ${className}`}
    >
      {showDeltaArrow && flash.dir && (
        <span
          aria-hidden="true"
          className={`text-[9px] leading-none ${
            flash.dir === 'up'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400'
          }`}
        >
          {flash.dir === 'up' ? '▲' : '▼'}
        </span>
      )}
      <span>{formatted}</span>
      {suffix}
    </span>
  );
};
