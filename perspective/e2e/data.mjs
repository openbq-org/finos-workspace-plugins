const SECURITIES = [
  ["AAPL", "Apple Inc.", "Technology", "NASDAQ", 227.5],
  ["MSFT", "Microsoft Corp.", "Technology", "NASDAQ", 421.2],
  ["NVDA", "NVIDIA Corp.", "Technology", "NASDAQ", 138.9],
  ["JPM", "JPMorgan Chase & Co.", "Financials", "NYSE", 238.4],
  ["GS", "Goldman Sachs Group", "Financials", "NYSE", 585.1],
  ["XOM", "Exxon Mobil Corp.", "Energy", "NYSE", 114.7],
  ["CVX", "Chevron Corp.", "Energy", "NYSE", 158.3],
  ["JNJ", "Johnson & Johnson", "Health Care", "NYSE", 156.2],
  ["PFE", "Pfizer Inc.", "Health Care", "NYSE", 26.9],
  ["WMT", "Walmart Inc.", "Consumer Staples", "NYSE", 92.6],
];
const DESKS = ["Equities Cash", "Equities Program", "Delta One", "Market Making"];

let seed = 20261125;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

export const securities = SECURITIES.map(([symbol, name, sector, exchange]) => ({ symbol, name, sector, exchange }));

export const trades = Array.from({ length: 400 }, (_, i) => {
  const [symbol, , , , reference] = SECURITIES[Math.floor(random() * SECURITIES.length)];
  const quantity = (1 + Math.floor(random() * 50)) * 100;
  const price = Math.round(reference * (0.985 + random() * 0.03) * 100) / 100;
  const minute = Math.floor(random() * 390);
  const time = new Date(Date.UTC(2026, 10, 24, 14, 30) + minute * 60000 + Math.floor(random() * 60) * 1000);
  return {
    trade_id: 100000 + i,
    symbol,
    desk: DESKS[Math.floor(random() * DESKS.length)],
    side: random() < 0.52 ? "BUY" : "SELL",
    quantity,
    price,
    notional: Math.round(quantity * price * 100) / 100,
    trade_date: time.toISOString().slice(0, 10),
    traded_at: time.toISOString(),
  };
});

export const quote = (symbol, tick, known) => {
  const reference = known ?? SECURITIES.find((row) => row[0] === symbol)[4];
  const price = Math.round(reference * (1 + Math.sin(tick / 7 + symbol.length) * 0.004) * 100) / 100;
  return { symbol, bid: Math.round((price - 0.02) * 100) / 100, ask: Math.round((price + 0.02) * 100) / 100, last: price, volume: 1000 * (tick + 1) };
};

export const quotes = (tick) => SECURITIES.map(([symbol]) => quote(symbol, tick));
