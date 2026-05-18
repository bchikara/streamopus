#!/usr/bin/env python3
"""
StreamOpus Final Clean Architecture
TRUE professional design - NO repeated icons, clean layout
"""

from diagrams import Diagram, Edge
from diagrams.onprem.client import Users
from diagrams.programming.framework import React
from diagrams.programming.language import NodeJS
from diagrams.onprem.database import MongoDB
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Nginx
from diagrams.aws.storage import S3
from diagrams.aws.integration import SQS
from diagrams.programming.framework import Flask
from diagrams.custom import Custom
import urllib.request
import os

# Ultra-clean graph settings
graph_attr = {
    "fontsize": "13",
    "fontname": "Arial",
    "bgcolor": "white",
    "pad": "2.0",
    "nodesep": "3.5",
    "ranksep": "4.0",
    "splines": "ortho",
    "rankdir": "LR",
    "compound": "true",
}

node_attr = {
    "fontsize": "11",
    "fontname": "Arial Bold",
    "shape": "box",
    "style": "rounded,filled",
    "fillcolor": "#ffffff",
    "color": "#3b82f6",
    "penwidth": "2.5",
    "width": "2.2",
    "height": "1.1",
}

edge_attr = {
    "fontsize": "9",
    "fontname": "Arial",
    "penwidth": "2.5",
}

with Diagram(
    "StreamOpus Platform Architecture",
    filename="streamopus_final",
    outformat="png",
    show=False,
    direction="LR",
    graph_attr=graph_attr,
    node_attr=node_attr,
    edge_attr=edge_attr,
):
    # ==========================================
    # EACH ICON USED EXACTLY ONCE
    # ==========================================

    # Column 1: Users
    users = Users("Multi-Platform\nUsers")

    # Column 2: Frontend
    frontend = React("Next.js 15\nReact 19\nTypeScript\nPort 3000")

    # Column 3: Backend Gateway
    backend = NodeJS("Express 5\nNode.js\nGraphQL + WebSocket\nPort 8000")

    # Column 4: Streaming
    streaming = Nginx("MediaMTX\nWebRTC/RTMP\n8889 | 1935")

    # Column 5: Data Layer
    database = MongoDB("MongoDB\nPrimary DB\n27017")
    cache = Redis("Redis\nCache + Queue\n6379")

    # Column 6: Storage & Queue
    storage = S3("Cloudflare R2\nObject Storage\nRecordings")
    queue = SQS("BullMQ\nBackground Jobs\nBull + Redis")

    # Column 7: AI Services (Combined Python services)
    ai_services = Flask("AI Microservices\nPython + Flask\n\nWhisper (5002)\nCoqui TTS (5001)\nTranslator (5003)")

    # ==========================================
    # CLEAN DATA FLOW - NO CROSSING
    # ==========================================

    # User → Frontend
    users >> Edge(label="HTTPS", color="#10b981", penwidth="4") >> frontend

    # Frontend → Backend
    frontend >> Edge(label="GraphQL\nWebSocket\nREST", color="#7c3aed", penwidth="3") >> backend

    # Frontend ↔ Streaming
    frontend >> Edge(label="WebRTC\nStreaming", color="#8b5cf6", penwidth="3") >> streaming
    streaming >> Edge(label="Metadata", color="#8b5cf6", style="dashed") >> backend

    # Backend → Data Layer
    backend >> Edge(label="CRUD", color="#059669") >> database
    backend >> Edge(label="Sessions", color="#dc2626") >> cache

    # Backend → Storage
    backend >> Edge(label="Upload\nMedia", color="#f97316") >> storage

    # Backend → Queue
    backend >> Edge(label="Queue\nJobs", color="#dc2626") >> queue

    # Queue → AI Services
    queue >> Edge(label="Processing\nJobs", color="#6366f1", penwidth="3") >> ai_services

    # AI Services → Data
    ai_services >> Edge(label="Results", color="#3b82f6") >> database

    # AI Services → Storage
    ai_services >> Edge(label="Generated\nAudio", color="#f97316") >> storage

    # Storage → AI Services (Download)
    storage >> Edge(label="Download\nfor Processing", color="#f97316", style="dashed") >> ai_services

    # Storage → Frontend (Presigned URLs)
    storage >> Edge(label="Presigned\nURLs", color="#f97316", style="dotted") >> frontend

print("\n" + "="*75)
print("✅ FINAL CLEAN ARCHITECTURE - PRODUCTION READY!")
print("="*75)
print("\n📊 File: streamopus_final.png")
print("\n✨ Design Principles:")
print("   ✓ Each icon used EXACTLY ONCE - no duplicates")
print("   ✓ Left-to-right flow - easy to read")
print("   ✓ Orthogonal connections - clean routing")
print("   ✓ Generous spacing - professional look")
print("   ✓ Color-coded data flows")
print("   ✓ Grouped services where appropriate")
print("\n🎯 Technology Stack (No Repeats):")
print("   1. Users (Multi-platform clients)")
print("   2. React (Next.js frontend)")
print("   3. NodeJS (Express backend with GraphQL + WebSocket)")
print("   4. Nginx (MediaMTX streaming)")
print("   5. MongoDB (Primary database)")
print("   6. Redis (Cache + sessions)")
print("   7. S3 (Cloudflare R2 storage)")
print("   8. SQS (BullMQ job queue)")
print("   9. Flask (Python AI microservices)")
print("\n📈 Data Flow:")
print("   Users → Frontend → Backend → Data/Storage/Queue → AI → Results")
print("="*75 + "\n")
