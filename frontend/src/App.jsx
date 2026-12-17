import { useEffect, useState } from 'react';

const SERVICES = [
  ['eureka', 'Eureka'],
  ['gateway', 'Gateway'],
  ['products', 'Catalog'],
  ['inventory', 'Inventory'],
  ['recommendation', 'Recommendation']
];

const COLORS = { UP: '#16a34a', CLOSED: '#16a34a', HALF_OPEN: '#d97706', OPEN: '#dc2626', DOWN: '#dc2626' };

async function getJson(url, options) {
  try {
    const res = await fetch(url, options);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Runs load() repeatedly, waiting for each run to finish before scheduling the next.
function usePolling(load, intervalMs) {
  useEffect(() => {
    let timer;
    let stopped = false;
    async function tick() {
      await load();
      if (!stopped) timer = setTimeout(tick, intervalMs);
    }
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
}

function StatusCard({ label, value }) {
  return (
    <div className="status-card">
      <span className="status-label">{label}</span>
      <strong style={{ color: COLORS[value] || '#6b7280' }}>{value || 'Checking...'}</strong>
    </div>
  );
}

export default function App() {
  const [store, setStore] = useState(null);
  const [status, setStatus] = useState({});
  const [catalog, setCatalog] = useState(null);
  const [inventory, setInventory] = useState(null);
  const [recs, setRecs] = useState(null);
  const [delayMs, setDelayMs] = useState(null);

  usePolling(async () => {
    const data = await getJson('/api/store');
    if (data) setStore(data);
  }, 30000);

  // Each status is updated on its own, so one slow service does not hold up the rest.
  usePolling(async () => {
    const set = (key, value) => setStatus((old) => ({ ...old, [key]: value }));
    await Promise.all([
      ...SERVICES.map(async ([key]) => {
        const body = await getJson(`/api/services/${key}`);
        set(key, body?.status || 'DOWN');
      }),
      getJson('/api/circuit-breaker').then((body) => set('breaker', body?.status || 'UNKNOWN')),
      getJson('/api/chaos/latency').then((body) => setDelayMs(body ? body.delayMs : null))
    ]);
  }, 2000);

  usePolling(async () => {
    const [products, stock] = await Promise.all([
      getJson('/api/live/products'),
      getJson('/api/live/inventory')
    ]);
    setCatalog(products?.payload?.products || null);
    setInventory(stock?.payload?.stock || null);
  }, 5000);

  // This steady traffic is what trips the breaker when latency is on.
  usePolling(async () => {
    const body = await getJson('/api/live/recommendations');
    setRecs(body?.payload || null);
  }, 2000);

  async function toggleLatency() {
    const body = await getJson(`/api/chaos/latency?delayMs=${delayMs ? 0 : 6000}`, { method: 'POST' });
    if (body) setDelayMs(body.delayMs);
  }

  const local = new Map((store?.products || []).map((p) => [p.id, p]));
  const stock = new Map((inventory || []).map((s) => [s.productId, s.quantityAvailable]));
  const products = (catalog || store?.products || []).map((p) => ({
    ...p,
    image: local.get(p.id)?.image || '📦',
    stock: stock.get(p.id) ?? local.get(p.id)?.stock ?? 0
  }));
  const names = new Map(products.map((p) => [p.id, p.name]));

  return (
    <>
      <header className="header">
        <div className="nav container">
          <div className="brand">
            <span className="brand-mark">C</span>
            <span>CircuitCart</span>
          </div>
          <nav className="nav-links">
            <a href="#products">Products</a>
            <a href="#recommendations">Recommended</a>
            <a href="#status">System Status</a>
          </nav>
          <button className="cart-btn">Cart (0)</button>
        </div>
      </header>

      <main className="container">
        <section className="hero">
          <div>
            <p className="eyebrow">Smart store demo</p>
            <h1>{store?.storeName || 'CircuitCart'}</h1>
            <p className="tagline">{store?.tagline}</p>
          </div>
          <div className="promo-box">{store?.banner}</div>
        </section>

        <section className="status-strip" id="status">
          {SERVICES.map(([key, label]) => (
            <StatusCard key={key} label={label} value={status[key]} />
          ))}
          <StatusCard label="Circuit Breaker" value={status.breaker} />
        </section>

        <section className="chaos-panel">
          <div>
            <h3>Chaos Simulation</h3>
            <p>Adds a 6s delay to the Recommendation service. The breaker should open in about 30 seconds.</p>
          </div>
          <button className="primary-btn" onClick={toggleLatency} disabled={delayMs === null}>
            {delayMs ? 'Stop Latency' : 'Trigger Latency'}
          </button>
          <p>
            {delayMs === null ? 'Recommendation service unreachable' : delayMs ? `Latency on: ${delayMs}ms` : 'Latency off'}
          </p>
        </section>

        <section className="section-header" id="products">
          <h2>Featured Products</h2>
          <span>Loaded through the Gateway</span>
        </section>
        <section className="product-grid">
          {products.map((p) => (
            <article className="product-card" key={p.id}>
              <div className="product-image">{p.image}</div>
              <div className="product-body">
                <div className="product-top">
                  <div className="product-name">{p.name}</div>
                  {p.topSeller && <span className="product-badge">Top seller</span>}
                </div>
                <div className="product-meta">
                  <span>{p.category}</span>
                  <span>SKU {p.id}</span>
                </div>
                <div className="product-price">₹{p.price}</div>
                <div className="product-footer">
                  <span className={p.stock > 0 ? 'stock' : 'stock out'}>
                    {p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}
                  </span>
                  <button>Add to cart</button>
                </div>
              </div>
            </article>
          ))}
        </section>

        <section className="section-header" id="recommendations">
          <h2>Recommended for you</h2>
          <span>Based on user U100</span>
        </section>
        <section className="recommendation-box">
          {recs?.source === 'fallback-gateway' && (
            <div className="rec-item"><em>{recs.message}</em></div>
          )}
          {recs?.recommendations?.map((r) => (
            <div className="rec-item" key={r.productId}>
              <strong>{names.get(r.productId) || r.productId}: {r.reason}</strong>
              {r.score && <span className="rec-score">{Math.round(r.score * 100)}%</span>}
            </div>
          )) || <div className="rec-item"><strong>Recommendations unavailable</strong></div>}
        </section>
      </main>
    </>
  );
}
