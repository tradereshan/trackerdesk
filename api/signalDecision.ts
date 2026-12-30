import express from 'express';
import {
  SignalDecisionContextInput,
  evaluateLocalSignalDecision,
} from '../src/utils/signalDecisionEngine.ts';

export function registerSignalDecisionRoutes(app: express.Express): void {
  app.post('/api/gemini/signal-decision', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as SignalDecisionContextInput;
    const symbol = String(body.symbol || '')
      .toUpperCase()
      .replace(/[^A-Z0-9._=^-]/g, '')
      .slice(0, 24);
    const tf = String(body.tf || '1h').trim().slice(0, 16) || '1h';
    const horizon = String(body.horizon || 'swing').trim().slice(0, 20) || 'swing';
    const currentPrice = Number(body.currentPrice);

    if (!symbol || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      res.status(400).json({
        ok: false,
        error: 'Valid symbol and positive currentPrice are required for signal decision scoring.',
      });
      return;
    }

    const payload = evaluateLocalSignalDecision({
      ...body,
      symbol,
      tf,
      horizon,
      currentPrice,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });
}
