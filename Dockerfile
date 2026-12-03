FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4186

WORKDIR /app

COPY --chown=node:node game/ ./game/
COPY --chown=node:node characters/public/ ./characters/public/
COPY --chown=node:node characters/art/ ./characters/art/
COPY --chown=node:node arena/dist/ ./arena/dist/
COPY --chown=node:node arena/art/ ./arena/art/
COPY --chown=node:node effects/ ./effects/

USER node
EXPOSE 4186

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node --input-type=module -e "const response = await fetch('http://127.0.0.1:' + process.env.PORT + '/', {method:'HEAD', signal:AbortSignal.timeout(4000)}); if (!response.ok) process.exit(1);"

CMD ["node", "game/server.mjs", "--host", "0.0.0.0"]
