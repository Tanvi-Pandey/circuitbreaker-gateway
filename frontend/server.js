const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3000;
const ROOT = path.join(__dirname, 'dist'); // created by `npm run build`
const STORE_FILE = path.join(__dirname, 'data', 'store.json');

const BACKEND_TARGETS = {
  eureka: 'http://localhost:8761',
  gateway: 'http://localhost:8080/actuator/health',
  products: 'http://localhost:8081/api/products/top-sellers',
  inventory: 'http://localhost:8082/api/inventory',
  recommendation: 'http://localhost:8083/actuator/health'
};

// Storefront data, always fetched through the Gateway.
const LIVE_TARGETS = {
  products: 'http://localhost:8080/gateway/products',
  inventory: 'http://localhost:8080/gateway/inventory',
  recommendations: 'http://localhost:8080/gateway/recommendations/U100'
};

const CIRCUIT_BREAKER_URL = 'http://localhost:8080/actuator/circuitbreakers';
const LATENCY_URL = 'http://localhost:8083/chaos/latency';

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload, null, 2));
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: 'File not found' });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentTypes = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml'
    };

    res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'text/plain; charset=utf-8' });
    res.end(data);
  });
}

function proxyToBackend(url, res) {
  const target = new URL(url);

  const request = http.get(target, (backendRes) => {
    let body = '';

    backendRes.on('data', (chunk) => {
      body += chunk;
    });

    backendRes.on('end', () => {
      const code = backendRes.statusCode || 502;
      let payload = body;
      try {
        payload = JSON.parse(body);
      } catch (error) {
        // Eureka's home page is HTML, so keep it as text.
      }
      sendJson(res, code, { status: code < 400 ? 'UP' : 'DOWN', payload });
    });
  });

  request.on('error', () => {
    sendJson(res, 503, { status: 'DOWN', message: 'Backend service unavailable' });
  });
}

function proxyCircuitBreakerState(res) {
  const target = new URL(CIRCUIT_BREAKER_URL);

  const request = http.get(target, (backendRes) => {
    let body = '';

    backendRes.on('data', (chunk) => {
      body += chunk;
    });

    backendRes.on('end', () => {
      try {
        const json = JSON.parse(body);
        // Resilience4j 2.x returns an object keyed by breaker name.
        const breaker = (json.circuitBreakers || {}).recommendationCB;
        sendJson(res, 200, {
          status: breaker ? breaker.state : 'UNKNOWN',
          payload: breaker || null
        });
      } catch (error) {
        sendJson(res, 502, { status: 'UNKNOWN', message: 'Could not parse circuit breaker response' });
      }
    });
  });

  request.on('error', () => {
    sendJson(res, 503, { status: 'UNKNOWN', message: 'Gateway actuator unreachable' });
  });
}

// Reads (GET) or changes (POST) the artificial delay in recommendation-service.
function proxyLatency(req, url, res) {
  const delayMs = Number(url.searchParams.get('delayMs')) || 0;
  const target = req.method === 'POST' ? `${LATENCY_URL}?delayMs=${delayMs}` : LATENCY_URL;
  const request = http.request(target, { method: req.method }, (backendRes) => {
    res.writeHead(backendRes.statusCode, { 'Content-Type': 'application/json' });
    backendRes.pipe(res);
  });
  request.on('error', () => sendJson(res, 503, { message: 'Recommendation service unreachable' }));
  request.end();
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost:' + PORT);

  if (url.pathname === '/api/store') {
    fs.readFile(STORE_FILE, 'utf8', (err, data) => {
      if (err) {
        sendJson(res, 500, { error: 'store.json not found' });
        return;
      }
      sendJson(res, 200, JSON.parse(data));
    });
    return;
  }

  if (url.pathname === '/api/circuit-breaker') {
    proxyCircuitBreakerState(res);
    return;
  }

  if (url.pathname === '/api/chaos/latency') {
    proxyLatency(req, url, res);
    return;
  }

  if (url.pathname.startsWith('/api/live/')) {
    const target = LIVE_TARGETS[url.pathname.slice('/api/live/'.length)];
    if (!target) {
      sendJson(res, 404, { status: 'DOWN', message: 'Unknown resource' });
      return;
    }
    proxyToBackend(target, res);
    return;
  }

  if (url.pathname.startsWith('/api/services/')) {
    const key = url.pathname.split('/').filter(Boolean).pop();
    const target = BACKEND_TARGETS[key];
    if (!target) {
      sendJson(res, 404, { status: 'DOWN', message: 'Unknown service key' });
      return;
    }
    proxyToBackend(target, res);
    return;
  }

  const filePath = url.pathname === '/' ? path.join(ROOT, 'index.html') : path.join(ROOT, url.pathname.replace(/^\//, ''));

  if (filePath.startsWith(ROOT) && fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
    serveFile(res, filePath);
    return;
  }

  sendJson(res, 404, { error: 'Route not found' });
});

server.listen(PORT, () => {
  console.log(`Frontend dashboard running at http://localhost:${PORT}`);
  if (!fs.existsSync(ROOT)) console.log('No build found. Run: npm run build');
});