package cache

import (
	"sync"
	"time"
)

type entry[V any] struct {
	value     V
	expiresAt time.Time
}

// TTLCache is a lightweight, thread-safe in-memory key-value cache with per-entry TTL.
type TTLCache[V any] struct {
	mu         sync.RWMutex
	items      map[string]entry[V]
	maxEntries int
	now        func() time.Time
}

// New creates a new TTLCache. An optional clock function may be passed for testing.
func New[V any](nowFn ...func() time.Time) *TTLCache[V] {
	now := time.Now
	if len(nowFn) > 0 && nowFn[0] != nil {
		now = nowFn[0]
	}
	return &TTLCache[V]{
		items: make(map[string]entry[V]),
		now:   now,
	}
}

// WithMaxEntries sets an upper bound on cached entries (0 = unlimited) and returns the cache.
func (c *TTLCache[V]) WithMaxEntries(max int) *TTLCache[V] {
	c.mu.Lock()
	c.maxEntries = max
	c.mu.Unlock()
	return c
}

// Get returns the cached value for key if present and not expired.
func (c *TTLCache[V]) Get(key string) (V, bool) {
	c.mu.RLock()
	e, ok := c.items[key]
	c.mu.RUnlock()
	if !ok {
		var zero V
		return zero, false
	}
	if !c.now().Before(e.expiresAt) {
		c.mu.Lock()
		// Re-check under write lock in case another goroutine refreshed it.
		if cur, exists := c.items[key]; exists && !c.now().Before(cur.expiresAt) {
			delete(c.items, key)
		}
		c.mu.Unlock()
		var zero V
		return zero, false
	}
	return e.value, true
}

// Set stores value under key for the given ttl. Non-positive ttl is a no-op.
func (c *TTLCache[V]) Set(key string, value V, ttl time.Duration) {
	if ttl <= 0 {
		return
	}
	now := c.now()
	c.mu.Lock()
	if c.maxEntries > 0 {
		if _, exists := c.items[key]; !exists && len(c.items) >= c.maxEntries {
			for k, e := range c.items {
				if !now.Before(e.expiresAt) {
					delete(c.items, k)
				}
			}
			// If still at capacity, evict the entry expiring soonest.
			if len(c.items) >= c.maxEntries {
				var oldestKey string
				var oldestExp time.Time
				first := true
				for k, e := range c.items {
					if first || e.expiresAt.Before(oldestExp) {
						oldestKey = k
						oldestExp = e.expiresAt
						first = false
					}
				}
				if oldestKey != "" {
					delete(c.items, oldestKey)
				}
			}
		}
	}
	c.items[key] = entry[V]{
		value:     value,
		expiresAt: now.Add(ttl),
	}
	c.mu.Unlock()
}

// Prune removes all expired entries and returns the number removed.
func (c *TTLCache[V]) Prune() int {
	now := c.now()
	removed := 0
	c.mu.Lock()
	for k, e := range c.items {
		if !now.Before(e.expiresAt) {
			delete(c.items, k)
			removed++
		}
	}
	c.mu.Unlock()
	return removed
}
