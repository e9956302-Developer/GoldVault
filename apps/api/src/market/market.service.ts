import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/**
 * International market rates for the public landing page (REQ-126).
 * Spot gold/silver: gold-api.com (free, no key). USD/PKR: open.er-api.com
 * (free, no key). Price history for the graphs: Yahoo Finance chart API for
 * COMEX futures GC=F / SI=F (tracks spot closely). Everything is cached
 * server-side so upstream services are never hammered, and the last good
 * response is served when an upstream fails.
 * Prices are USD per troy ounce; currency/unit conversion happens in the
 * client (1 troy oz = 31.1034768 g; 1 tola = 11.664 g — the GoldVault standard).
 */
type SpotCache = { goldUsdOz: number; silverUsdOz: number; usdPkr: number | null; at: number };
type FxCache = { usdPkr: number; at: number };
type Series = { t: number; p: number }[];
type HistoryCache = { gold: Series; silver: Series; at: number };

const RANGES: Record<string, { yahooRange: string; interval: string; ttlMs: number }> = {
  hourly: { yahooRange: '2d', interval: '15m', ttlMs: 5 * 60_000 },
  daily: { yahooRange: '1mo', interval: '1d', ttlMs: 30 * 60_000 },
  weekly: { yahooRange: '6mo', interval: '1wk', ttlMs: 6 * 3_600_000 },
  monthly: { yahooRange: '2y', interval: '1mo', ttlMs: 6 * 3_600_000 },
};
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; GoldVault/1.0)' };

@Injectable()
export class MarketService {
  private spot: SpotCache | null = null;
  private fx: FxCache | null = null;
  private history = new Map<string, HistoryCache>();
  private dailyCloses: { gold: number[]; silver: number[]; at: number } | null = null;

  private async fetchJson(url: string): Promise<any> {
    const res = await fetch(url, { headers: UA });
    if (!res.ok) throw new Error(`upstream ${res.status} for ${url}`);
    return res.json();
  }

  private async getFx(): Promise<number | null> {
    if (this.fx && Date.now() - this.fx.at < 30 * 60_000) return this.fx.usdPkr;
    try {
      const d = await this.fetchJson('https://open.er-api.com/v6/latest/USD');
      const pkr = Number(d?.rates?.PKR);
      if (pkr > 0) {
        this.fx = { usdPkr: pkr, at: Date.now() };
        return pkr;
      }
    } catch { /* keep last good */ }
    return this.fx?.usdPkr ?? null;
  }

  async getRates() {
    if (this.spot && Date.now() - this.spot.at < 60_000) return this.presentRates();
    try {
      const [gx, sx] = await Promise.all([
        this.fetchJson('https://api.gold-api.com/price/XAU'),
        this.fetchJson('https://api.gold-api.com/price/XAG'),
      ]);
      const gold = Number(gx?.price);
      const silver = Number(sx?.price);
      if (!(gold > 0) || !(silver > 0)) throw new Error('bad spot payload');
      const usdPkr = await this.getFx();
      this.spot = { goldUsdOz: gold, silverUsdOz: silver, usdPkr, at: Date.now() };
    } catch {
      if (!this.spot) throw new ServiceUnavailableException('Market rates are temporarily unavailable');
    }
    return this.presentRates();
  }

  private async presentRates() {
    const s = this.spot!;
    let goldChangePct: number | null = null;
    let silverChangePct: number | null = null;
    try {
      if (!this.dailyCloses || Date.now() - this.dailyCloses.at > 30 * 60_000) {
        const h = await this.loadHistory('daily');
        this.dailyCloses = {
          gold: h.gold.map((x) => x.p),
          silver: h.silver.map((x) => x.p),
          at: Date.now(),
        };
      }
      const pct = (closes: number[]) =>
        closes.length >= 2 ? ((closes[closes.length - 1] - closes[closes.length - 2]) / closes[closes.length - 2]) * 100 : null;
      goldChangePct = pct(this.dailyCloses.gold);
      silverChangePct = pct(this.dailyCloses.silver);
    } catch { /* change chips are optional */ }
    return {
      goldUsdOz: s.goldUsdOz,
      silverUsdOz: s.silverUsdOz,
      usdPkr: s.usdPkr,
      goldChangePct,
      silverChangePct,
      updatedAt: new Date(s.at).toISOString(),
      source: 'Spot: gold-api.com · USD/PKR: exchangerate-api.com · Charts: COMEX via Yahoo Finance',
    };
  }

  private async yahooSeries(symbol: string, yahooRange: string, interval: string): Promise<Series> {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${yahooRange}&interval=${interval}`;
    const d = await this.fetchJson(url);
    const r = d?.chart?.result?.[0];
    const ts: number[] = r?.timestamp ?? [];
    const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    const out: Series = [];
    for (let i = 0; i < ts.length; i++) {
      const p = closes[i];
      if (typeof p === 'number' && p > 0) out.push({ t: ts[i] * 1000, p });
    }
    if (out.length === 0) throw new Error(`no series for ${symbol}`);
    return out;
  }

  private async loadHistory(range: string): Promise<HistoryCache> {
    const cfg = RANGES[range];
    const [gold, silver] = await Promise.all([
      this.yahooSeries('GC=F', cfg.yahooRange, cfg.interval),
      this.yahooSeries('SI=F', cfg.yahooRange, cfg.interval),
    ]);
    const entry = { gold, silver, at: Date.now() };
    this.history.set(range, entry);
    return entry;
  }

  async getHistory(range: string) {
    const cfg = RANGES[range];
    if (!cfg) throw new ServiceUnavailableException(`Unknown range: ${range}`);
    const cached = this.history.get(range);
    if (cached && Date.now() - cached.at < cfg.ttlMs) {
      return { range, gold: cached.gold, silver: cached.silver };
    }
    try {
      const fresh = await this.loadHistory(range);
      return { range, gold: fresh.gold, silver: fresh.silver };
    } catch {
      if (cached) return { range, gold: cached.gold, silver: cached.silver };
      throw new ServiceUnavailableException('Price history is temporarily unavailable');
    }
  }
}
