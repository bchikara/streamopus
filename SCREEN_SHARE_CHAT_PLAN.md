# Screen Sharing + Chat Implementation Plan

## 🎥 **SCREEN SHARING WITH AUDIO**

### **Features We'll Build**
1. ✅ Share entire screen OR specific window/tab
2. ✅ Share screen audio (system sound, tabs audio)
3. ✅ Switch to spotlight layout when sharing
4. ✅ Show "You're presenting" indicator
5. ✅ Show screen share audio indicator
6. ✅ Stop screen share button
7. ✅ Handle screen share ending (user clicks browser stop)
8. ✅ Works with WebRTC peer connections

### **Technical Architecture**

```
User clicks "Share Screen"
  ↓
Frontend: Call navigator.mediaDevices.getDisplayMedia({
  video: true,
  audio: true  // ← Screen audio!
})
  ↓
Frontend: Send screen-share-started event to backend
  ↓
Backend: Broadcast to all participants
  ↓
Other Participants: Receive screen-share-started
  ↓
Other Participants: Switch to spotlight layout
  ↓
Other Participants: Create new WebRTC connection for screen stream
  ↓
Screen share visible to all! ✨
```

### **Screen Share States**
- `null` - Not sharing
- `starting` - Requesting permission
- `active` - Currently sharing
- `stopping` - Cleaning up

### **Layout Behavior**
- When screen sharing starts → Auto-switch to "spotlight" layout
- Screen share takes main area (large)
- Camera feeds shown in sidebar (small)
- When screen share stops → Return to previous layout

---

## 💬 **CHAT FEATURE**

### **Features We'll Build**
1. ✅ Chat sidebar (collapsible)
2. ✅ Send text messages
3. ✅ Receive messages in real-time
4. ✅ Show sender name + timestamp
5. ✅ Emoji support in messages
6. ✅ Typing indicators ("John is typing...")
7. ✅ Unread message count badge
8. ✅ Auto-scroll to latest message
9. ✅ Chat persists during session (MongoDB optional)

### **Technical Architecture**

```
User types message → clicks Send
  ↓
Frontend: Emit 'chat-message' event
  {
    sessionId: "abc123",
    userId: "user-id",
    userName: "John Doe",
    message: "Hello everyone!",
    timestamp: Date.now()
  }
  ↓
Backend: Validate & broadcast to session room
  ↓
All participants receive 'chat-message' event
  ↓
Frontend: Add message to chat list
  ↓
Frontend: Show notification badge if chat closed
  ↓
Message appears in chat! ✨
```

### **Socket.IO Events**
- `chat-message` - Send/receive chat message
- `typing-start` - User started typing
- `typing-stop` - User stopped typing
- `chat-history` - Load previous messages (optional)

### **Chat Message Schema**
```typescript
interface ChatMessage {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  message: string;
  timestamp: number;
  isSystemMessage?: boolean; // e.g., "John joined"
}
```

---

## 📁 **FILES WE'LL CREATE/MODIFY**

### **New Files**
1. `frontend/components/studio/ChatSidebar.tsx` - Chat UI
2. `frontend/components/studio/ScreenShareIndicator.tsx` - "You're presenting" banner
3. `backend/src/socket/chatHandlers.ts` - Chat socket events

### **Modified Files**
1. `frontend/contexts/ResilientStudioContext.tsx` - Add screen share state
2. `frontend/components/studio/views/HostView.tsx` - Add chat sidebar, screen share button
3. `backend/src/socket/studioSignaling.ts` - Add screen share events
4. `frontend/types/studio.ts` - Add types for chat/screen share

---

## 🎨 **UI DESIGN**

### **Screen Share Button**
```
Bottom Controls:
[Camera] [Mic] [🖥️ Share Screen] [Record] [Reactions] [More]
                    ↑ New button
```

### **Chat Sidebar (Right Side)**
```
┌─────────────────────────────────────┐
│ 💬 Chat                        [×]  │
├─────────────────────────────────────┤
│                                     │
│  John: Hey everyone! 👋             │
│  10:30 AM                           │
│                                     │
│  You: Let me share my screen        │
│  10:31 AM                           │
│                                     │
│  Sarah: Sounds good!                │
│  10:31 AM                           │
│                                     │
│  [John is typing...]                │
│                                     │
├─────────────────────────────────────┤
│ [Type a message...          ] [📤] │
└─────────────────────────────────────┘
```

### **Screen Share Layout**
```
┌──────────────────────────────────────────────────┐
│  [🖥️ You're presenting]  [Stop Sharing]        │
├──────────────────────────────────────────────────┤
│                                                  │
│         SCREEN SHARE (Large)                     │
│         ┌─────────────────────┐                  │
│         │                     │                  │
│         │   Shared Screen     │                  │
│         │                     │                  │
│         └─────────────────────┘                  │
│                                                  │
├──────────────────────────────────────────────────┤
│  [👤] [👤] [👤] [👤]  ← Camera feeds (sidebar)  │
└──────────────────────────────────────────────────┘
```

---

## 🚀 **IMPLEMENTATION STEPS**

### **Phase 1: Screen Sharing (Day 1-2)**
1. Add screen share state to context
2. Add "Share Screen" button
3. Implement getDisplayMedia with audio
4. Send screen share stream via WebRTC
5. Handle screen share stop
6. Add screen share indicators
7. Auto-switch layout to spotlight

### **Phase 2: Chat Feature (Day 2-3)**
1. Create ChatSidebar component
2. Add Socket.IO chat events (backend)
3. Implement message sending
4. Implement message receiving
5. Add typing indicators
6. Add unread count badge
7. Add emoji picker for chat

### **Phase 3: Testing & Polish (Day 3)**
1. Test screen share with audio
2. Test chat with multiple users
3. Test screen share + chat together
4. Fix any bugs
5. Polish UI/UX

---

## ✅ **ACCEPTANCE CRITERIA**

### **Screen Sharing**
- [ ] Can share entire screen
- [ ] Can share specific window/tab
- [ ] Screen audio is shared
- [ ] Other participants see shared screen
- [ ] Layout switches to spotlight automatically
- [ ] "You're presenting" indicator shows
- [ ] Can stop sharing anytime
- [ ] Works with 2+ participants

### **Chat**
- [ ] Can send text messages
- [ ] All participants receive messages
- [ ] Shows sender name + timestamp
- [ ] Typing indicator works
- [ ] Unread badge shows on closed chat
- [ ] Chat is accessible during screen share
- [ ] Emoji support works
- [ ] Auto-scrolls to latest message

---

## 🎯 **ESTIMATED TIMELINE**

- **Day 1**: Screen sharing implementation (4-6 hours)
- **Day 2**: Screen sharing polish + Chat UI (4-6 hours)
- **Day 3**: Chat backend + Testing (3-4 hours)

**Total: 2-3 days** (11-16 hours of work)

---

## 🎉 **BONUS FEATURES** (If time permits)

- [ ] Download chat transcript
- [ ] Annotate on screen share (drawing tools)
- [ ] Blur background during screen share
- [ ] Picture-in-picture for camera during screen share
- [ ] @mention in chat
- [ ] Chat message reactions (👍, ❤️)
- [ ] File sharing in chat

---

**Ready to start building! 🚀**
