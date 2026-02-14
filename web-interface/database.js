const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');

class Database {
    constructor() {
        this.pool = null;
    }

    async initialize() {
        this.pool = new Pool({
            host: process.env.POSTGRES_HOST || 'postgres',
            port: parseInt(process.env.POSTGRES_PORT || '5432'),
            database: process.env.POSTGRES_DB || 'ragn8n',
            user: process.env.POSTGRES_USER || 'ragn8n',
            password: process.env.POSTGRES_PASSWORD || 'ragn8n_secret'
        });
        
        await this.pool.query('SELECT 1');
        console.log('Database connected');
    }

    async createDocument(doc) {
        const result = await this.pool.query(
            `INSERT INTO documents (id, filename, original_filename, mime_type, file_size, storage_path, processing_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [doc.id, doc.filename, doc.original_filename, doc.mime_type, doc.file_size, doc.storage_path, doc.processing_status]
        );
        return result.rows[0];
    }

    async getDocuments() {
        const result = await this.pool.query(
            `SELECT id, filename, original_filename, mime_type, file_size, processing_status, created_at
             FROM documents ORDER BY created_at DESC`
        );
        return result.rows;
    }

    async getDocument(id) {
        const result = await this.pool.query('SELECT * FROM documents WHERE id = $1', [id]);
        return result.rows[0];
    }

    async updateDocumentStatus(id, status, errorMessage = null) {
        await this.pool.query(
            'UPDATE documents SET processing_status = $1, error_message = $2 WHERE id = $3',
            [status, errorMessage, id]
        );
    }

    async deleteDocument(id) {
        await this.pool.query('DELETE FROM documents WHERE id = $1', [id]);
    }

    async createConversation(title) {
        const result = await this.pool.query(
            'INSERT INTO conversations (title) VALUES ($1) RETURNING id',
            [title.substring(0, 50)]
        );
        return result.rows[0].id;
    }

    async getConversations() {
        const result = await this.pool.query(
            'SELECT * FROM conversations ORDER BY updated_at DESC'
        );
        return result.rows;
    }

    async addMessage(conversationId, role, content, contextDocuments = null) {
        await this.pool.query(
            'INSERT INTO messages (conversation_id, role, content, context_documents) VALUES ($1, $2, $3, $4)',
            [conversationId, role, content, JSON.stringify(contextDocuments)]
        );
        await this.pool.query(
            'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
            [conversationId]
        );
    }

    async getMessages(conversationId) {
        const result = await this.pool.query(
            'SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
            [conversationId]
        );
        return result.rows;
    }

    async getDocumentChunks(documentId) {
        const result = await this.pool.query(
            'SELECT * FROM document_chunks WHERE document_id = $1 ORDER BY chunk_index',
            [documentId]
        );
        return result.rows;
    }
}

module.exports = { Database };
