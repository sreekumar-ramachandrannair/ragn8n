const Minio = require('minio');

class MinIOClient {
    constructor() {
        this.client = null;
        this.bucket = process.env.MINIO_BUCKET || 'documents';
    }

    async initialize() {
        this.client = new Minio.Client({
            endPoint: process.env.MINIO_ENDPOINT || 'minio',
            port: parseInt(process.env.MINIO_PORT || '9000'),
            useSSL: false,
            accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
            secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin123'
        });

        const exists = await this.client.bucketExists(this.bucket);
        if (!exists) {
            await this.client.makeBucket(this.bucket);
        }
        console.log('MinIO client initialized');
    }

    async uploadFile(filePath, buffer, contentType) {
        return new Promise((resolve, reject) => {
            this.client.putObject(this.bucket, filePath, buffer, {
                'Content-Type': contentType
            }, (err, etag) => {
                if (err) reject(err);
                else resolve(etag);
            });
        });
    }

    async downloadFile(filePath) {
        return new Promise((resolve, reject) => {
            const chunks = [];
            this.client.getObject(this.bucket, filePath, (err, stream) => {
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

    async deleteFile(filePath) {
        return new Promise((resolve, reject) => {
            this.client.removeObject(this.bucket, filePath, (err) => {
                if (err) reject(err);
                else resolve();
            });
        });
    }

    async listFiles(prefix = '') {
        return new Promise((resolve, reject) => {
            const files = [];
            const stream = this.client.listObjects(this.bucket, prefix, true);
            stream.on('data', obj => files.push(obj));
            stream.on('end', () => resolve(files));
            stream.on('error', reject);
        });
    }
}

module.exports = { MinIOClient };
