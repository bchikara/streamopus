# WebSocket Connection Handling - Visual Reference

Quick visual reference for understanding the connection handling flow.

---

## 1. Connection States Overview

```
┌─────────────────────────────────────────────────────────────┐
│                   CONNECTION STATE MACHINE                    │
└─────────────────────────────────────────────────────────────┘

                    ┌──────────────┐
                    │  CONNECTING  │
                    └──────┬───────┘
                           │
                     Success│
                           v
                    ┌──────────────┐
             ┌─────▶│  CONNECTED   │◀─────┐
             │      └──────┬───────┘      │
             │             │              │
             │   Network   │  Intentional │
             │   Issue     │  Disconnect  │
             │             v              │
             │      ┌──────────────┐      │
    Auto     │      │ RECONNECTING │      │
    Reconnect└──────┤              ├──────┘
                    └──────┬───────┘
                           │
                   Timeout │ > 60s
                           v
                    ┌──────────────┐
                    │  TIMEOUT     │
                    └──────────────┘
```

---

## 2. Participant Status Flow

```
┌─────────────────────────────────────────────────────────────┐
│                   PARTICIPANT STATUS FLOW                     │
└─────────────────────────────────────────────────────────────┘

    Join Request
         │
         v
  ┌──────────────┐
  │ WAITING_ROOM │
  └──────┬───────┘
         │
    Approved
         v
  ┌──────────────┐
  │  CONNECTED   │◀────────────────┐
  └──────┬───────┘                 │
         │                         │
         ├──> Network Disconnect   │
         │         │                │
         │         v                │
         │    ┌──────────────┐     │
         │    │ DISCONNECTED │─────┘
         │    └──────┬───────┘   Rejoin < 60s
         │           │
         │       Timeout > 60s
         │           │
         ├──> Browser Close
         │           │
         └──> Click Leave
                     │
                     v
              ┌──────────────┐
              │     LEFT     │ (Cannot rejoin without approval)
              └──────────────┘
```

---

## 3. Disconnect Handling Decision Tree

```
┌─────────────────────────────────────────────────────────────┐
│                 DISCONNECT HANDLING LOGIC                     │
└─────────────────────────────────────────────────────────────┘

                  Socket Disconnect
                        │
                        v
            ┌───────────┴───────────┐
            │                       │
        Check Reason          Check Events
            │                       │
            v                       v
    ┌───────────────────┐   ┌──────────────┐
    │ io server/client  │   │ browser-close│
    │   disconnect      │   │    event?    │
    └───────┬───────────┘   └──────┬───────┘
            │                      │
        Intentional              YES│
            │                       │
            v                       v
      Mark as 'left'          Mark as 'left'
    (No reconnect timeout)  (Cancel any timeout)
            │                       │
            └───────────┬───────────┘
                        │
                        v
              ┌─────────────────────┐
              │  Remove from session │
              │    immediately       │
              └─────────────────────┘


                  Socket Disconnect
                        │
                        v
            ┌───────────┴───────────┐
            │                       │
        Check Reason          Check Events
            │                       │
            v                       v
    ┌───────────────────┐   ┌──────────────┐
    │  ping timeout,    │   │ browser-close│
    │ transport close,  │   │   NO event   │
    │ transport error   │   │              │
    └───────┬───────────┘   └──────┬───────┘
            │                      │
       Network Issue              NO│
            │                       │
            v                       v
    Mark as 'disconnected'    Network Issue
            │                       │
            v                       │
    Start 60s Timeout◀──────────────┘
            │
            ├──> Reconnect < 60s? ──> Cancel timeout, restore session
            │
            └──> Timeout ≥ 60s ──────> Mark as 'left', remove from session
```

---

## 4. Timeout Lifecycle

```
┌─────────────────────────────────────────────────────────────┐
│                      TIMEOUT LIFECYCLE                        │
└─────────────────────────────────────────────────────────────┘

        User Disconnects (Network Issue)
                    │
                    v
        ┌───────────────────────────┐
        │ Backend: Disconnect Event │
        └───────────┬───────────────┘
                    │
                    v
        ┌───────────────────────────┐
        │  Mark Status: disconnected│
        └───────────┬───────────────┘
                    │
                    v
        ┌───────────────────────────┐
        │ setTimeout(60000) → start │
        │  timeoutId stored in Map  │
        └───────────┬───────────────┘
                    │
                    v
        ┌───────────────────────────┐
        │  Emit: participant-       │
        │    reconnecting           │
        └───────────┬───────────────┘
                    │
            ┌───────┴────────┐
            │                │
        Rejoin         Wait 60 seconds
            │                │
            v                v
    ┌───────────────┐  ┌──────────────┐
    │ Cancel Timeout│  │Timeout Fires │
    │ clearTimeout()│  │              │
    └───────┬───────┘  └──────┬───────┘
            │                 │
            v                 v
    ┌───────────────┐  ┌──────────────┐
    │Restore Session│  │Mark as 'left'│
    │               │  │              │
    └───────────────┘  └──────┬───────┘
                              │
                              v
                      ┌──────────────┐
                      │ Emit: timeout│
                      │   Remove User│
                      └──────────────┘
```

---

## 5. Browser Close Detection

```
┌─────────────────────────────────────────────────────────────┐
│               BROWSER CLOSE DETECTION FLOW                    │
└─────────────────────────────────────────────────────────────┘

           User Closes Browser Tab
                    │
                    v
        ┌───────────────────────────┐
        │  Frontend: pagehide event │
        │    (event.persisted=false)│
        └───────────┬───────────────┘
                    │
            ┌───────┴────────┐
            │                │
            v                v
    ┌───────────────┐  ┌──────────────┐
    │ socket.emit   │  │navigator.send│
    │('browser-close')│  │   Beacon()   │
    └───────┬───────┘  └──────┬───────┘
            │                 │
            │   Parallel      │
            └────────┬────────┘
                     │
                     v
        ┌───────────────────────────┐
        │  Backend: Receives Signal │
        └───────────┬───────────────┘
                    │
            ┌───────┴────────┐
            │                │
            v                v
    ┌───────────────┐  ┌──────────────┐
    │Socket Handler │  │ REST Endpoint│
    │('browser-close')│  │ /api/leave   │
    └───────┬───────┘  └──────┬───────┘
            │                 │
            └────────┬────────┘
                     │
                     v
        ┌───────────────────────────┐
        │ Cancel Any Pending Timeout│
        └───────────┬───────────────┘
                    │
                    v
        ┌───────────────────────────┐
        │  Mark Status: 'left'      │
        └───────────┬───────────────┘
                    │
                    v
        ┌───────────────────────────┐
        │ Emit: participant-left    │
        │   (isPermanent: true)     │
        └───────────────────────────┘

Note: sendBeacon used because socket.emit may not complete
      before page closes. Beacon is fire-and-forget.
```

---

## 6. Rejoin Eligibility Check

```
┌─────────────────────────────────────────────────────────────┐
│                  REJOIN ELIGIBILITY LOGIC                     │
└─────────────────────────────────────────────────────────────┘

        User Loads Session Page
                │
                v
    ┌───────────────────────────┐
    │ Emit: check-session-state │
    └───────────┬───────────────┘
                │
                v
    ┌───────────────────────────┐
    │  Backend: Query Database  │
    │   - Find session          │
    │   - Find participant      │
    └───────────┬───────────────┘
                │
        ┌───────┴────────┐
        │                │
        v                v
  ┌──────────┐    ┌──────────────┐
  │ Session  │    │ Participant  │
  │  Status  │    │   Status     │
  └────┬─────┘    └──────┬───────┘
       │                 │
       v                 v
┌────────────┐    ┌──────────────┐
│  'ended'?  │    │   'left'?    │
└─────┬──────┘    └──────┬───────┘
      │YES               │YES
      v                  v
┌────────────┐    ┌──────────────┐
│ canRejoin: │    │ canRejoin:   │
│   false    │    │   false      │
│ reason:    │    │ reason:      │
│ "Session   │    │ "You left    │
│  ended"    │    │  session"    │
└─────┬──────┘    └──────┬───────┘
      │                  │
      v                  v
┌────────────┐    ┌──────────────┐
│ Redirect:  │    │ Redirect:    │
│ Dashboard  │    │ Setup Page   │
└────────────┘    └──────────────┘


       │NO                │NO
       v                  v
┌────────────┐    ┌──────────────┐
│  Session   │    │ Participant  │
│  'active'? │    │'disconnected'│
└─────┬──────┘    └──────┬───────┘
      │YES               │YES
      v                  v
┌────────────┐    ┌──────────────┐
│ canRejoin: │    │ canRejoin:   │
│   true     │    │   true       │
│ participant│    │ participant  │
│   data     │    │   data       │
└─────┬──────┘    └──────┬───────┘
      │                  │
      └────────┬─────────┘
               │
               v
      ┌──────────────────┐
      │   Auto-Rejoin    │
      │  (Call joinSession)│
      └──────────────────┘
```

---

## 7. UI State Indicators

```
┌─────────────────────────────────────────────────────────────┐
│                    UI STATE INDICATORS                        │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│  Local User Connection Banner (Top of Screen)                │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ⏳ Connecting...                       [YELLOW]             │
│                                                               │
│  🔄 Reconnecting... (Attempt 3)         [YELLOW]             │
│                                                               │
│  ❌ Connection lost. Refresh page.      [RED]                │
│                                                               │
└─────────────────────────────────────────────────────────────┘


┌─────────────────────────────────────────────────────────────┐
│  Remote Participant Video Tile                               │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌───────────────────────────────────────────────┐          │
│  │                                                 │          │
│  │  👤 John Doe                                   │          │
│  │                                                 │          │
│  │        [Normal - Video Playing]                │          │
│  │                                                 │          │
│  └───────────────────────────────────────────────┘          │
│                                                               │
└─────────────────────────────────────────────────────────────┘


┌─────────────────────────────────────────────────────────────┐
│  Remote Participant - Reconnecting Overlay                   │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌───────────────────────────────────────────────┐          │
│  │  ╔═════════════════════════════════════════╗  │          │
│  │  ║   [Dark Semi-Transparent Overlay]       ║  │          │
│  │  ║                                          ║  │          │
│  │  ║              🔄 (Spinner)                ║  │          │
│  │  ║                                          ║  │          │
│  │  ║    John Doe is reconnecting...          ║  │          │
│  │  ║                                          ║  │          │
│  │  ║              15s / 60s                   ║  │          │
│  │  ║                                          ║  │          │
│  │  ╚═════════════════════════════════════════╝  │          │
│  └───────────────────────────────────────────────┘          │
│                                                               │
└─────────────────────────────────────────────────────────────┘


┌─────────────────────────────────────────────────────────────┐
│  Remote Participant - Warning (45+ seconds)                  │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌───────────────────────────────────────────────┐          │
│  │  ╔═════════════════════════════════════════╗  │          │
│  │  ║              🔄 (Spinner)                ║  │          │
│  │  ║                                          ║  │          │
│  │  ║    John Doe is reconnecting...          ║  │          │
│  │  ║                                          ║  │          │
│  │  ║              48s / 60s                   ║  │          │
│  │  ║                                          ║  │          │
│  │  ║  ⚠️ Removing in 12 seconds...           ║  │          │
│  │  ║                                          ║  │          │
│  │  ╚═════════════════════════════════════════╝  │          │
│  └───────────────────────────────────────────────┘          │
│                                                               │
└─────────────────────────────────────────────────────────────┘
```

---

## 8. Event Flow Sequence

```
┌─────────────────────────────────────────────────────────────┐
│              COMPLETE EVENT FLOW SEQUENCE                     │
└─────────────────────────────────────────────────────────────┘

User A                Frontend A           Backend           Frontend B              User B
  │                      │                    │                   │                    │
  │  WiFi Disconnects    │                    │                   │                    │
  ├──────────────────────▶                    │                   │                    │
  │                      │                    │                   │                    │
  │                      │ Socket Disconnect  │                   │                    │
  │                      │ (ping timeout)     │                   │                    │
  │                      ├───────────────────▶│                   │                    │
  │                      │                    │                   │                    │
  │                      │                    │ participant-reconnecting              │
  │                      │                    ├──────────────────────────────────────▶│
  │                      │                    │                   │                    │
  │                      │                    │ Start 60s Timeout │                    │
  │                      │                    │ ⏰                │                    │
  │                      │                    │                   │  "User A is        │
  │                      │                    │                   │   reconnecting..." │
  │                      │                    │                   ◀────────────────────┤
  │                      │                    │                   │                    │
  │  WiFi Reconnects     │                    │                   │                    │
  │  (after 10 seconds)  │                    │                   │                    │
  ├──────────────────────▶                    │                   │                    │
  │                      │                    │                   │                    │
  │                      │ Socket Reconnect   │                   │                    │
  │                      ├───────────────────▶│                   │                    │
  │                      │                    │                   │                    │
  │                      │  join-studio       │                   │                    │
  │                      ├───────────────────▶│                   │                    │
  │                      │                    │                   │                    │
  │                      │                    │ Cancel Timeout ✅ │                    │
  │                      │                    │                   │                    │
  │                      │                    │ participant-joined                     │
  │                      │                    ├──────────────────────────────────────▶│
  │                      │                    │                   │                    │
  │                      │  existing-         │                   │  "User A is back"  │
  │                      │  participants      │                   │                    │
  │                      ◀───────────────────┤                   │                    │
  │                      │                    │                   │                    │
  │  "Reconnected!"      │                    │                   │                    │
  ◀──────────────────────┤                    │                   │                    │
  │                      │                    │                   │                    │
```

---

## 9. Memory Management

```
┌─────────────────────────────────────────────────────────────┐
│                    MEMORY MANAGEMENT                          │
└─────────────────────────────────────────────────────────────┘

Backend: participantTimeouts Map

┌────────────────────────────────────────────────────────────┐
│  Map<socketId, NodeJS.Timeout>                             │
├────────────────────────────────────────────────────────────┤
│                                                              │
│  "abc123" ──▶ Timeout (fires in 50s)                       │
│  "def456" ──▶ Timeout (fires in 23s)                       │
│  "ghi789" ──▶ Timeout (fires in 58s)                       │
│                                                              │
└────────────────────────────────────────────────────────────┘

Lifecycle:

1. Disconnect
   ├──▶ Create timeout
   └──▶ Add to map

2. Rejoin
   ├──▶ Get timeout from map
   ├──▶ clearTimeout()
   └──▶ Delete from map  ✅ Memory freed

3. Timeout Fires
   ├──▶ Execute cleanup
   └──▶ Delete from map  ✅ Memory freed

4. Server Shutdown
   ├──▶ SIGTERM/SIGINT
   ├──▶ Clear all timeouts
   └──▶ Clear map  ✅ All memory freed


⚠️  MEMORY LEAK SCENARIOS:

❌ Timeout created but never deleted
   - Cause: Forgot to delete after cancellation
   - Fix: Always delete after clearTimeout()

❌ Timeout created but server crashes
   - Cause: No cleanup on shutdown
   - Fix: Add SIGTERM handler

❌ Map entry persists after timeout fires
   - Cause: Forgot to delete in timeout callback
   - Fix: Always delete in finally block
```

---

## 10. Testing Scenarios Visualization

```
┌─────────────────────────────────────────────────────────────┐
│                    TEST SCENARIOS                             │
└─────────────────────────────────────────────────────────────┘

Scenario 1: Quick Reconnect (< 60s)
───────────────────────────────────
 0s        5s        10s       15s
 │─────────│─────────│─────────│
 │         │         │         │
 Connect   WiFi      WiFi      Still
           OFF       ON        Connected
           │         │
           Disconnect Reconnect ✅


Scenario 2: Timeout (> 60s)
───────────────────────────
 0s        30s       60s       65s
 │─────────│─────────│─────────│
 │         │         │         │
 Connect   WiFi      Timeout   Removed
           OFF       Fires     from
           │                   Session
           Disconnect
           │←────60s────→│
           Reconnecting  Remove ❌


Scenario 3: Browser Close
─────────────────────────
 0s        5s        10s
 │─────────│─────────│
 │         │         │
 Connect   Close     Removed
           Tab       (No timeout)
           │         │
           pagehide  Remove ⚡
           event


Scenario 4: Page Refresh
────────────────────────
 0s        2s        4s        6s
 │─────────│─────────│─────────│
 │         │         │         │
 Connect   Refresh   Reload    Rejoin
           │         Complete  ✅
           │         │         │
           pagehide  Check     join-studio
           (leave)   session   │
                     state     Restore
```

---

## 11. Configuration Matrix

```
┌─────────────────────────────────────────────────────────────┐
│                CONFIGURATION CHEAT SHEET                      │
└─────────────────────────────────────────────────────────────┘

┌────────────────────┬──────────────┬─────────────────────────┐
│   Setting          │   Value      │   Impact                │
├────────────────────┼──────────────┼─────────────────────────┤
│ reconnectionDelay  │   1000ms     │ First retry after 1s    │
│ reconnectionDelayMax│  5000ms     │ Max delay between retry │
│ RECONNECTION_      │   60000ms    │ Remove after 60s        │
│   TIMEOUT          │              │                         │
│ pingInterval       │   25000ms    │ Health check every 25s  │
│ pingTimeout        │   20000ms    │ Wait 20s for response   │
└────────────────────┴──────────────┴─────────────────────────┘

Retry Timeline:
───────────────
Attempt 1:   1s  after disconnect
Attempt 2:   3s  (1s + 2s)
Attempt 3:   7s  (1s + 2s + 4s)
Attempt 4:  12s  (... + 5s) - hit max delay
Attempt 5:  17s  (... + 5s)
...
Attempt 12: 57s  (... + 5s)
Timeout:    60s  ❌ Remove from session


Tuning Guide:
─────────────
Faster reconnection (aggressive):
  reconnectionDelay: 500ms
  reconnectionDelayMax: 3000ms
  → More retries, faster recovery, more traffic

Slower reconnection (conservative):
  reconnectionDelay: 2000ms
  reconnectionDelayMax: 10000ms
  → Fewer retries, slower recovery, less traffic

Longer timeout (patient):
  RECONNECTION_TIMEOUT: 120000ms (2 minutes)
  → Users have more time to reconnect

Shorter timeout (strict):
  RECONNECTION_TIMEOUT: 30000ms (30 seconds)
  → Users removed faster, cleaner UI
```

---

## 12. Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    SYSTEM ARCHITECTURE                        │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                        FRONTEND                               │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌─────────────────────────────────────────────────┐        │
│  │          SocketContext.tsx                       │        │
│  │  - Socket.IO client                              │        │
│  │  - Connection state tracking                     │        │
│  │  - Reconnection logic                            │        │
│  └───────────────────┬─────────────────────────────┘        │
│                      │                                        │
│  ┌───────────────────▼─────────────────────────────┐        │
│  │       ResilientStudioContext.tsx                 │        │
│  │  - Participant management                        │        │
│  │  - Media stream handling                         │        │
│  │  - Reconnection state                            │        │
│  │  - Browser close detection                       │        │
│  └───────────────────┬─────────────────────────────┘        │
│                      │                                        │
│  ┌───────────────────▼─────────────────────────────┐        │
│  │        Studio Page (Session UI)                  │        │
│  │  - Video grid                                    │        │
│  │  - Connection banner                             │        │
│  │  - Rejoin check                                  │        │
│  └──────────────────────────────────────────────────┘        │
│                                                               │
└───────────────────────┬───────────────────────────────────────┘
                        │
                        │ Socket.IO + REST
                        │
┌───────────────────────▼───────────────────────────────────────┐
│                        BACKEND                                 │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ┌──────────────────────────────────────────────────┐        │
│  │           socketService.ts                        │        │
│  │  - Socket.IO server init                          │        │
│  └───────────────────┬──────────────────────────────┘        │
│                      │                                         │
│  ┌───────────────────▼──────────────────────────────┐        │
│  │         studioSignaling.ts                        │        │
│  │  - Join/leave handlers                            │        │
│  │  - Disconnect handler + timeout                   │        │
│  │  - Browser close handler                          │        │
│  │  - Timeout map management                         │        │
│  └───────────────────┬──────────────────────────────┘        │
│                      │                                         │
│  ┌───────────────────▼──────────────────────────────┐        │
│  │       SessionStateService.ts                      │        │
│  │  - Database operations                            │        │
│  │  - Participant CRUD                               │        │
│  │  - Rejoin eligibility                             │        │
│  └───────────────────┬──────────────────────────────┘        │
│                      │                                         │
│  ┌───────────────────▼──────────────────────────────┐        │
│  │        MongoDB (Persistent State)                 │        │
│  │  - Session documents                              │        │
│  │  - Participant documents                          │        │
│  │  - Connection history                             │        │
│  └──────────────────────────────────────────────────┘        │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

---

**All diagrams are text-based for easy viewing in any terminal or text editor.**
