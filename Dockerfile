# WasteLess AI – web server (Node.js). The React dashboard is pre-built in public/app/app.js.
# ffmpeg is used by AI Studio for video edits (trim, reel size, music, logo, fades, compression).
FROM node:22-alpine
RUN apk add --no-cache ffmpeg font-noto font-noto-devanagari
WORKDIR /app
COPY . .
ENV NODE_ENV=production PORT=3000 DB_FILE=/data/wasteless.db UPLOAD_DIR=/data/uploads DOCUMENT_DIR=/data/documents \
    AI_SERVICE_URL=http://ai:8001
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://localhost:3000/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
