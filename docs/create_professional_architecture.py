#!/usr/bin/env python3
"""
StreamOpus Professional Architecture Diagram
Following AWS/Discord/AlgoMaster best practices
Using actual technology brand colors and clean design
"""

from diagrams import Diagram, Cluster, Edge, Node
from diagrams.custom import Custom
from diagrams.programming.framework import React
from diagrams.programming.language import NodeJS, Python, TypeScript, JavaScript
from diagrams.onprem.database import MongoDB
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Nginx
from diagrams.onprem.queue import Kafka  # Better visual for queue
from diagrams.aws.storage import S3
from diagrams.onprem.client import Users
import os

# Professional color scheme (muted, professional colors)
COLORS = {
    "primary": "#667eea",      # Professional purple
    "secondary": "#764ba2",    # Deep purple
    "success": "#10b981",      # Green
    "warning": "#f59e0b",      # Orange
    "info": "#3b82f6",         # Blue
    "danger": "#ef4444",       # Red
    "dark": "#1e293b",         # Dark blue-gray
}

# Graph attributes for clean, professional look
graph_attr = {
    "fontsize": "16",
    "fontname": "Arial",
    "bgcolor": "#ffffff",
    "pad": "1.2",
    "nodesep": "1.0",
    "ranksep": "1.8",
    "splines": "polyline",  # Clean orthogonal lines like AWS diagrams
    "rankdir": "TB",
    "concentrate": "false",  # Don't merge edges
}

node_attr = {
    "fontsize": "13",
    "fontname": "Arial Bold",
    "shape": "box",
    "style": "rounded,filled",
    "fillcolor": "#ffffff",
    "color": "#e5e7eb",
    "penwidth": "2",
}

edge_attr = {
    "fontsize": "11",
    "fontname": "Arial",
    "fontcolor": "#6b7280",
}

# Cluster styling
cluster_attr = {
    "fontsize": "14",
    "fontname": "Arial Bold",
    "style": "rounded",
    "bgcolor": "#f9fafb",
    "penwidth": "2",
    "pencolor": "#d1d5db",
    "labeljust": "l",
}

with Diagram(
    "StreamOpus Platform Architecture",
    filename="opus_architecture_professional",
    outformat="png",
    show=False,
    direction="TB",
    graph_attr=graph_attr,
    node_attr=node_attr,
    edge_attr=edge_attr,
    curvestyle="ortho",
):

    # ============================================
    # LAYER 1: USERS
    # ============================================
    users = Users("Multi-Platform Users\nWeb • Mobile • Desktop")

    # ============================================
    # LAYER 2: FRONTEND
    # ============================================
    with Cluster("Frontend Layer", graph_attr={**cluster_attr, "bgcolor": "#eff6ff"}):
        nextjs = React("Next.js 15 + React 19\nTypeScript 5.7.2\nPort 3000")

        with Cluster("Client Libraries", graph_attr={**cluster_attr, "bgcolor": "#dbeafe"}):
            apollo = JavaScript("Apollo Client")
            socketio = TypeScript("Socket.io Client")

    # ============================================
    # LAYER 3: BACKEND API
    # ============================================
    with Cluster("Backend API Layer", graph_attr={**cluster_attr, "bgcolor": "#fef3c7"}):
        express = NodeJS("Express 5\nNode.js Runtime\nPort 8000")

        with Cluster("API Services", graph_attr={**cluster_attr, "bgcolor": "#fde68a"}):
            graphql = JavaScript("GraphQL Server\n(Apollo)")
            websocket = TypeScript("WebSocket Server\n(Socket.io)")
            rest = NodeJS("REST API\n(File Upload)")

    # ============================================
    # LAYER 4: INFRASTRUCTURE
    # ============================================
    with Cluster("Infrastructure Services", graph_attr={**cluster_attr, "bgcolor": "#f0fdfa"}):
        with Cluster("Streaming", graph_attr={**cluster_attr, "bgcolor": "#ccfbf1"}):
            mediamtx = Nginx("MediaMTX\nWebRTC/RTMP\n8889 | 1935")

        with Cluster("Data Layer", graph_attr={**cluster_attr, "bgcolor": "#d1fae5"}):
            mongodb = MongoDB("MongoDB\nPrimary DB\n27017")
            redis = Redis("Redis\nCache\n6379")

        with Cluster("Storage & Queue", graph_attr={**cluster_attr, "bgcolor": "#a7f3d0"}):
            r2 = S3("Cloudflare R2\nObject Storage")
            bull = Kafka("BullMQ\nJob Queue")

    # ============================================
    # LAYER 5: AI SERVICES
    # ============================================
    with Cluster("AI Microservices (Python + Flask)", graph_attr={**cluster_attr, "bgcolor": "#ede9fe"}):
        whisper = Python("Faster Whisper\nTranscription • 5002")
        tts = Python("Coqui TTS\nVoice Synthesis • 5001")
        translator = Python("deep-translator\nTranslation • 5003")

    # ============================================
    # CONNECTIONS - Clean, labeled data flow
    # ============================================

    # User to Frontend
    users >> Edge(label="HTTPS", color=COLORS["success"], penwidth="3", style="bold") >> nextjs

    # Frontend to Client Libraries
    nextjs >> Edge(style="dashed", color=COLORS["dark"]) >> apollo
    nextjs >> Edge(style="dashed", color=COLORS["dark"]) >> socketio

    # Frontend to Backend
    apollo >> Edge(label="GraphQL\nQueries", color=COLORS["primary"], penwidth="2.5") >> graphql
    socketio >> Edge(label="WebSocket\nEvents", color=COLORS["warning"], penwidth="2.5") >> websocket
    nextjs >> Edge(label="REST\nUploads", color=COLORS["info"], penwidth="2.5") >> rest
    nextjs >> Edge(label="WebRTC\nStreaming", color="#8b5cf6", penwidth="2.5") >> mediamtx

    # Backend to Services
    express >> Edge(style="dashed", color=COLORS["dark"]) >> graphql
    express >> Edge(style="dashed", color=COLORS["dark"]) >> websocket
    express >> Edge(style="dashed", color=COLORS["dark"]) >> rest

    # Backend to Data Layer
    graphql >> Edge(label="CRUD", color=COLORS["success"]) >> mongodb
    websocket >> Edge(label="Sessions", color=COLORS["danger"]) >> redis
    express >> Edge(label="Data", color=COLORS["success"]) >> mongodb

    # Backend to Storage & Queue
    rest >> Edge(label="Upload", color="#f97316") >> r2
    express >> Edge(label="Queue", color=COLORS["danger"]) >> bull
    bull >> Edge(label="Status", color=COLORS["danger"], style="dashed") >> redis

    # Streaming
    mediamtx >> Edge(label="Metadata", color="#8b5cf6", style="dashed") >> express

    # Queue to AI Services
    bull >> Edge(label="Jobs", color=COLORS["primary"]) >> whisper
    bull >> Edge(label="Jobs", color=COLORS["primary"]) >> tts
    bull >> Edge(label="Jobs", color=COLORS["primary"]) >> translator

    # AI Services to Data/Storage
    whisper >> Edge(label="Results", color=COLORS["info"]) >> mongodb
    translator >> Edge(label="Results", color=COLORS["info"]) >> mongodb
    tts >> Edge(label="Audio", color="#f97316") >> r2

    # Download for processing
    r2 >> Edge(label="Download", color="#f97316", style="dashed") >> whisper
    r2 >> Edge(label="Download", color="#f97316", style="dashed") >> tts

    # Frontend gets presigned URLs
    r2 >> Edge(label="Presigned\nURLs", color="#f97316", style="dotted") >> nextjs

print("\n" + "="*80)
print("✅ PROFESSIONAL ARCHITECTURE DIAGRAM GENERATED!")
print("="*80)
print("\n📊 File: opus_architecture_professional.png")
print("\n🎨 Design Principles Applied:")
print("   ✓ AWS-style clean layout")
print("   ✓ Professional color scheme")
print("   ✓ Consistent icon sizing")
print("   ✓ Clear layer grouping")
print("   ✓ Labeled data flow arrows")
print("   ✓ Orthogonal line routing")
print("   ✓ Minimal visual clutter")
print("\n📋 Architecture Layers:")
print("   1. Users (Multi-platform)")
print("   2. Frontend (Next.js + React + TypeScript)")
print("   3. Backend API (Express + GraphQL + WebSocket)")
print("   4. Infrastructure (Streaming, Data, Storage, Queue)")
print("   5. AI Services (Python Microservices)")
print("\n" + "="*80 + "\n")
