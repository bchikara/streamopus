#!/bin/bash

echo "📊 Redis Monitoring Dashboard"
echo "=============================="
echo ""

# Memory
echo "💾 Memory Usage:"
redis-cli info memory | grep "used_memory_human\|used_memory_peak_human" | sed 's/used_memory_human:/  Current: /' | sed 's/used_memory_peak_human:/  Peak: /'
redis-cli config get maxmemory | tail -1 | awk '{print "  Limit: " $1/1024/1024 " MB"}'
echo ""

# Keys
echo "🔑 Total Keys:"
echo "  $(redis-cli dbsize) keys"
echo ""

# Link Preview Cache
echo "🎯 Link Preview Cache:"
link_count=$(redis-cli keys "link_preview:*" 2>/dev/null | wc -l | tr -d ' ')
echo "  Cached URLs: $link_count"
echo ""

# Bull Queues
echo "📦 Bull Queues:"
queue_count=$(redis-cli keys "bull:*" 2>/dev/null | wc -l | tr -d ' ')
echo "  Queue Keys: $queue_count"
echo ""

# Performance
echo "⚡ Performance:"
redis-cli info stats | grep "instantaneous_ops_per_sec" | sed 's/instantaneous_ops_per_sec:/  Ops/sec: /'
echo ""

# Connected clients
echo "👥 Connected Clients:"
redis-cli info clients | grep "connected_clients" | sed 's/connected_clients:/  Active: /'
echo ""

# Health Check
if redis-cli ping > /dev/null 2>&1; then
    echo "✅ Redis is healthy!"
else
    echo "❌ Redis is DOWN!"
    exit 1
fi
