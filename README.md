# CircuitBreaker — Cloud-Native E-Commerce API Gateway
**Project 3 · Microservices Architecture & Cloud-Native Resilience**

## Features
- ✅ Service Registry (Netflix Eureka)
- ✅ 3 microservices: Product, Inventory, Recommendation
- ✅ API Gateway (Spring Cloud Gateway) routing to all three via service discovery
- ✅ Circuit breaker, 3s timeout, rate limiter and bulkhead on the recommendation route
- ✅ Fallback response when the Recommendation Engine is unavailable
- ✅ Web dashboard (`frontend/`, React)

## Architecture

```
                     ┌───────────────────────┐
                     │   Eureka Server        │
                     │   localhost:8761       │
                     └───────────▲────────────┘
                                 │ register/heartbeat
        ┌────────────┬──────────┼──────────┬────────────┐
        │             │          │          │            │
┌───────▼──────┐┌─────▼────┐┌────▼─────┐┌───▼─────────┐  │
│ API Gateway  ││ Product  ││Inventory ││Recommendation│  │
│ :8080        ││ :8081    ││ :8082    ││   :8083      │  │
└───────────────┘└──────────┘└──────────┘└──────────────┘
   ▲
   │ client traffic (frontend / Postman)
```

The Gateway never hardcodes a host:port for any backend — it resolves
`lb://PRODUCT-SERVICE`, `lb://INVENTORY-SERVICE`, `lb://RECOMMENDATION-SERVICE`
against the live Eureka registry on every request.

## Module layout

| Module | Port | Role |
|---|---|---|
| `eureka-server` | 8761 | Service registry / discovery |
| `product-service` | 8081 | Product catalog, top sellers |
| `inventory-service` | 8082 | Stock levels per product |
| `recommendation-service` | 8083 | Recommendations, plus a `/slow` endpoint that simulates the Black-Friday overload |
| `api-gateway` | 8080 | Single entry point, routes to the three services above |

## Build & run order

Build everything from the repo root once:

```bash
mvn clean install
```

Then start each module in its own terminal, **in this order** (Eureka must be up first so the others have something to register with):

```bash
# 1. Registry — wait for it to fully start before continuing
cd eureka-server  && mvn spring-boot:run

# 2-4. Backend services (any order, can run in parallel)
cd product-service        && mvn spring-boot:run
cd inventory-service      && mvn spring-boot:run
cd recommendation-service && mvn spring-boot:run

# 5. Gateway last, once the above show as UP in Eureka
cd api-gateway && mvn spring-boot:run
```

## Verifying it works

1. **Eureka dashboard**: open `http://localhost:8761` — you should see
   `PRODUCT-SERVICE`, `INVENTORY-SERVICE`, `RECOMMENDATION-SERVICE`, and
   `API-GATEWAY` all listed as `UP`.

2. **Direct service calls** (bypassing the gateway, for sanity-checking):
   - `GET http://localhost:8081/api/products/top-sellers`
   - `GET http://localhost:8082/api/inventory`
   - `GET http://localhost:8083/api/recommendations/U100`

3. **Through the Gateway** (this is the demo path):
   - `GET http://localhost:8080/gateway/products/top-sellers`
   - `GET http://localhost:8080/gateway/inventory`
   - `GET http://localhost:8080/gateway/recommendations/U100`

   Each response includes a `servedBy` field naming the exact instance that
   handled it — useful for proving the request actually hopped through the
   Gateway to a dynamically discovered backend, not a hardcoded URL.

## Dashboard

```bash
cd frontend
npm install                     # first time only
npm run build                   # after any change to src/
node server.js                  # http://localhost:3000
```

**Latency demo:** click **Trigger Latency** on the dashboard. It adds a 6s delay inside
`recommendation-service`; the dashboard's own requests then time out and open the breaker
(about 30s). Click **Stop Latency** and it closes again.

## Distributed tracing (Zipkin)

Start Zipkin before the services, either with Docker or with the
[Zipkin jar](https://zipkin.io/pages/quickstart.html):

```bash
docker run -d -p 9411:9411 openzipkin/zipkin
```

Then call `http://localhost:8080/gateway/recommendations/U100`, open `http://localhost:9411`
and click **Run Query**. One trace should span `api-gateway`, `recommendation-service`
and `inventory-service`.

## Resilience settings (recommendation route)

| Pattern | Setting | When it triggers |
|---|---|---|
| Timeout | 3s | Fallback response |
| Circuit breaker | 50% failures over the last 10 calls, minimum 5 | Opens for 10s, then half-open with 3 trial calls |
| Rate limiter | 10 requests per second | HTTP 429 |
| Bulkhead | 5 concurrent calls | HTTP 503 |

## Black-Friday simulation runbook

```bash
GW=http://localhost:8080
SLOW="$GW/gateway/recommendations/U100/slow?delayMs=6000"

# 1. Healthy call: served by recommendation-service
curl "$GW/gateway/recommendations/U100"

# 2. Five slow calls: each returns the fallback after about 3s
for i in 1 2 3 4 5; do curl -s "$SLOW"; echo; done

# 3. Breaker state should be OPEN (check within 10s)
curl "$GW/actuator/circuitbreakers"

# 4. Bulkhead (wait until the breaker has recovered first): expect some 503s
for i in $(seq 8); do curl -s -o /dev/null -w "%{http_code}\n" "$SLOW" & done; wait

# 5. Rate limiter: expect some 429s
for i in $(seq 30); do curl -s -o /dev/null -w "%{http_code}\n" "$GW/gateway/recommendations/U100" & done; wait
```

After step 2 the breaker goes half-open after 10s. Three successful healthy calls close it.
