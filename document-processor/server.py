from flask import Flask, request, jsonify
from flask_cors import CORS
import pdfplumber
from docx import Document
from PIL import Image
import io
import json
import os
import re
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

CHUNK_SIZE = 1000

@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'healthy'})

@app.route('/extract', methods=['POST'])
def extract():
    data = request.get_json()
    file_url = data.get('url', '')
    
    if not file_url:
        return jsonify({'error': 'No file URL provided'}), 400
    
    try:
        if file_url.startswith('minio://'):
            file_path = file_url.replace('minio://', '')
            file_buffer = download_from_minio(file_path)
            
            if file_path.endswith('.pdf'):
                result = extract_pdf(file_buffer)
            elif file_path.endswith(('.docx', '.doc')):
                result = extract_docx(file_buffer)
            elif file_path.endswith('.txt'):
                result = extract_text(file_buffer)
            elif file_path.lower().endswith(('.png', '.jpg', '.jpeg', '.gif')):
                result = extract_image(file_buffer, file_path)
            else:
                return jsonify({'error': 'Unsupported file type'}), 400
            
            return jsonify(result)
        else:
            return jsonify({'error': 'Invalid URL scheme'}), 400
            
    except Exception as e:
        logger.error(f"Extraction error: {e}")
        return jsonify({'error': str(e)}), 500

def download_from_minio(file_path):
    from minio import Minio
    import os
    
    client = Minio(
        os.getenv('MINIO_ENDPOINT', 'minio:9000'),
        access_key=os.getenv('MINIO_ACCESS_KEY', 'minioadmin'),
        secret_key=os.getenv('MINIO_SECRET_KEY', 'minioadmin123'),
        secure=False
    )
    
    bucket = os.getenv('MINIO_BUCKET', 'documents')
    response = client.get_object(bucket, file_path)
    return response.read()

def extract_pdf(buffer):
    text_content = []
    tables = []
    
    with pdfplumber.open(io.BytesIO(buffer)) as pdf:
        for page_num, page in enumerate(pdf.pages, 1):
            text = page.extract_text()
            if text:
                text_content.append({
                    'page': page_num,
                    'text': text
                })
            
            page_tables = page.extract_tables()
            for table in page_tables:
                tables.append({
                    'page': page_num,
                    'table': table
                })
    
    full_text = '\n\n'.join([p['text'] for p in text_content])
    return {
        'type': 'pdf',
        'pages': text_content,
        'tables': tables,
        'full_text': full_text,
        'chunks': chunk_text(full_text)
    }

def extract_docx(buffer):
    doc = Document(io.BytesIO(buffer))
    paragraphs = []
    
    for para in doc.paragraphs:
        if para.text.strip():
            paragraphs.append(para.text)
    
    tables = []
    for table in doc.tables:
        table_data = []
        for row in table.rows:
            row_data = [cell.text for cell in row.cells]
            table_data.append(row_data)
        tables.append(table_data)
    
    return {
        'type': 'docx',
        'paragraphs': paragraphs,
        'tables': tables,
        'full_text': '\n\n'.join(paragraphs)
    }

def extract_text(buffer):
    text = buffer.decode('utf-8', errors='ignore')
    return {
        'type': 'text',
        'full_text': text,
        'chunks': chunk_text(text)
    }

def extract_image(buffer, file_path):
    import pytesseract
    
    img = Image.open(io.BytesIO(buffer))
    
    try:
        extracted_text = pytesseract.image_to_string(img)
        full_text = extracted_text.strip() if extracted_text.strip() else f"Image file: {os.path.basename(file_path)}, {img.size[0]}x{img.size[1]} pixels"
    except Exception as e:
        logger.warning(f"OCR failed for {file_path}: {e}")
        full_text = f"Image file: {os.path.basename(file_path)}, {img.size[0]}x{img.size[1]} pixels"
    
    return {
        'type': 'image',
        'filename': os.path.basename(file_path),
        'format': img.format,
        'size': img.size,
        'mode': img.mode,
        'full_text': full_text,
        'chunks': chunk_text(full_text)
    }

def chunk_text(text):
    chunks = []
    sentences = re.split(r'(?<=[.!?])\s+', text)
    current_chunk = ''
    
    for sentence in sentences:
        if len(current_chunk) + len(sentence) > CHUNK_SIZE:
            if current_chunk:
                chunks.append(current_chunk.strip())
            current_chunk = sentence
        else:
            current_chunk += ' ' + sentence
    
    if current_chunk:
        chunks.append(current_chunk.strip())
    
    return chunks

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8080)
