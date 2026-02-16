FROM node:20-alpine AS builder

WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm install

COPY . .

ARG NEXT_PUBLIC_NETWORK=dev
ENV NEXT_PUBLIC_NETWORK=$NEXT_PUBLIC_NETWORK

RUN npm run build

FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

EXPOSE 3000

# Drop root privileges
USER node

CMD ["node", "server.js"]
