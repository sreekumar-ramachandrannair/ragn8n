const pdf = require('pdf-parse');
const mammoth = require('mammoth');
const AdmZip = require('adm-zip');

class DocumentProcessor {
    constructor() {
        this.chunkSize = 1000;
        this.chunkOverlap = 100;
    }

    async processDocument(documentId, filePath, mimeType) {
        const chunks = [];

        if (mimeType === 'application/pdf') {
            return this.processPDF(documentId, filePath);
        } else if (mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
            return this.processDOCX(documentId, filePath);
        } else if (mimeType.startsWith('text/')) {
            return this.processText(documentId, filePath);
        } else if (mimeType.startsWith('image/')) {
            return this.processImage(documentId, filePath);
        } else if (mimeType.startsWith('video/')) {
            return this.processVideo(documentId, filePath);
        } else if (mimeType.startsWith('audio/')) {
            return this.processAudio(documentId, filePath);
        } else if (mimeType === 'application/zip') {
            return this.processZip(documentId, filePath);
        }

        return chunks;
    }

    async processPDF(documentId, filePath) {
        const chunks = [];
        try {
            const response = await fetch(process.env.DOCUMENT_PROCESSOR_URL || 'http://document-processor:8080/extract', {
                method: 'POST',
                body: JSON.stringify({ url: `minio://${filePath}` }),
                headers: { 'Content-Type': 'application/json' }
            });
            
            const data = await response.json();
            const text = data.full_text || '';
            
            if (!text) {
                throw new Error('No text extracted from PDF');
            }
            
            const textChunks = this.chunkText(text);
            
            for (let i = 0; i < textChunks.length; i++) {
                chunks.push({
                    document_id: documentId,
                    chunk_index: i,
                    content: textChunks[i],
                    content_type: 'text',
                    page_number: data.pages && data.pages[i] ? data.pages[i].page : undefined,
                    metadata: { source: 'pdf' }
                });
            }
        } catch (error) {
            console.error('PDF processing error:', error);
            throw error;
        }
        return chunks;
    }

    async processDOCX(documentId, filePath) {
        const chunks = [];
        try {
            const fileBuffer = await this.downloadFromMinio(filePath);
            const result = await mammoth.extractRawText({ buffer: fileBuffer });
            const textChunks = this.chunkText(result.value);
            
            for (let i = 0; i < textChunks.length; i++) {
                chunks.push({
                    document_id: documentId,
                    chunk_index: i,
                    content: textChunks[i],
                    content_type: 'text',
                    metadata: { source: 'docx' }
                });
            }
        } catch (error) {
            console.error('DOCX processing error:', error);
            throw error;
        }
        return chunks;
    }

    async processText(documentId, filePath) {
        const chunks = [];
        try {
            const fileBuffer = await this.downloadFromMinio(filePath);
            const text = fileBuffer.toString('utf-8');
            const textChunks = this.chunkText(text);
            
            for (let i = 0; i < textChunks.length; i++) {
                chunks.push({
                    document_id: documentId,
                    chunk_index: i,
                    content: textChunks[i],
                    content_type: 'text',
                    metadata: { source: 'text' }
                });
            }
        } catch (error) {
            console.error('Text processing error:', error);
            throw error;
        }
        return chunks;
    }

    async processImage(documentId, filePath) {
        try {
            const response = await fetch(process.env.DOCUMENT_PROCESSOR_URL || 'http://document-processor:8080/extract', {
                method: 'POST',
                body: JSON.stringify({ url: `minio://${filePath}` }),
                headers: { 'Content-Type': 'application/json' }
            });
            
            const data = await response.json();
            const text = data.full_text || data.description || `[Image file: ${filePath}]`;
            const textChunks = this.chunkText(text);
            
            return textChunks.map((content, i) => ({
                document_id: documentId,
                chunk_index: i,
                content: content,
                content_type: 'text',
                metadata: { source: 'image', path: filePath }
            }));
        } catch (error) {
            console.error('Image processing error:', error);
            return [{
                document_id: documentId,
                chunk_index: 0,
                content: `[Image file: ${filePath}]`,
                content_type: 'image',
                metadata: { source: 'image', path: filePath }
            }];
        }
    }

    async processVideo(documentId, filePath) {
        try {
            const response = await fetch(process.env.DOCUMENT_PROCESSOR_URL || 'http://document-processor:8080/extract', {
                method: 'POST',
                body: JSON.stringify({ url: `minio://${filePath}` }),
                headers: { 'Content-Type': 'application/json' }
            });
            
            const data = await response.json();
            const text = data.full_text || `[Video file: ${filePath}]`;
            
            return [{
                document_id: documentId,
                chunk_index: 0,
                content: text,
                content_type: 'text',
                metadata: { source: 'video', path: filePath }
            }];
        } catch (error) {
            return [{
                document_id: documentId,
                chunk_index: 0,
                content: `[Video file: ${filePath}]`,
                content_type: 'video',
                metadata: { source: 'video', path: filePath }
            }];
        }
    }

    async processAudio(documentId, filePath) {
        return [{
            document_id: documentId,
            chunk_index: 0,
            content: `[Audio file: ${filePath}]`,
            content_type: 'audio',
            metadata: { source: 'audio', path: filePath }
        }];
    }

    async processZip(documentId, filePath) {
        const chunks = [];
        try {
            const fileBuffer = await this.downloadFromMinio(filePath);
            const zip = new AdmZip(fileBuffer);
            const entries = zip.getEntries();
            
            let index = 0;
            for (const entry of entries) {
                if (!entry.isDirectory) {
                    const content = entry.getData().toString('utf-8');
                    if (content.length > 0) {
                        const textChunks = this.chunkText(content);
                        for (const chunk of textChunks) {
                            chunks.push({
                                document_id: documentId,
                                chunk_index: index++,
                                content: chunk,
                                content_type: 'text',
                                metadata: { source: 'zip', filename: entry.entryName }
                            });
                        }
                    }
                }
            }
        } catch (error) {
            console.error('Zip processing error:', error);
        }
        return chunks;
    }

    chunkText(text) {
        const chunks = [];
        const sentences = text.split(/(?<=[.!?])\s+/);
        let currentChunk = '';
        
        for (const sentence of sentences) {
            if (currentChunk.length + sentence.length > this.chunkSize) {
                if (currentChunk) {
                    chunks.push(currentChunk.trim());
                }
                currentChunk = sentence;
            } else {
                currentChunk += ' ' + sentence;
            }
        }
        
        if (currentChunk) {
            chunks.push(currentChunk.trim());
        }
        
        return chunks;
    }

    async downloadFromMinio(filePath) {
        const Minio = require('minio');
        const client = new Minio.Client({
            endPoint: process.env.MINIO_ENDPOINT || 'minio',
            port: parseInt(process.env.MINIO_PORT || '9000'),
            useSSL: false,
            accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
            secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin123'
        });

        return new Promise((resolve, reject) => {
            const chunks = [];
            const bucket = process.env.MINIO_BUCKET || 'documents';
            client.getObject(bucket, filePath, (err, stream) => {
                if (err) {
                    reject(err);
                    return;
                }
                stream.on('data', chunk => chunks.push(chunk));
                stream.on('end', () => resolve(Buffer.concat(chunks)));
                stream.on('error', reject);
            });
        });
    }
}

module.exports = { DocumentProcessor };
