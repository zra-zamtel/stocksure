# Mobile development/web container
FROM node:22-alpine

WORKDIR /app

# Install curl for health check
RUN apk add --no-cache curl

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Copy application files
COPY . .

EXPOSE 8081

ENV EXPO_PUBLIC_API_URL=http://localhost:8000 \
    CI=1

CMD ["npx", "expo", "start", "--web", "--port", "8081"]
