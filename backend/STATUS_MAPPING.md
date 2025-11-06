# Session Status Mapping

## Old vs New Status Values

The Session model status field was updated to better reflect session lifecycle. Here's the mapping:

### Old Statuses → New Statuses

| Old Status | New Status | Description |
|-----------|-----------|-------------|
| `scheduled` | `scheduled` | Session is scheduled for future |
| `live` | `active` | Session is currently active/live |
| `completed` | `ended` | Session has ended |
| `cancelled` | `cancelled` | Session was cancelled |
| N/A | `waiting` | NEW - Session in waiting room state |

### New Status Lifecycle

```
scheduled → waiting → active → ended
    ↓
cancelled ←──────────────────────┘
```

### Where This Matters

1. **GraphQL Resolvers** (`sessionResolvers.ts`)
   - Query filters map old values to new ones
   - Mutations accept old values for backward compatibility

2. **Frontend** (if you're using the old values)
   - Update any hardcoded status strings
   - Use the new status values in session pages

3. **Database**
   - All sessions now use new status values
   - Old sessions will need migration if they exist

### Usage in Code

**Backend (GraphQL):**
```typescript
// Old way (still works via mapping)
updateSession(status: "live")  // Maps to "active"

// New way (preferred)
updateSession(status: "active")
```

**Frontend:**
```tsx
// Old way
if (session.status === 'live') { ... }

// New way
if (session.status === 'active') { ... }
```

### Why The Change?

The new status values align with the resilient streaming architecture:
- `waiting` - Better reflects the pre-session state
- `active` - More accurate than "live" for active sessions
- `ended` - Clearer than "completed"

This allows for better state management and edge case handling (reconnection, rejoin, etc.).
