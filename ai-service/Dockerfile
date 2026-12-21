# WasteLess AI – Python AI service (Starlette + Uvicorn, pandas, scikit-learn, Pillow, docx/pptx/reportlab, FFmpeg, Tesseract)
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tesseract-ocr tesseract-ocr-hin libraqm0 && rm -rf /var/lib/apt/lists/*
WORKDIR /svc
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py studio.py ./
COPY fonts ./fonts
EXPOSE 8001
# Only the web server should reach this service; keep it off the public internet.
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001"]
