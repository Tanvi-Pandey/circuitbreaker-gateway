package com.circuitbreaker.apigateway.filter;

import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadFullException;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.ratelimiter.RateLimiter;
import io.github.resilience4j.ratelimiter.RateLimiterRegistry;
import io.github.resilience4j.ratelimiter.RequestNotPermitted;
import io.github.resilience4j.reactor.bulkhead.operator.BulkheadOperator;
import io.github.resilience4j.reactor.ratelimiter.operator.RateLimiterOperator;
import org.springframework.cloud.gateway.filter.GatewayFilter;
import org.springframework.cloud.gateway.filter.factory.AbstractGatewayFilterFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Route filter "ResilienceGuard": applies a Resilience4j RateLimiter and Bulkhead.
 * Over the rate limit returns 429; bulkhead full returns 503. Limits are read from
 * resilience4j.ratelimiter / resilience4j.bulkhead in application.yml.
 */
@Component
public class ResilienceGuardGatewayFilterFactory
        extends AbstractGatewayFilterFactory<AbstractGatewayFilterFactory.NameConfig> {

    private final RateLimiterRegistry rateLimiters;
    private final BulkheadRegistry bulkheads;

    public ResilienceGuardGatewayFilterFactory(RateLimiterRegistry rateLimiters,
                                               BulkheadRegistry bulkheads) {
        super(NameConfig.class);
        this.rateLimiters = rateLimiters;
        this.bulkheads = bulkheads;
    }

    @Override
    public GatewayFilter apply(NameConfig config) {
        RateLimiter rateLimiter = rateLimiters.rateLimiter(config.getName());
        Bulkhead bulkhead = bulkheads.bulkhead(config.getName());

        return (exchange, chain) -> chain.filter(exchange)
                .transformDeferred(BulkheadOperator.of(bulkhead))
                .transformDeferred(RateLimiterOperator.of(rateLimiter))
                .onErrorMap(RequestNotPermitted.class,
                        e -> new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Rate limit exceeded"))
                .onErrorMap(BulkheadFullException.class,
                        e -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Too many concurrent requests"));
    }
}
