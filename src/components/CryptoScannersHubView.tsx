import React, { useState } from 'react';
import { SimPrefillTarget, SymbolSource } from '../types';
import { AiCryptoScannerView } from './AiCryptoScannerView';
import { LevelBreakoutScannerView } from './LevelBreakoutScannerView';
import { BreakoutDeskView } from './BreakoutDeskView';
import { VolatilitySqueezeRadarView } from './VolatilitySqueezeRadarView';
import { Activity, Bot, LineChart, Zap } from 'lucide-react';

interface CryptoScannersHubViewProps {
  theme: 'slate' | 'paper';
  onSelectSymbol: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

type ScannerTabId = 'ai' | 'level' | 'desk' | 'squeeze';

export const CryptoScannersHubView: React.FC<CryptoScannersHubViewProps> = ({
  theme,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<ScannerTabId>('desk');
  const isDark = theme === 'slate';

  return (
    <div className="space-y-3">
      {/* Unified Scanners Sub-Navigation Bar */}
      <div className={`p-2 rounded-xl border flex flex-wrap gap-2 items-center justify-between ${isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-900'}`}>
        <div className="flex items-center gap-2">
          <span className="font-extrabold text-sm px-2 flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-blue-500" /> Crypto Scanners Suite
          </span>
        </div>
        <div
          className={`flex flex-wrap items-center gap-1.5 p-1 rounded-lg border ${
            isDark
              ? 'bg-slate-950 border-slate-800'
              : 'bg-slate-100 border-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('desk')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
              activeTab === 'desk'
                ? 'bg-blue-600 text-white shadow-sm'
                : isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5" /> Breakout Desk (HTML Pro)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('level')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
              activeTab === 'level'
                ? 'bg-blue-600 text-white shadow-sm'
                : isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <LineChart className="w-3.5 h-3.5" /> Level Breakout
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('squeeze')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
              activeTab === 'squeeze'
                ? 'bg-blue-600 text-white shadow-sm'
                : isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5" /> Volatility Squeeze
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ai')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
              activeTab === 'ai'
                ? 'bg-blue-600 text-white shadow-sm'
                : isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <Bot className="w-3.5 h-3.5" /> AI Crypto Scanner
          </button>
        </div>
      </div>

      {/* Active Scanner View Container */}
      <div className="transition-all duration-200">
        {activeTab === 'desk' && (
          <BreakoutDeskView
            theme={theme}
            onSelectSymbol={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
            onToast={onToast}
          />
        )}
        {activeTab === 'level' && (
          <LevelBreakoutScannerView
            theme={theme}
            onSelectSymbol={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
            onToast={onToast}
          />
        )}
        {activeTab === 'squeeze' && (
          <VolatilitySqueezeRadarView
            onSelectSymbol={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
          />
        )}
        {activeTab === 'ai' && (
          <AiCryptoScannerView
            onSelectSymbol={(s, src, explicitTf) => {
              onSelectSymbol(s, src, explicitTf, 'spot');
            }}
            onSimulateSymbol={onSimulateSymbol}
            onToast={onToast}
          />
        )}
      </div>
    </div>
  );
};

