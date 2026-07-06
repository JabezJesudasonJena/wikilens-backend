FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update -y && apt-get install -y openssl

# RUN apk add --no-cache openssl

COPY package*.json ./

RUN npm install

COPY . . 

RUN npx prisma generate

EXPOSE 3001
