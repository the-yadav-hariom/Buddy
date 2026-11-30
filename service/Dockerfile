FROM node:24-alpine

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
COPY public ./public

EXPOSE 4000
CMD ["node", "src/index.ts"]
