FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3-venv \
 && python3 -m venv /opt/media && /opt/media/bin/pip install --no-cache-dir 'yt-dlp[default]==2026.12.12' \
 && rm -rf /var/lib/apt/lists/*
ENV PATH="/opt/media/bin:${PATH}"
WORKDIR /app
COPY package.json ./
COPY src/lib/studio.ts ./src/lib/
COPY streaming/*.mjs ./streaming/
USER node
CMD ["node","streaming/server.mjs"]
