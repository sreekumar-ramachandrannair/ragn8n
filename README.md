# Ragn8n - Private Local AI Document Interrogation System

A fully private, local AI agent system for interrogating sensitive documents using Multimodal (text, image, audio and video) Retrieval-Augmented Generation (RAG) without relying on external APIs.

## Features

- **100% Local Processing**: All data stays on your machine - no external APIs
- **Multimodal Support**: PDF, DOCX, TXT, images, audio, video
- **RAG Pipeline**: Retrieval-augmented generation with semantic search
- **Modern Web Interface**: Clean, dark-themed UI for document management
- **Real-time Updates**: WebSocket-powered live updates

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     Ragn8n Architecture                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────┐  │
│  │   N8N    │───▶│  Ollama  │◀───│Embedding │◀───│   MinIO   │  │
│  │Workflow  │    │   LLM    │    │ Service  │    │  Storage  │  │
│  └──────────┘    └──────────┘    └──────────┘    └──────────┘  │
│       │                                        │                 │
│       ▼                                        ▼                 │
│  ┌──────────┐                           ┌──────────┐            │
│  │  Redis   │                           │PostgreSQL│            │
│  │  Cache   │                           │   +      │            │
│  └──────────┘                           │ pgvector │            │
│                                          └──────────┘            │
│                                                │                   │
│                                                ▼                   │
│                                         ┌──────────┐            │
│                                         │    Web   │            │
│                                         │Interface │            │
│                                         └──────────┘            │
└─────────────────────────────────────────────────────────────────┘
```

## Services

| Service | Port | Description |
|---------|------|-------------|
| Web Interface | 3000 | Document interrogation UI |
| N8N | 5678 | Workflow automation |
| Ollama | 11434 | Local LLM engine |
| PostgreSQL | 5432 | Vector database |
| Redis | 6379 | Cache & sessions |
| MinIO | 9000/9001 | S3 storage |
| Dockling | 8080 | Document extraction |
| Embedding Service | 8000 | Text embeddings |

## Quick Start

### Prerequisites

- Docker & Docker Compose
- 16GB+ RAM recommended
- 50GB+ disk space

### Setup

1. Clone and navigate to the project:
```bash
cd ragn8n
```

2. Configure environment (optional - defaults work out of the box):
```bash
cp .env.example .env
# Edit .env with your preferences
```

3. Start all services:
```bash
docker-compose up -d
```

4. Wait for services to initialize (first start takes longer):
```bash
docker-compose logs -f
```

5. Access the web interface:
```
http://localhost:3000
```

### Download AI Models

Ollama needs models downloaded. Run:
```bash
docker exec -it ragn8n-ollama ollama pull llama3.2
docker exec -it ragn8n-ollama ollama pull nomic-embed-text
```

## Usage

### 1. Upload Documents

Drag and drop files onto the upload zone or click to browse. Supported formats:
- **Documents**: PDF, DOCX, TXT
- **Images**: PNG, JPG, JPEG, GIF
- **Video**: MP4, WebM
- **Audio**: MP3, WAV

### 2. Query Documents

Ask questions in natural language. The system will:
1. Search relevant document chunks using semantic similarity
2. Use Ollama to generate context-aware answers
3. Cite sources in the response

### 3. Manage Conversations

- View past conversations in the sidebar
- Click to continue any conversation
- All data stays local

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| POSTGRES_DB | ragn8n | Database name |
| POSTGRES_USER | ragn8n | Database user |
| POSTGRES_PASSWORD | ragn8n_secret | Database password |
| MINIO_USER | minioadmin | MinIO access key |
| MINIO_PASSWORD | minioadmin123 | MinIO secret key |
| OLLAMA_MODEL | llama3.2:latest | LLM model |
| OLLAMA_EMBED_MODEL | nomic-embed-text | Embedding model |

### Changing Models

Edit `.env` and rebuild:
```bash
docker-compose down
docker-compose build
docker-compose up -d
```

## Security Considerations

- All services run locally on your network
- No data leaves your infrastructure
- Use strong passwords in production
- Consider network isolation with custom Docker networks

## Troubleshooting

### Services won't start
```bash
docker-compose logs <service-name>
```

### Check service health
```bash
docker-compose ps
```

### Reset everything
```bash
docker-compose down -v
docker-compose up -d
```

### View logs
```bash
docker-compose logs -f [service-name]
```

## Project Structure

```
ragn8n/
├── docker-compose.yml      # Main orchestration
├── .env                     # Environment config
├── init/
│   └── schema.sql          # PostgreSQL schema
├── embedding-service/       # Python embedding API
│   ├── Dockerfile
│   ├── main.py
│   └── requirements.txt
├── web-interface/           # Node.js web app
│   ├── Dockerfile
│   ├── server.js
│   ├── public/
│   │   └── index.html
│   └── package.json
└── n8n/
    └── workflows/           # N8N automation
```

## License

MIT License - Use freely for private and commercial projects.
