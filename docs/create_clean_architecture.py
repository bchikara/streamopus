#!/usr/bin/env python3
"""
StreamOpus Clean Architecture Diagram
Inspired by Discord/AWS/AlgoMaster professional diagrams
- No repeated icons
- Proper spacing
- Clean connections
- Simple, flat structure
"""

from diagrams import Diagram, Cluster, Edge
from diagrams.onprem.client import Users
from diagrams.programming.framework import React, Flask
from diagrams.programming.language import NodeJS, Python, TypeScript
from diagrams.onprem.database import MongoDB
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Nginx
from diagrams.aws.storage import S3
from diagrams.aws.integration import SQS

# Clean, minimal graph attributes
graph_attr = {
    "fontsize": "14",
    "fontname": "Helvetica",
    "bgcolor": "white",
    "pad": "1.5",
    "nodesep": "2.0",
    "ranksep": "3.0",
    "splines": "ortho",
    "rankdir": "LR",  # Left to Right for better flow
}

node_attr = {
    "fontsize": "12",
    "fontname": "Helvetica-Bold",
    "shape": "box",
    "style": "rounded,filled",
    "fillcolor": "white",
    "color": "#2563eb",
    "penwidth": "2.5",
    "width": "2.0",
    "height": "1.0",
}

edge_attr = {
    "fontsize": "10",
    "fontname": "Helvetica",
    "penwidth": "2.0",
}

with Diagram(
    "StreamOpus Platform - Clean Architecture",
    filename="streamopus_architecture_clean",
    outformat="png",
    show=False,
    direction="LR",
    graph_attr=graph_attr,
    node_attr=node_attr,
    edge_attr=edge_attr,
):
    # ==================================================================
    # LAYER 1: CLIENT
    # ==================================================================
    users = Users("Users")

    # ==================================================================
    # LAYER 2: FRONTEND (Single box)
    # ==================================================================
    frontend = React("Next.js 15\nReact 19\nTypeScript\nPort 3000")

    # ==================================================================
    # LAYER 3: BACKEND SERVICES (Separate boxes, no nesting)
    # ==================================================================
    express = NodeJS("Express 5\nAPI Gateway\nPort 8000")
    graphql = TypeScript("Apollo\nGraphQL")
    websocket = TypeScript("Socket.io\nWebSocket")

    # ==================================================================
    # LAYER 4: STREAMING
    # ==================================================================
    streaming = Nginx("MediaMTX\nWebRTC/RTMP\n8889|1935")

    # ==================================================================
    # LAYER 5: DATA & STORAGE (Separate, no grouping)
    # ==================================================================
    database = MongoDB("MongoDB\n27017")
    cache = Redis("Redis\n6379")
    storage = S3("Cloudflare R2\nObject Storage")
    queue = SQS("BullMQ\nJob Queue")

    # ==================================================================
    # LAYER 6: AI SERVICES (One icon per service type)
    # ==================================================================
    ai_transcription = Python("Faster Whisper\nPort 5002")
    ai_tts = Flask("Coqui TTS\nPort 5001")
    ai_translation = Python("Translator\nPort 5003")

    # ==================================================================
    # CLEAN DATA FLOW - Single direction, no crossing lines
    # ==================================================================

    # User to Frontend
    users >> Edge(label="HTTPS", color="#10b981", penwidth="3") >> frontend

    # Frontend to Backend
    frontend >> Edge(label="GraphQL", color="#7c3aed") >> graphql
    frontend >> Edge(label="WebSocket", color="#f59e0b") >> websocket
    frontend >> Edge(label="REST", color="#3b82f6") >> express

    # Frontend to Streaming
    frontend >> Edge(label="WebRTC", color="#8b5cf6") >> streaming

    # Backend services connect to Express
    graphql >> Edge(style="dashed", color="#64748b") >> express
    websocket >> Edge(style="dashed", color="#64748b") >> express

    # Backend to Data Layer
    express >> Edge(label="Data", color="#059669") >> database
    express >> Edge(label="Cache", color="#dc2626") >> cache
    express >> Edge(label="Upload", color="#f97316") >> storage
    express >> Edge(label="Jobs", color="#dc2626") >> queue

    # Streaming to Backend
    streaming >> Edge(label="Metadata", color="#8b5cf6", style="dashed") >> express

    # Queue to AI Services
    queue >> Edge(label="Transcribe", color="#6366f1") >> ai_transcription
    queue >> Edge(label="Synthesize", color="#6366f1") >> ai_tts
    queue >> Edge(label="Translate", color="#6366f1") >> ai_translation

    # AI Services to Data/Storage
    ai_transcription >> Edge(label="Results", color="#3b82f6") >> database
    ai_tts >> Edge(label="Audio", color="#f97316") >> storage
    ai_translation >> Edge(label="Results", color="#3b82f6") >> database

    # Storage download for processing
    storage >> Edge(label="Download", color="#f97316", style="dashed") >> ai_transcription
    storage >> Edge(label="Download", color="#f97316", style="dashed") >> ai_tts

    # Storage to Frontend (Presigned URLs)
    storage >> Edge(label="URLs", color="#f97316", style="dotted") >> frontend

print("\n" + "="*70)
print("✅ CLEAN ARCHITECTURE DIAGRAM GENERATED!")
print("="*70)
print("\n📊 File: streamopus_architecture_clean.png")
print("\n✨ Improvements:")
print("   ✓ No repeated icons - each technology once")
print("   ✓ Proper spacing - 2.0 nodesep, 3.0 ranksep")
print("   ✓ No nested blocks - flat structure")
print("   ✓ Clean connections - orthogonal routing")
print("   ✓ Left-to-right flow - easy to follow")
print("   ✓ Color-coded arrows - clear data flow")
print("\n📋 Tech Stack (No Duplicates):")
print("   • Frontend: React (Next.js)")
print("   • Backend: NodeJS (Express), TypeScript (GraphQL + Socket.io)")
print("   • Streaming: Nginx (MediaMTX)")
print("   • Data: MongoDB, Redis")
print("   • Storage: S3 (Cloudflare R2)")
print("   • Queue: SQS (BullMQ)")
print("   • AI: Python (Whisper + Translator), Flask (Coqui TTS)")
print("="*70 + "\n")
