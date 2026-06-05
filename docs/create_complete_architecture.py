#!/usr/bin/env python3
"""
StreamOpus Complete Architecture - All Critical Flows
Shows: Upload Flow, Session Management, Recording Lifecycle
"""

from diagrams import Diagram, Cluster, Edge
from diagrams.onprem.client import Users
from diagrams.programming.framework import React
from diagrams.programming.language import NodeJS, Python
from diagrams.onprem.database import MongoDB
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Nginx
from diagrams.aws.storage import S3
from diagrams.onprem.queue import Kafka
from diagrams.programming.framework import Flask
from diagrams.onprem.compute import Server

# Professional graph settings - Vertical for clarity
graph_attr = {
    "fontsize": "14",
    "fontname": "Arial",
    "bgcolor": "white",
    "pad": "2.0",
    "nodesep": "2.5",
    "ranksep": "2.5",
    "splines": "polyline",
    "rankdir": "TB",  # Top to Bottom
}

node_attr = {
    "fontsize": "11",
    "fontname": "Arial Bold",
    "shape": "box",
    "style": "rounded,filled",
    "fillcolor": "#ffffff",
    "color": "#3b82f6",
    "penwidth": "2.5",
    "width": "2.5",
    "height": "0.9",
}

edge_attr = {
    "fontsize": "10",
    "fontname": "Arial",
    "penwidth": "2.5",
}

with Diagram(
    "StreamOpus Platform - Complete Architecture",
    filename="streamopus_complete",
    outformat="png",
    show=False,
    direction="TB",
    graph_attr=graph_attr,
    node_attr=node_attr,
    edge_attr=edge_attr,
):
    # ==========================================
    # LAYER 1: USERS
    # ==========================================
    users = Users("Users\n(Web, Mobile, Desktop)")

    # ==========================================
    # LAYER 2: FRONTEND
    # ==========================================
    with Cluster("Frontend Application (Port 3000)"):
        frontend = React("Next.js 15 + React 19\nTypeScript 5.7.2")
        indexeddb = Server("IndexedDB\n(Local Chunk Storage)")

    # ==========================================
    # LAYER 3: BACKEND
    # ==========================================
    with Cluster("Backend Services (Port 8000)"):
        backend = NodeJS("Express 5\nAPI Gateway")

    with Cluster("Session & Streaming"):
        websocket = Server("Socket.io\nWebSocket Server")
        mediamtx = Nginx("MediaMTX\nWebRTC/RTMP\n8889 | 1935")

    # ==========================================
    # LAYER 4: DATA & STORAGE
    # ==========================================
    with Cluster("Data Persistence"):
        mongodb = MongoDB("MongoDB\nSessions + Recordings\n27017")
        redis = Redis("Redis\nSessions + Cache\n6379")

    with Cluster("Storage & Processing"):
        r2_storage = S3("Cloudflare R2\nChunks + Recordings")
        processor = NodeJS("Recording Processor\n(Chunk → Track)")
        queue = Kafka("BullMQ\nJob Queue")

    # ==========================================
    # LAYER 5: AI SERVICES
    # ==========================================
    with Cluster("AI Microservices (Python)"):
        ai_whisper = Python("Whisper AI\nTranscription\n5002")
        ai_tts = Flask("Coqui TTS\nVoice Synthesis\n5001")
        ai_translate = Python("Translator\nTranslation\n5003")

    # ==========================================
    # CRITICAL FLOWS WITH CLEAR LABELS
    # ==========================================

    # User to Frontend
    users >> Edge(label="HTTPS", color="#10b981", penwidth="4", style="bold") >> frontend

    # ========== SESSION MANAGEMENT ==========
    frontend >> Edge(label="① WebSocket\nSession + Chat", color="#f59e0b", penwidth="3") >> websocket
    frontend >> Edge(label="② WebRTC\nLive Streaming", color="#8b5cf6", penwidth="3") >> mediamtx

    websocket >> Edge(label="Session State", color="#f59e0b") >> redis
    websocket >> Edge(label="Chat Messages", color="#f59e0b") >> mongodb
    mediamtx >> Edge(label="Stream Metadata", color="#8b5cf6") >> backend

    # ========== RECORDING FLOW ==========
    # Step 1: Capture to IndexedDB
    frontend >> Edge(label="① Record\nMedia Chunks", color="#dc2626", penwidth="4", style="bold") >> indexeddb

    # Step 2: Upload to Backend (CRITICAL PATH)
    indexeddb >> Edge(label="② Upload\nChunked Data", color="#dc2626", penwidth="4", style="bold") >> backend

    # Step 3: Backend to R2
    backend >> Edge(label="③ Store Chunks\nin R2", color="#f97316", penwidth="4", style="bold") >> r2_storage

    # Step 4: Process Chunks into Tracks
    r2_storage >> Edge(label="④ Concatenate\nChunks", color="#059669", penwidth="3") >> processor

    # Step 5: Save Recording Metadata
    processor >> Edge(label="⑤ Save Recording\n+ Track Metadata", color="#3b82f6", penwidth="3") >> mongodb

    # ========== API FLOWS ==========
    frontend >> Edge(label="GraphQL\nQueries/Mutations", color="#7c3aed") >> backend
    backend >> Edge(label="CRUD\nOperations", color="#059669") >> mongodb
    backend >> Edge(label="Cache", color="#dc2626") >> redis

    # ========== AI PROCESSING FLOW ==========
    backend >> Edge(label="Queue Jobs", color="#6366f1") >> queue

    queue >> Edge(label="Transcribe", color="#6366f1") >> ai_whisper
    queue >> Edge(label="TTS", color="#6366f1") >> ai_tts
    queue >> Edge(label="Translate", color="#6366f1") >> ai_translate

    # AI Downloads from R2
    r2_storage >> Edge(label="Download\nfor Processing", color="#f97316", style="dashed") >> ai_whisper
    r2_storage >> Edge(label="Download\nfor TTS", color="#f97316", style="dashed") >> ai_tts

    # AI Results
    ai_whisper >> Edge(label="Transcript", color="#3b82f6") >> mongodb
    ai_translate >> Edge(label="Translation", color="#3b82f6") >> mongodb
    ai_tts >> Edge(label="Generated Audio", color="#f97316") >> r2_storage

    # ========== PLAYBACK FLOW ==========
    r2_storage >> Edge(label="⑥ Presigned URLs\n(24h expiry)", color="#f97316", style="dotted", penwidth="2") >> frontend

print("\n" + "="*80)
print("✅ COMPLETE ARCHITECTURE WITH ALL CRITICAL FLOWS!")
print("="*80)
print("\n📊 File: streamopus_complete.png")
print("\n🎯 Critical Flows Shown:")
print("\n   📤 UPLOAD FLOW (Critical!):")
print("      ① Browser captures media chunks")
print("      ② Chunks stored in IndexedDB")
print("      ③ Background upload to Backend REST API")
print("      ④ Backend uploads chunks to Cloudflare R2")
print("      ⑤ Recording Processor concatenates chunks → Tracks")
print("      ⑥ Track metadata saved to MongoDB")
print("\n   🔌 SESSION MANAGEMENT (2 Sessions):")
print("      • Socket.io WebSocket - Real-time state, chat, notifications")
print("      • WebRTC via MediaMTX - Live video/audio streaming")
print("      • Session state stored in Redis")
print("\n   💬 CHAT SYSTEM:")
print("      • Real-time chat via Socket.io WebSocket")
print("      • Chat messages stored in MongoDB")
print("      • Instant delivery to all session participants")
print("\n   🎥 RECORDING LIFECYCLE (3 Parts):")
print("      1. Capture - Browser records camera/screen/mic")
print("      2. Storage - IndexedDB → Backend → R2")
print("      3. Processing - Chunks → Tracks → Ready for playback")
print("\n   🤖 AI PROCESSING:")
print("      • Download from R2")
print("      • Process (Transcription/TTS/Translation)")
print("      • Save results to MongoDB/R2")
print("\n   📺 PLAYBACK:")
print("      • Frontend requests presigned URLs from R2")
print("      • 24-hour expiry for security")
print("\n" + "="*80 + "\n")
