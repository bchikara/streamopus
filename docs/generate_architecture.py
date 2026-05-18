#!/usr/bin/env python3
"""
StreamOpus Platform - Complete Architecture Diagram
Accurate representation with proper tech icons
"""

from diagrams import Diagram, Cluster, Edge
from diagrams.onprem.client import Users
from diagrams.programming.framework import React, Flask
from diagrams.programming.language import NodeJS, Python, TypeScript, JavaScript
from diagrams.onprem.database import MongoDB
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Nginx
from diagrams.onprem.queue import RabbitMQ  # Using as proxy for Bull
from diagrams.aws.storage import S3
from diagrams.onprem.analytics import Spark  # For FFmpeg
from diagrams.saas.cdn import Cloudflare
from diagrams.onprem.compute import Server

# Graph attributes - Horizontal layout
graph_attr_h = {
    "fontsize": "18",
    "bgcolor": "white",
    "pad": "1.0",
    "nodesep": "1.5",
    "ranksep": "2.5",
    "splines": "spline",
    "rankdir": "LR",  # Left to Right
}

# Graph attributes - Vertical layout
graph_attr_v = {
    "fontsize": "18",
    "bgcolor": "white",
    "pad": "1.0",
    "nodesep": "1.5",
    "ranksep": "2.5",
    "splines": "spline",
    "rankdir": "TB",  # Top to Bottom
}

node_attr = {
    "fontsize": "12",
    "fontname": "Sans-Serif bold",
}

# Color scheme for different data flows
colors = {
    "https": "#10B981",      # Green
    "graphql": "#7C3AED",    # Purple
    "websocket": "#F59E0B",  # Orange
    "rest": "#3B82F6",       # Blue
    "webrtc": "#8B5CF6",     # Violet
    "storage": "#F97316",    # Deep Orange
    "database": "#059669",   # Emerald
    "queue": "#DC2626",      # Red
    "ai": "#6366F1",         # Indigo
}

def create_architecture(direction="horizontal"):
    """Create architecture diagram with specified direction"""

    graph_attr = graph_attr_h if direction == "horizontal" else graph_attr_v
    filename = f"opus_architecture_{direction}"
    title = f"StreamOpus Platform Architecture - {direction.capitalize()} Layout"

    with Diagram(
        title,
        filename=filename,
        outformat="png",
        show=False,
        direction="LR" if direction == "horizontal" else "TB",
        graph_attr=graph_attr,
        node_attr=node_attr,
    ):

        # ==============================================================
        # LAYER 1: USERS
        # ==============================================================
        users = Users("Users\n(Web, Mobile, Desktop)")

        # ==============================================================
        # LAYER 2: FRONTEND
        # ==============================================================
        with Cluster("Frontend Application (Port 3000)", graph_attr={"bgcolor": "#EEF2FF"}):
            nextjs = React("Next.js 15\nReact 19\nTypeScript 5.7.2")

            with Cluster("Client Libraries"):
                apollo_client = JavaScript("Apollo\nGraphQL Client")
                socketio_client = TypeScript("Socket.io\nClient")

            with Cluster("Browser APIs"):
                indexeddb = Server("IndexedDB\nLocal Storage")
                ffmpeg_wasm = Spark("FFmpeg.wasm\nVideo Processing")

        # ==============================================================
        # LAYER 3: BACKEND API
        # ==============================================================
        with Cluster("Backend API Server (Port 8000)", graph_attr={"bgcolor": "#FEF3C7"}):
            express = NodeJS("Express 5\nNode.js\nTypeScript")

            with Cluster("API Services"):
                graphql_server = JavaScript("Apollo\nGraphQL Server")
                socketio_server = TypeScript("Socket.io\nWebSocket")
                rest_api = NodeJS("REST API\nFile Upload")

        # ==============================================================
        # LAYER 4: EXTERNAL SERVICES
        # ==============================================================
        with Cluster("Streaming & Media", graph_attr={"bgcolor": "#F0FDFA"}):
            mediamtx = Nginx("MediaMTX\nWebRTC/RTMP\nPorts 8889/1935")
            ffmpeg = Spark("FFmpeg\nVideo Processing")

        # ==============================================================
        # LAYER 5: DATA LAYER
        # ==============================================================
        with Cluster("Data Persistence", graph_attr={"bgcolor": "#F0FDF4"}):
            mongodb = MongoDB("MongoDB\nPort 27017\nPrimary Database")
            redis = Redis("Redis\nPort 6379\nCache & Sessions")

        # ==============================================================
        # LAYER 6: STORAGE
        # ==============================================================
        with Cluster("Object Storage", graph_attr={"bgcolor": "#FFF7ED"}):
            r2 = S3("Cloudflare R2\nS3-Compatible\nRecordings & Media")

        # ==============================================================
        # LAYER 7: MESSAGE QUEUE
        # ==============================================================
        bull_queue = RabbitMQ("BullMQ\nJob Queue\n(Bull + Redis)")

        # ==============================================================
        # LAYER 8: AI MICROSERVICES
        # ==============================================================
        with Cluster("AI Microservices (Python + Flask)", graph_attr={"bgcolor": "#EFF6FF"}):
            whisper = Python("Faster Whisper\nTranscription\nPort 5002")
            coqui = Flask("Coqui TTS\nVoice Synthesis\nPort 5001")
            translator = Python("deep-translator\nTranslation\nPort 5003")

        # ==============================================================
        # DATA FLOW CONNECTIONS
        # ==============================================================

        # User to Frontend
        users >> Edge(label="HTTPS", color=colors["https"], penwidth="3") >> nextjs

        # Frontend to Backend
        nextjs >> Edge(label="GraphQL", color=colors["graphql"]) >> graphql_server
        nextjs >> Edge(label="WebSocket", color=colors["websocket"]) >> socketio_server
        nextjs >> Edge(label="REST", color=colors["rest"]) >> rest_api

        # Frontend Client Libraries
        apollo_client >> Edge(color=colors["graphql"], style="dotted") >> graphql_server
        socketio_client >> Edge(color=colors["websocket"], style="dotted") >> socketio_server

        # Frontend to Streaming
        nextjs >> Edge(label="WebRTC", color=colors["webrtc"]) >> mediamtx

        # Frontend Local Storage
        nextjs >> Edge(label="Cache", color="#94A3B8", style="dashed") >> indexeddb
        nextjs >> Edge(label="Process", color="#94A3B8", style="dashed") >> ffmpeg_wasm

        # Backend to Database
        graphql_server >> Edge(label="CRUD", color=colors["database"]) >> mongodb
        socketio_server >> Edge(label="Sessions", color=colors["database"]) >> redis
        express >> Edge(label="Data", color=colors["database"]) >> mongodb

        # Backend to Storage
        rest_api >> Edge(label="Upload", color=colors["storage"]) >> r2
        r2 >> Edge(label="Presigned URLs", color=colors["storage"], style="dashed") >> nextjs

        # Backend to Queue
        express >> Edge(label="Queue Jobs", color=colors["queue"]) >> bull_queue
        bull_queue >> Edge(label="Status", color=colors["queue"], style="dotted") >> redis

        # Backend to FFmpeg
        express >> Edge(label="Process", color="#64748B", style="dashed") >> ffmpeg

        # Streaming to Backend
        mediamtx >> Edge(label="Metadata", color=colors["webrtc"], style="dashed") >> express

        # Queue to AI Services
        bull_queue >> Edge(label="Transcribe", color=colors["ai"]) >> whisper
        bull_queue >> Edge(label="Synthesize", color=colors["ai"]) >> coqui
        bull_queue >> Edge(label="Translate", color=colors["ai"]) >> translator

        # AI Services to Database
        whisper >> Edge(label="Results", color=colors["ai"]) >> mongodb
        translator >> Edge(label="Results", color=colors["ai"]) >> mongodb

        # AI Services to Storage
        coqui >> Edge(label="Audio Files", color=colors["storage"]) >> r2

        # R2 to AI Services (Download for processing)
        r2 >> Edge(label="Download", color=colors["storage"], style="dashed") >> whisper
        r2 >> Edge(label="Download", color=colors["storage"], style="dashed") >> coqui

        # FFmpeg processing
        ffmpeg >> Edge(label="Processed Media", color="#64748B", style="dashed") >> r2

# Generate both horizontal and vertical layouts
print("\n" + "="*70)
print("🎨 GENERATING STREAMOPUS ARCHITECTURE DIAGRAMS")
print("="*70)

print("\n📊 Generating Horizontal Layout...")
create_architecture("horizontal")
print("✅ Horizontal layout: opus_architecture_horizontal.png")

print("\n📊 Generating Vertical Layout...")
create_architecture("vertical")
print("✅ Vertical layout: opus_architecture_vertical.png")

print("\n" + "="*70)
print("✅ ARCHITECTURE DIAGRAMS GENERATED SUCCESSFULLY!")
print("="*70)
print("\n🏗️  Complete Tech Stack Included:")
print("   ├─ Users (Multi-platform)")
print("   ├─ Frontend: Next.js 15 + React 19 + TypeScript 5.7.2")
print("   │  ├─ Apollo Client (GraphQL)")
print("   │  ├─ Socket.io Client (WebSocket)")
print("   │  ├─ IndexedDB (Local Storage)")
print("   │  └─ FFmpeg.wasm (Browser Processing)")
print("   ├─ Backend: Express 5 + Node.js + TypeScript")
print("   │  ├─ Apollo Server (GraphQL)")
print("   │  ├─ Socket.io Server (WebSocket)")
print("   │  └─ REST API (File Upload)")
print("   ├─ Streaming: MediaMTX (WebRTC/RTMP)")
print("   ├─ Processing: FFmpeg")
print("   ├─ Database: MongoDB (Primary)")
print("   ├─ Cache: Redis (Sessions & Queue)")
print("   ├─ Storage: Cloudflare R2 (S3-compatible)")
print("   ├─ Queue: BullMQ (Bull + Redis)")
print("   └─ AI Services (Python + Flask):")
print("      ├─ Faster Whisper (Transcription - Port 5002)")
print("      ├─ Coqui TTS (Voice Synthesis - Port 5001)")
print("      └─ deep-translator (Translation - Port 5003)")
print("\n🎨 Features:")
print("   ✅ Proper icons for each technology")
print("   ✅ Color-coded data flows")
print("   ✅ Both horizontal and vertical layouts")
print("   ✅ Complete system overview")
print("="*70 + "\n")
