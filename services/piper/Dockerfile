FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    libsndfile1 curl && \
    rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir piper-tts flask pathvalidate

WORKDIR /app
COPY server.py .

# Pre-download voice model files directly from GitHub
RUN mkdir -p /app/voices && \
    curl -SL -o /app/voices/en_US-lessac-medium.onnx \
      "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx" && \
    curl -SL -o /app/voices/en_US-lessac-medium.onnx.json \
      "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json"

EXPOSE 5100
CMD ["python", "server.py"]
