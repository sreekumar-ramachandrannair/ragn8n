require('dotenv').config();
const express = require('express');
const multer = require('multer');
const { MinIOClient } = require('./minio-client');
const { Database } = require('./database');
const { DocumentProcessor } = require('./document-processor');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const minio = new MinIOClient();
const db = new Database();
const processor = new DocumentProcessor();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

async function init() {
    await minio.initialize();
    await db.initialize();
    console.log('Services initialized');
}

app.get('/api/health', (req, res) => {
    res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.post('/api/upload', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const documentId = uuidv4();
        const fileName = req.file.originalname;
        const filePath = `documents/${documentId}/${fileName}`;

        await minio.uploadFile(filePath, req.file.buffer, req.file.mimetype);

        const document = await db.createDocument({
            id: documentId,
            filename: fileName,
            original_filename: fileName,
            mime_type: req.file.mimetype,
            file_size: req.file.size,
            storage_path: filePath,
            processing_status: 'uploaded'
        });

        io.emit('documentUploaded', { documentId, filename: fileName });

        res.json({ 
            success: true, 
            documentId, 
            filename: fileName,
            message: 'Document uploaded successfully. Processing started.' 
        });

        processor.processDocument(documentId, filePath, req.file.mimetype)
            .then(async (chunks) => {
                console.log(`Processing ${chunks.length} chunks for document ${documentId}`);
                
                if (chunks.length === 0) {
                    console.error('No chunks extracted from document');
                    await db.updateDocumentStatus(documentId, 'failed', 'No content extracted from document');
                    io.emit('documentProcessed', { documentId, status: 'failed', error: 'No content extracted' });
                    return;
                }

                for (const chunk of chunks) {
                    const embedResponse = await fetch(process.env.EMBEDDING_SERVICE_URL + '/embed', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text: chunk.content, document_id: documentId })
                    });
                    if (!embedResponse.ok) {
                        const err = await embedResponse.text();
                        throw new Error(`Embedding failed: ${err}`);
                    }
                    const embedResult = await embedResponse.json();
                    chunk.embedding = embedResult.embedding;
                }

                const ingestResponse = await fetch(process.env.EMBEDDING_SERVICE_URL + '/documents/ingest', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ document_id: documentId, chunks })
                });
                
                if (!ingestResponse.ok) {
                    const err = await ingestResponse.text();
                    throw new Error(`Ingest failed: ${err}`);
                }

                await db.updateDocumentStatus(documentId, 'completed');
                io.emit('documentProcessed', { documentId, status: 'completed', chunks: chunks.length });
            })
            .catch(async (err) => {
                console.error('Processing error:', err);
                await db.updateDocumentStatus(documentId, 'failed', err.message);
                io.emit('documentProcessed', { documentId, status: 'failed', error: err.message });
            });

    } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/documents', async (req, res) => {
    try {
        const documents = await db.getDocuments();
        res.json({ documents });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/documents/:id', async (req, res) => {
    try {
        const document = await db.getDocument(req.params.id);
        if (!document) {
            return res.status(404).json({ error: 'Document not found' });
        }
        res.json(document);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/documents/:id', async (req, res) => {
    try {
        const document = await db.getDocument(req.params.id);
        if (document) {
            await minio.deleteFile(document.storage_path);
        }
        await db.deleteDocument(req.params.id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/chat', async (req, res) => {
    try {
        const { message, conversationId, topK = 5 } = req.body;
        
        let convId = conversationId;
        if (!convId) {
            convId = await db.createConversation(message.substring(0, 50));
        }

        const searchResponse = await fetch(process.env.EMBEDDING_SERVICE_URL + '/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: message, top_k: topK })
        });
        const searchResults = await searchResponse.json();

        const contextDocs = searchResults.results.map(r => r.content);

        const generateResponse = await fetch(process.env.EMBEDDING_SERVICE_URL + '/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                prompt: message, 
                context_documents: contextDocs 
            })
        });
        const generated = await generateResponse.json();

        await db.addMessage(convId, 'user', message);
        await db.addMessage(convId, 'assistant', generated.response, searchResults.results);

        res.json({
            conversationId: convId,
            response: generated.response,
            sources: searchResults.results
        });
    } catch (error) {
        console.error('Chat error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/conversations', async (req, res) => {
    try {
        const conversations = await db.getConversations();
        res.json({ conversations });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/conversations/:id/messages', async (req, res) => {
    try {
        const messages = await db.getMessages(req.params.id);
        res.json({ messages });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/download/:id', async (req, res) => {
    try {
        const document = await db.getDocument(req.params.id);
        if (!document) {
            return res.status(404).json({ error: 'Document not found' });
        }

        const fileBuffer = await minio.downloadFile(document.storage_path);
        res.setHeader('Content-Disposition', `attachment; filename="${document.original_filename}"`);
        res.setHeader('Content-Type', document.mime_type);
        res.send(fileBuffer);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

const PORT = process.env.PORT || 3000;

init().then(() => {
    server.listen(PORT, '0.0.0.0', () => {
        console.log(`Ragn8n Web Interface running on port ${PORT}`);
    });
}).catch(err => {
    console.error('Failed to initialize:', err);
    process.exit(1);
});
