package com.circuitbreaker.recommendationservice.controller;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Demo-only switch that slows down the normal recommendation endpoint.
 * It is not routed through the Gateway.
 */
@RestController
@RequestMapping("/chaos/latency")
public class LatencyController {

    private final AtomicLong delayMs = new AtomicLong();

    @GetMapping
    public Map<String, Long> get() {
        return Map.of("delayMs", delayMs.get());
    }

    @PostMapping
    public Map<String, Long> set(@RequestParam("delayMs") long value) {
        delayMs.set(Math.max(0, Math.min(value, 10_000)));
        return get();
    }

    void apply() {
        try {
            Thread.sleep(delayMs.get());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
