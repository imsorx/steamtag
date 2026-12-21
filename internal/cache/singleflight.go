package cache

import "sync"

type call[V any] struct {
	wg       sync.WaitGroup
	val      V
	err      error
	panicked bool
	panicVal any
}

// Group deduplicates concurrent in-flight function calls by key (singleflight).
type Group[V any] struct {
	mu    sync.Mutex
	calls map[string]*call[V]
}

// Do executes fn for key, sharing the result with any concurrent callers for the same key.
func (g *Group[V]) Do(key string, fn func() (V, error)) (V, error) {
	g.mu.Lock()
	if g.calls == nil {
		g.calls = make(map[string]*call[V])
	}
	if c, ok := g.calls[key]; ok {
		g.mu.Unlock()
		c.wg.Wait()
		if c.panicked {
			panic(c.panicVal)
		}
		return c.val, c.err
	}

	c := &call[V]{}
	c.wg.Add(1)
	g.calls[key] = c
	g.mu.Unlock()

	defer func() {
		if r := recover(); r != nil {
			c.panicked = true
			c.panicVal = r
		}
		g.mu.Lock()
		delete(g.calls, key)
		g.mu.Unlock()
		c.wg.Done()
		if c.panicked {
			panic(c.panicVal)
		}
	}()

	c.val, c.err = fn()
	return c.val, c.err
}
