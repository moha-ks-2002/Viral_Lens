FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
# Bake the embedding model into the image so the first upload isn't slow and runtime needs no download.
ENV NODE_ENV=production MODEL_CACHE_DIR=/models
RUN node --input-type=module -e "import { pipeline, env } from '@xenova/transformers'; env.cacheDir='/models'; await pipeline('feature-extraction','Xenova/all-MiniLM-L6-v2'); console.log('model cached')"
EXPOSE 4000
CMD ["node", "dist/index.js"]
