package cache

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestTTLCache(t *testing.T) {
	now := time.Date(2026, 12, 12, 7, 0, 0, 0, time.UTC)
	c := New[string](func() time.Time { return now }).WithMaxEntries(2)

	if _, ok := c.Get("missing"); ok {
		t.Fatal("expected cache miss for missing key")
	}

	c.Set("k1", "v1", 30*time.Second)
	if v, ok := c.Get("k1"); !ok || v != "v1" {
		t.Fatalf("got (%q, %v), want (\"v1\", true)", v, ok)
	}

	now = now.Add(30 * time.Second)
	if _, ok := c.Get("k1"); ok {
		t.Fatal("expected cache miss after TTL expiry")
	}

	c.Set("k2", "v2", 10*time.Second)
	c.Set("k3", "v3", 60*time.Second)
	// Adding a 3rd key with maxEntries=2 should evict the soonest-expiring key (k2).
	c.Set("k4", "v4", 90*time.Second)
	if _, ok := c.Get("k2"); ok {
		t.Fatal("expected k2 to be evicted when maxEntries exceeded")
	}
	if v, ok := c.Get("k3"); !ok || v != "v3" {
		t.Fatalf("expected k3 to remain, got (%q, %v)", v, ok)
	}
	if v, ok := c.Get("k4"); !ok || v != "v4" {
		t.Fatalf("expected k4 to remain, got (%q, %v)", v, ok)
	}

	now = now.Add(70 * time.Second)
	if removed := c.Prune(); removed != 1 {
		t.Fatalf("Prune() = %d, want 1", removed)
	}
	if v, ok := c.Get("k4"); !ok || v != "v4" {
		t.Fatalf("expected k4 to remain after Prune, got (%q, %v)", v, ok)
	}
}

func TestSingleflightGroup(t *testing.T) {
	var g Group[int]
	var calls atomic.Int32
	gate := make(chan struct{})

	var wg sync.WaitGroup
	results := make([]int, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			v, err := g.Do("same-key", func() (int, error) {
				calls.Add(1)
				<-gate
				return 42, nil
			})
			if err != nil {
				t.Errorf("unexpected error: %v", err)
			}
			results[idx] = v
		}(i)
	}

	time.Sleep(10 * time.Millisecond)
	close(gate)
	wg.Wait()

	if calls.Load() != 1 {
		t.Fatalf("expected 1 underlying call, got %d", calls.Load())
	}
	for i, r := range results {
		if r != 42 {
			t.Errorf("results[%d] = %d, want 42", i, r)
		}
	}
}

func TestSingleflightGroup_PanicDoesNotDeadlock(t *testing.T) {
	var g Group[int]
	panicked := false
	func() {
		defer func() {
			if r := recover(); r != nil {
				panicked = true
			}
		}()
		_, _ = g.Do("panic-key", func() (int, error) {
			panic("boom")
		})
	}()
	if !panicked {
		t.Fatal("expected panic to propagate to caller")
	}

	done := make(chan int, 1)
	go func() {
		v, err := g.Do("panic-key", func() (int, error) {
			return 99, nil
		})
		if err != nil {
			t.Errorf("unexpected error after panic recovery: %v", err)
		}
		done <- v
	}()

	select {
	case v := <-done:
		if v != 99 {
			t.Fatalf("got %d, want 99", v)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("subsequent Do deadlocked after panic")
	}
}

func TestSingleflightGroup_WaiterPanicPropagates(t *testing.T) {
	var g Group[int]
	started := make(chan struct{})
	release := make(chan struct{})
	var waiterPanicked atomic.Bool
	var wg sync.WaitGroup

	wg.Add(1)
	go func() {
		defer wg.Done()
		defer func() {
			if r := recover(); r != nil {
				waiterPanicked.Store(true)
			}
		}()
		_, _ = g.Do("shared-panic", func() (int, error) {
			close(started)
			<-release
			panic("kaboom")
		})
	}()

	<-started
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer func() {
			if r := recover(); r != nil {
				// Expected or error; wait must not deadlock.
			}
		}()
		_, _ = g.Do("shared-panic", func() (int, error) {
			return 1, nil
		})
	}()

	time.Sleep(15 * time.Millisecond)
	close(release)
	wg.Wait()

	if !waiterPanicked.Load() {
		t.Fatal("expected leader panic to propagate")
	}

	v, err := g.Do("shared-panic", func() (int, error) { return 7, nil })
	if err != nil || v != 7 {
		t.Fatalf("after panic got (%d, %v), want (7, nil)", v, err)
	}
}
