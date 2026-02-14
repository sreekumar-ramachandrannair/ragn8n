import os
import json
import logging
from typing import List, Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import httpx
import psycopg2
from psycopg2.extras import RealDictCursor
import numpy as np

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

OLLAMA_HOST = os.getenv("OLLAMA_HOST", "ollama:11434")
OLLAMA_EMBED_MODEL = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")
OLLAMA_LLM_MODEL = os.getenv("OLLAMA_LLM_MODEL", "llama3.2:latest")

DATABASE_CONFIG = {
    "host": os.getenv("POSTGRES_HOST", "postgres"),
    "port": int(os.getenv("POSTGRES_PORT", "5432")),
    "database": os.getenv("POSTGRES_DB", "ragn8n"),
    "user": os.getenv("POSTGRES_USER", "ragn8n"),
    "password": os.getenv("POSTGRES_PASSWORD", "ragn8n_secret"),
}

class EmbeddingRequest(BaseModel):
    text: str
    document_id: Optional[str] = None

class EmbeddingResponse(BaseModel):
    embedding: List[float]
    model: str

class SearchRequest(BaseModel):
    query: str
    top_k: int = 5
    document_id: Optional[str] = None

class SearchResult(BaseModel):
    document_id: str
    chunk_id: str
    content: str
    score: float
    page_number: Optional[int] = None

class SearchResponse(BaseModel):
    results: List[SearchResult]
    query: str

class GenerateRequest(BaseModel):
    prompt: str
    system_prompt: Optional[str] = None
    context_documents: Optional[List[str]] = None

class GenerateResponse(BaseModel):
    response: str
    model: str

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting embedding service...")
    init_database()
    yield
    logger.info("Shutting down embedding service...")

app = FastAPI(title="Multimodal Embedding Service", lifespan=lifespan)

def get_db_connection():
    return psycopg2.connect(**DATABASE_CONFIG)

def init_database():
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT 1")
        cursor.close()
        conn.close()
        logger.info("Database connection successful")
    except Exception as e:
        logger.error(f"Database connection failed: {e}")
        raise

def get_embedding_dim() -> int:
    return 768

@app.get("/health")
async def health():
    return {"status": "healthy"}

@app.post("/embed", response_model=EmbeddingResponse)
async def create_embedding(request: EmbeddingRequest):
    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(
                f"http://{OLLAMA_HOST}/api/embeddings",
                json={"model": OLLAMA_EMBED_MODEL, "prompt": request.text},
                timeout=60.0
            )
            response.raise_for_status()
            result = response.json()
            return EmbeddingResponse(
                embedding=result.get("embedding", []),
                model=OLLAMA_EMBED_MODEL
            )
    except httpx.HTTPError as e:
        logger.error(f"Ollama embedding error: {e}")
        raise HTTPException(status_code=500, detail=f"Embedding generation failed: {str(e)}")

@app.post("/search", response_model=SearchResponse)
async def search_documents(request: SearchRequest):
    try:
        async with httpx.AsyncClient() as client:
            embed_response = await client.post(
                f"http://{OLLAMA_HOST}/api/embeddings",
                json={"model": OLLAMA_EMBED_MODEL, "prompt": request.query},
                timeout=60.0
            )
            embed_response.raise_for_status()
            query_embedding = embed_response.json().get("embedding", [])
    except httpx.HTTPError as e:
        raise HTTPException(status_code=500, detail=f"Query embedding failed: {str(e)}")

    conn = get_db_connection()
    cursor = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        if request.document_id:
            cursor.execute("""
                SELECT id, document_id, content, page_number,
                       1 - (embedding <=> %s::vector) as score
                FROM document_chunks
                WHERE document_id = %s
                ORDER BY embedding <=> %s::vector
                LIMIT %s
            """, (query_embedding, request.document_id, query_embedding, request.top_k))
        else:
            cursor.execute("""
                SELECT id, document_id, content, page_number,
                       1 - (embedding <=> %s::vector) as score
                FROM document_chunks
                ORDER BY embedding <=> %s::vector
                LIMIT %s
            """, (query_embedding, query_embedding, request.top_k))
        
        rows = cursor.fetchall()
        results = [
            SearchResult(
                document_id=row["document_id"],
                chunk_id=str(row["id"]),
                content=row["content"],
                score=float(row["score"]),
                page_number=row["page_number"]
            )
            for row in rows
        ]
        
        return SearchResponse(results=results, query=request.query)
    finally:
        cursor.close()
        conn.close()

@app.post("/generate", response_model=GenerateResponse)
async def generate_response(request: GenerateRequest):
    try:
        prompt = request.prompt
        if request.context_documents:
            context = "\n\n".join([f"Document {i+1}:\n{doc}" for i, doc in enumerate(request.context_documents)])
            prompt = f"""Context information:
{context}

Based on the above context, please answer the following question:
{request.prompt}"""

        async with httpx.AsyncClient() as client:
            response = await client.post(
                f"http://{OLLAMA_HOST}/api/generate",
                json={
                    "model": OLLAMA_LLM_MODEL,
                    "prompt": prompt,
                    "system": request.system_prompt or "You are a helpful AI assistant that answers questions based on the provided documents.",
                    "stream": False
                },
                timeout=120.0
            )
            response.raise_for_status()
            result = response.json()
            return GenerateResponse(
                response=result.get("response", ""),
                model=result.get("model", "llama3.2:latest")
            )
    except httpx.HTTPError as e:
        raise HTTPException(status_code=500, detail=f"Generation failed: {str(e)}")

class IngestRequest(BaseModel):
    document_id: str
    chunks: List[dict]

@app.post("/documents/ingest")
async def ingest_document(request: IngestRequest):
    document_id = request.document_id
    chunks = request.chunks
    conn = get_db_connection()
    cursor = conn.cursor()
    
    try:
        for chunk in chunks:
            cursor.execute("""
                INSERT INTO document_chunks (document_id, chunk_index, content, content_type, embedding, page_number, section_title, metadata)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """, (
                document_id,
                chunk.get("chunk_index", 0),
                chunk.get("content", ""),
                chunk.get("content_type", "text"),
                chunk.get("embedding"),
                chunk.get("page_number"),
                chunk.get("section_title"),
                json.dumps(chunk.get("metadata", {}))
            ))
        
        conn.commit()
        return {"status": "success", "document_id": document_id, "chunks_ingested": len(chunks)}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Ingest failed: {str(e)}")
    finally:
        cursor.close()
        conn.close()

@app.get("/documents")
async def list_documents():
    conn = get_db_connection()
    cursor = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        cursor.execute("""
            SELECT id, filename, original_filename, mime_type, file_size, 
                   processing_status, created_at
            FROM documents
            ORDER BY created_at DESC
        """)
        rows = cursor.fetchall()
        return {"documents": [dict(row) for row in rows]}
    finally:
        cursor.close()
        conn.close()

@app.delete("/documents/{document_id}")
async def delete_document(document_id: str):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    try:
        cursor.execute("DELETE FROM documents WHERE id = %s", (document_id,))
        conn.commit()
        return {"status": "success", "document_id": document_id}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Delete failed: {str(e)}")
    finally:
        cursor.close()
        conn.close()
