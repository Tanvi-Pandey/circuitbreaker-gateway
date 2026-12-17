package com.circuitbreaker.recommendationservice.controller;

import com.circuitbreaker.recommendationservice.model.Recommendation;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.client.ServiceInstance;
import org.springframework.cloud.client.loadbalancer.LoadBalancerClient;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/recommendations")
public class RecommendationController {

    private static final List<Recommendation> RECS = List.of(
            new Recommendation("P002", "Frequently bought with your last order", 0.91),
            new Recommendation("P005", "Trending in Fitness", 0.87),
            new Recommendation("P001", "Because you viewed similar Electronics", 0.79)
    );

    @Value("${server.port}")
    private String port;

    private final LatencyController latency;

    private final LoadBalancerClient loadBalancer;
    private final RestClient restClient;

    // The injected builder is what carries the trace ID on to inventory-service.
    public RecommendationController(LatencyController latency,
                                    LoadBalancerClient loadBalancer,
                                    RestClient.Builder builder) {
        this.latency = latency;
        this.loadBalancer = loadBalancer;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(1));
        factory.setReadTimeout(Duration.ofSeconds(1));
        this.restClient = builder.requestFactory(factory).build();
    }

    /** Normal, fast path — what the Gateway calls in the happy path. */
    @GetMapping("/{userId}")
    public Map<String, Object> getRecommendations(@PathVariable String userId) {
        latency.apply();
        return Map.of(
                "servedBy", "recommendation-service:" + port,
                "userId", userId,
                "recommendations", RECS,
                "stock", fetchStock()
        );
    }

    /** Stock levels from inventory-service; empty if it cannot be reached. */
    private Object fetchStock() {
        ServiceInstance inventory = loadBalancer.choose("inventory-service");
        if (inventory == null) {
            return List.of();
        }
        try {
            Map<?, ?> body = restClient.get()
                    .uri(inventory.getUri() + "/api/inventory")
                    .retrieve()
                    .body(Map.class);
            Object stock = body == null ? null : body.get("stock");
            return stock == null ? List.of() : stock;
        } catch (RestClientException e) {
            return List.of();
        }
    }

    /**
     * Simulates the Black-Friday overload scenario from the problem statement:
     * the Recommendation Engine gets overwhelmed and starts timing out.
     * delayMs defaults to 6000ms, comfortably past the Gateway's timeout config
     * (see api-gateway application.yml) so it trips the circuit breaker on purpose.
     * Use this in Week 2 to demonstrate the fallback path.
     */
    @GetMapping("/{userId}/slow")
    public Map<String, Object> getSlowRecommendations(
            @PathVariable String userId,
            @RequestParam(defaultValue = "6000") long delayMs) throws InterruptedException {
        Thread.sleep(delayMs);
        return Map.of(
                "servedBy", "recommendation-service:" + port,
                "userId", userId,
                "note", "This response was artificially delayed " + delayMs + "ms",
                "recommendations", RECS
        );
    }
}
