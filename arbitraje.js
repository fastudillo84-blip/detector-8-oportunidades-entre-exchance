export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const capital = Math.max(1, parseFloat(req.query?.capital) || 150);
  const netFee = Math.max(0, parseFloat(req.query?.netFee) ?? 0.10);
  const minRoi = req.query?.minRoi !== undefined && req.query?.minRoi !== "" && !isNaN(parseFloat(req.query?.minRoi))
    ? parseFloat(req.query.minRoi)
    : 0.2;

  // Lista negra manual: agrega aquí las monedas con retiros/depósitos cerrados para ignorarlas siempre
  const EXCLUIR = new Set(["EJEMPLO1", "EJEMPLO2"].map(c => c.toUpperCase()));
  // Tope máximo de spread bruto (%): spreads muy altos suelen ser retiros bloqueados o monedas distintas
  const MAX_GROSS_SPREAD = Math.max(0.5, parseFloat(req.query?.maxSpread) || 8);

  // 8 exchanges activos (sin Gate.io, Bitget ni MEXC)
  const defaultFees = {
    binance: 0.10,
    okx: 0.10,
    bybit: 0.10,
    kucoin: 0.10,
    bingx: 0.10,
    poloniex: 0.20,
    bitfinex: 0.20,
    bitunix: 0.10
  };

  async function fetchJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; CrossExchangeScanner/3.1)",
          "Accept": "application/json"
        }
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function loadBinance() {
    const tickers = await fetchJson("https://data-api.binance.vision/api/v3/ticker/24hr");
    const m = new Map();
    for (const t of tickers || []) {
      if (t.symbol && t.symbol.endsWith("USDT") && t.symbol.length > 4) {
        const coin = t.symbol.slice(0, -4);
        const bid = parseFloat(t.bidPrice);
        const ask = parseFloat(t.askPrice);
        const vol = parseFloat(t.quoteVolume) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadOKX() {
    const d = await fetchJson("https://www.okx.com/api/v5/market/tickers?instType=SPOT");
    const m = new Map();
    for (const t of d.data || []) {
      if (t.instId && t.instId.endsWith("-USDT")) {
        const coin = t.instId.slice(0, -5);
        const bid = parseFloat(t.bidPx);
        const ask = parseFloat(t.askPx);
        const vol = parseFloat(t.volCcy24h) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadBybit() {
    const d = await fetchJson("https://api.bybit.com/v5/market/tickers?category=spot");
    const m = new Map();
    for (const t of d.result?.list || []) {
      if (t.symbol && t.symbol.endsWith("USDT") && t.symbol.length > 4) {
        const coin = t.symbol.slice(0, -4);
        const bid = parseFloat(t.bid1Price);
        const ask = parseFloat(t.ask1Price);
        const vol = parseFloat(t.turnover24h) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadKuCoin() {
    const d = await fetchJson("https://api.kucoin.com/api/v1/market/allTickers");
    const m = new Map();
    for (const t of d.data?.ticker || []) {
      if (t.symbol && t.symbol.endsWith("-USDT")) {
        const coin = t.symbol.slice(0, -5);
        const bid = parseFloat(t.buy);
        const ask = parseFloat(t.sell);
        const vol = parseFloat(t.volValue) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadBingX() {
    const d = await fetchJson("https://open-api.bingx.com/openApi/spot/v1/ticker/24hr");
    const m = new Map();
    for (const t of d.data || []) {
      if (t.symbol && t.symbol.endsWith("-USDT")) {
        const coin = t.symbol.slice(0, -5);
        const bid = parseFloat(t.bidPrice);
        const ask = parseFloat(t.askPrice);
        const vol = parseFloat(t.quoteVolume) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadPoloniex() {
    const tickers = await fetchJson("https://api.poloniex.com/markets/ticker24h");
    const m = new Map();
    for (const t of tickers || []) {
      if (t.symbol && t.symbol.endsWith("_USDT")) {
        const coin = t.symbol.slice(0, -5);
        const bid = parseFloat(t.bid);
        const ask = parseFloat(t.ask);
        const vol = parseFloat(t.amount) || 0;
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  async function loadBitfinex() {
    const tickers = await fetchJson("https://api-pub.bitfinex.com/v2/tickers?symbols=ALL");
    const m = new Map();
    for (const t of tickers || []) {
      if (!Array.isArray(t) || typeof t[0] !== "string") continue;
      const sym = t[0];
      if (!sym.startsWith("t")) continue;
      let coin = "";
      if (sym.endsWith(":UST")) coin = sym.slice(1, -4);
      else if (sym.endsWith("UST") && sym.length > 4 && !sym.includes(":")) coin = sym.slice(1, -3);
      else continue;
      const bid = parseFloat(t[1]);
      const ask = parseFloat(t[3]);
      const baseVol = parseFloat(t[8]) || 0;
      const last = parseFloat(t[7]) || bid;
      const vol = baseVol * last;
      if (coin && bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
    }
    return m;
  }

  async function loadBitunix() {
    const d = await fetchJson("https://openapi.bitunix.com/api/spot/v1/market/tickers");
    const m = new Map();
    const list = Array.isArray(d.data) ? d.data : [];
    for (const t of list) {
      const sym = t.symbol || "";
      if (sym.endsWith("USDT") && sym.length > 4) {
        const coin = sym.slice(0, -4);
        const bid = parseFloat(t.bidPrice || t.bid || t.lastPrice || t.last);
        const ask = parseFloat(t.askPrice || t.ask || t.lastPrice || t.last);
        const vol = parseFloat(t.quoteVolume || t.quoteVol || t.volume || 0);
        if (bid > 0 && ask > 0) m.set(coin, { bid, ask, vol });
      }
    }
    return m;
  }

  const loaders = [
    { key: "binance", name: "Binance", fn: loadBinance },
    { key: "okx", name: "OKX", fn: loadOKX },
    { key: "bybit", name: "Bybit", fn: loadBybit },
    { key: "kucoin", name: "KuCoin", fn: loadKuCoin },
    { key: "bingx", name: "BingX", fn: loadBingX },
    { key: "poloniex", name: "Poloniex", fn: loadPoloniex },
    { key: "bitfinex", name: "Bitfinex", fn: loadBitfinex },
    { key: "bitunix", name: "Bitunix", fn: loadBitunix }
  ];

  const exchangeMaps = [];
  const errors = [];
  const scannedExchanges = [];

  await Promise.allSettled(loaders.map(async (ex) => {
    try {
      const map = await ex.fn();
      exchangeMaps.push({ key: ex.key, name: ex.name, feePct: defaultFees[ex.key], map });
      scannedExchanges.push(ex.name);
    } catch (err) {
      errors.push(`${ex.name}: ${err.message}`);
    }
  }));

  const coinPrices = new Map();
  for (const ex of exchangeMaps) {
    for (const [coin, prices] of ex.map.entries()) {
      if (EXCLUIR.has(coin.toUpperCase()) || coin.endsWith("UP") || coin.endsWith("DOWN") || coin.endsWith("3L") || coin.endsWith("3S") || coin.endsWith("5L") || coin.endsWith("5S")) {
        continue;
      }
      if (!coinPrices.has(coin)) coinPrices.set(coin, []);
      coinPrices.get(coin).push({
        exchange: ex.name,
        feePct: ex.feePct,
        bid: prices.bid,
        ask: prices.ask,
        vol: prices.vol || 0
      });
    }
  }

  const opportunities = [];

  for (const [coin, list] of coinPrices.entries()) {
    if (list.length < 2) continue;

    for (let i = 0; i < list.length; i++) {
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const buy = list[i];
        const sell = list[j];

        if (sell.bid <= buy.ask) continue;

        const grossSpreadPct = ((sell.bid - buy.ask) / buy.ask) * 100;
        if (!isFinite(grossSpreadPct) || grossSpreadPct <= 0 || grossSpreadPct > MAX_GROSS_SPREAD) continue;

        const boughtCoins = (capital / buy.ask) * (1 - buy.feePct / 100);
        const grossUsdt = boughtCoins * sell.bid;
        const finalCap = grossUsdt * (1 - sell.feePct / 100) - netFee;
        const profit = finalCap - capital;
        const roi = (profit / capital) * 100;

        if (!isFinite(roi)) continue;

        const minVol = Math.min(buy.vol || 0, sell.vol || 0);
        let liquidity = "BAJA";
        if (minVol >= 100000) liquidity = "ALTA";
        else if (minVol >= 20000) liquidity = "MEDIA";

        opportunities.push({
          coin,
          buyEx: buy.exchange,
          buyFee: buy.feePct,
          buyPrice: buy.ask,
          buyVol: Math.round(buy.vol || 0),
          sellEx: sell.exchange,
          sellFee: sell.feePct,
          sellPrice: sell.bid,
          sellVol: Math.round(sell.vol || 0),
          minVol: Math.round(minVol),
          liquidity,
          grossSpreadPct: Number(grossSpreadPct.toFixed(3)),
          finalCap: Number(finalCap.toFixed(2)),
          profit: Number(profit.toFixed(2)),
          roi: Number(roi.toFixed(3))
        });
      }
    }
  }

  opportunities.sort((a, b) => b.roi - a.roi);
  const filtered = opportunities.filter(o => o.roi >= minRoi);
  const top = filtered.slice(0, 40);
  const bestRoi = opportunities.length > 0 ? opportunities[0].roi : null;

  return res.status(200).json({
    capital,
    netFee,
    minRoi,
    scannedExchanges,
    totalCoins: coinPrices.size,
    totalOpportunities: opportunities.length,
    matchedCount: filtered.length,
    bestRoi,
    errors,
    updatedAt: new Date().toISOString(),
    top
  });
}
