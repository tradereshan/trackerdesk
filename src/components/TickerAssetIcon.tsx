import React from 'react';
import { TvTickerData } from '../services/tradingViewTicker';

type RegionCode = 'US' | 'IN' | 'DE' | 'GB' | 'JP' | 'HK' | 'EU' | 'CH' | 'AU' | 'CA';

function resolveRegion(tvTicker: string, code: string): RegionCode | null {
  switch (tvTicker) {
    case 'SP:SPX':
    case 'NASDAQ:NDX':
    case 'DJ:DJI':
    case 'TVC:RUT':
    case 'TVC:US10Y':
    case 'CME_MINI:ES1!':
    case 'CME_MINI:NQ1!':
    case 'CBOT_MINI:YM1!':
    case 'TVC:DXY':
      return 'US';
    case 'NSE:NIFTY':
    case 'NSE:BANKNIFTY':
    case 'BSE:SENSEX':
    case 'NSEIX:NIFTY1!':
    case 'FX_IDC:USDINR':
      return 'IN';
    case 'XETR:DAX':
      return 'DE';
    case 'FTSE:UKX':
    case 'FX:GBPUSD':
      return 'GB';
    case 'TVC:NI225':
    case 'FX:USDJPY':
      return 'JP';
    case 'TVC:HSI':
      return 'HK';
    case 'FX:EURUSD':
      return 'EU';
    case 'FX:USDCHF':
      return 'CH';
    case 'FX:AUDUSD':
      return 'AU';
    case 'FX:USDCAD':
      return 'CA';
    default: {
      const c = code.toUpperCase();
      if (c.includes('NIFTY') || c === 'BSE' || c === 'BNK') return 'IN';
      if (c === 'SPX' || c === 'NDX' || c === 'DOW' || c === 'RUT' || c === 'DXY') return 'US';
      return null;
    }
  }
}

const FlagSvg: React.FC<{ region: RegionCode; className?: string }> = ({
  region,
  className = 'w-3.5 h-2.5 shrink-0 rounded-[1.5px] overflow-hidden',
}) => {
  switch (region) {
    case 'US':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#ffffff" />
          <rect y="0" width="18" height="1.7" fill="#dc2626" />
          <rect y="3.4" width="18" height="1.7" fill="#dc2626" />
          <rect y="6.8" width="18" height="1.7" fill="#dc2626" />
          <rect y="10.2" width="18" height="1.8" fill="#dc2626" />
          <rect width="8" height="6.8" fill="#1d4ed8" />
          <circle cx="2.2" cy="1.9" r="0.6" fill="#ffffff" />
          <circle cx="4.5" cy="1.9" r="0.6" fill="#ffffff" />
          <circle cx="6.2" cy="3.4" r="0.6" fill="#ffffff" />
          <circle cx="2.2" cy="4.9" r="0.6" fill="#ffffff" />
          <circle cx="4.5" cy="4.9" r="0.6" fill="#ffffff" />
        </svg>
      );
    case 'IN':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="4" y="0" fill="#f97316" />
          <rect width="18" height="4" y="4" fill="#ffffff" />
          <rect width="18" height="4" y="8" fill="#16a34a" />
          <circle cx="9" cy="6" r="1.4" fill="none" stroke="#1d4ed8" strokeWidth="0.7" />
          <circle cx="9" cy="6" r="0.4" fill="#1d4ed8" />
        </svg>
      );
    case 'DE':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="4" y="0" fill="#111827" />
          <rect width="18" height="4" y="4" fill="#dc2626" />
          <rect width="18" height="4" y="8" fill="#facc15" />
        </svg>
      );
    case 'GB':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#1e3a8a" />
          <path d="M0 0 L18 12 M18 0 L0 12" stroke="#ffffff" strokeWidth="2.2" />
          <path d="M0 0 L18 12 M18 0 L0 12" stroke="#dc2626" strokeWidth="1" />
          <path d="M9 0 V12 M0 6 H18" stroke="#ffffff" strokeWidth="3.2" />
          <path d="M9 0 V12 M0 6 H18" stroke="#dc2626" strokeWidth="1.8" />
        </svg>
      );
    case 'JP':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.6" />
          <circle cx="9" cy="6" r="3.2" fill="#dc2626" />
        </svg>
      );
    case 'HK':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#dc2626" />
          <circle cx="9" cy="6" r="2.3" fill="none" stroke="#ffffff" strokeWidth="1.1" strokeDasharray="1.8 1.2" />
          <circle cx="9" cy="6" r="0.8" fill="#ffffff" />
        </svg>
      );
    case 'EU':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#1d4ed8" />
          <circle cx="9" cy="6" r="3.4" fill="none" stroke="#facc15" strokeWidth="1.1" strokeDasharray="1 1.6" />
        </svg>
      );
    case 'CH':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#dc2626" />
          <rect x="7.7" y="2.5" width="2.6" height="7" fill="#ffffff" />
          <rect x="5.5" y="4.7" width="7" height="2.6" fill="#ffffff" />
        </svg>
      );
    case 'AU':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#1e3a8a" />
          <rect width="8" height="6" fill="#1e40af" />
          <path d="M4 0 V6 M0 3 H8" stroke="#ffffff" strokeWidth="1.4" />
          <path d="M4 0 V6 M0 3 H8" stroke="#dc2626" strokeWidth="0.8" />
          <circle cx="13" cy="3.5" r="0.9" fill="#ffffff" />
          <circle cx="14.5" cy="7.5" r="0.8" fill="#ffffff" />
          <circle cx="11" cy="8.5" r="0.9" fill="#ffffff" />
        </svg>
      );
    case 'CA':
      return (
        <svg viewBox="0 0 18 12" className={className} aria-hidden="true">
          <rect width="18" height="12" fill="#ffffff" />
          <rect width="4.5" height="12" x="0" fill="#dc2626" />
          <rect width="4.5" height="12" x="13.5" fill="#dc2626" />
          <path d="M9 2.6 L10.2 5.4 L12.2 5 L10.6 7 L11.1 9 L9 8 L6.9 9 L7.4 7 L5.8 5 L7.8 5.4 Z" fill="#dc2626" />
        </svg>
      );
  }
};

const CryptoSvg: React.FC<{ code: string }> = ({ code }) => {
  const c = code.toUpperCase();
  if (c === 'BTC') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#f7931a" />
        <text x="7" y="10" textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#ffffff" fontFamily="monospace">
          ₿
        </text>
      </svg>
    );
  }
  if (c === 'ETH') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#627eea" />
        <path d="M7 2.4 L10 7.1 L7 8.8 L4 7.1 Z M7 9.4 L10 7.8 L7 11.7 L4 7.8 Z" fill="#ffffff" />
      </svg>
    );
  }
  if (c === 'SOL') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#18181b" />
        <path d="M4 4.5 H10.5 L9.5 5.8 H3 Z" fill="#14f195" />
        <path d="M3 7 H9.5 L10.5 8.3 H4 Z" fill="#00c2ff" />
        <path d="M4 9.5 H10.5 L9.5 10.8 H3 Z" fill="#9945ff" />
      </svg>
    );
  }
  if (c === 'BNB') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#f3ba2f" />
        <path d="M7 3 L9.2 5.2 L7 7.4 L4.8 5.2 Z M7 6.6 L9.2 8.8 L7 11 L4.8 8.8 Z" fill="#ffffff" />
      </svg>
    );
  }
  if (c === 'XRP') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#2563eb" />
        <path d="M4.2 4.2 L7 6.8 L9.8 4.2 M4.2 9.8 L7 7.2 L9.8 9.8" stroke="#ffffff" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  if (c === 'DOGE') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#c2a633" />
        <text x="7" y="9.8" textAnchor="middle" fontSize="8" fontWeight="bold" fill="#ffffff" fontFamily="monospace">
          Ð
        </text>
      </svg>
    );
  }
  if (c === 'ZEC') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <circle cx="7" cy="7" r="6.5" fill="#ecb244" />
        <text x="7" y="9.8" textAnchor="middle" fontSize="8" fontWeight="bold" fill="#18181b" fontFamily="monospace">
          Z
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
      <circle cx="7" cy="7" r="6.5" fill="#64748b" />
      <circle cx="7" cy="7" r="2.3" fill="#ffffff" />
    </svg>
  );
};

const CommoditySvg: React.FC<{ code: string }> = ({ code }) => {
  const c = code.toUpperCase();
  if (c === 'CRUDE' || c === 'BRENT') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <path d="M7 2 C5 5 3.5 7 3.5 9.2 A3.5 3.5 0 0 0 10.5 9.2 C10.5 7 9 5 7 2 Z" fill="#475569" />
      </svg>
    );
  }
  if (c === 'NATGAS') {
    return (
      <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
        <path d="M7.5 1.8 C9.2 4.2 10.5 6 10.5 8.5 A3.5 3.5 0 0 1 3.5 8.5 C3.5 6.3 5 4.8 6 4 C6 5.4 7 6 7.5 1.8 Z" fill="#f97316" />
      </svg>
    );
  }
  const fill = c === 'SILVER' ? '#94a3b8' : c === 'COPPER' ? '#d97706' : '#eab308';
  return (
    <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0" aria-hidden="true">
      <polygon points="3,4.5 11,4.5 12.5,10 1.5,10" fill={fill} />
    </svg>
  );
};

export const TickerAssetIcon: React.FC<{
  item: Pick<TvTickerData, 'tvTicker' | 'code' | 'category'>;
}> = ({ item }) => {
  if (item.category === 'crypto') {
    return <CryptoSvg code={item.code} />;
  }
  if (item.category === 'commodities') {
    return <CommoditySvg code={item.code} />;
  }
  const region = resolveRegion(item.tvTicker, item.code);
  if (region) {
    return <FlagSvg region={region} />;
  }
  return null;
};
