# Wiki RAG Assistant (Backend)

## Overview
Wiki RAG Assistant is an autonomous, production-grade Retrieval-Augmented Generation (RAG) engine. Unlike standard API wrappers that hallucinate when data is missing, this backend implements a self-healing asynchronous pipeline. It dynamically discovers, vectorizes, and indexes knowledge from Wikipedia in real-time when vector similarity confidence drops below the required mathematical threshold.

## Architecture & System Design
The backend is a decoupled, fault-tolerant system built for heavy NLP workloads and high-throughput vector math.

*   **API Layer (Express.js):** Intercepts client queries, computes intent using an in-memory Transformer model, and executes Cosine Similarity searches against the vector database.
*   **Vector Database (PostgreSQL + pgvector):** Stores 384-dimensional mathematical embeddings with a 5-minute TTL Redis caching layer to minimize NLP embedding overhead.
*   **Autonomous Cache-Miss Resolution:** When the similarity score drops below 40%, the API rejects the query, resolves the conceptual intent via Wikipedia's native Search API, and dispatches an asynchronous scraping job.
*   **Job Queue (BullMQ + Redis):** Manages the heavy DOM parsing (Cheerio) and Neural Network vectorization (`@xenova/transformers`) asynchronously, isolated from the main API thread.
*   **Zero-Hallucination Guardrails:** Uses Google's Gemini 2.5 Flash API with strict system prompts to synthesize answers exclusively from retrieved database chunks. If data is absent, it throws a deterministic refusal.

## Tech Stack
*   **Core:** Node.js, Express.js
*   **Database:** PostgreSQL (with `pgvector`), Prisma ORM
*   **Queue & Cache:** Redis, BullMQ
*   **Machine Learning:** `@xenova/transformers` (local `all-MiniLM-L6-v2` via ONNX), Google Gemini 2.5 Flash API
*   **Infrastructure:** Docker, Docker Compose

## API Endpoints

### `GET /search`
Executes a mathematical vector search against indexed Wikipedia concepts.
*   **Parameters:** `?q=<query>`
*   **Behavior:** Returns Top-K vector matches based on Cosine Similarity. If the top match score is < 0.4, it returns `202 Accepted` and dispatches a background web crawler.

### `POST /chat`
The primary strict RAG endpoint.
*   **Payload:** `{ "message": "query string" }`
*   **Behavior:** Fetches top vector matches, builds a strict context window, and synthesizes a verified answer via the Gemini LLM. Returns citations matching the exact database row retrieved. Throws an explicit refusal if the context lacks factual backing.

## Environment Variables
Create a `.env` file in the root directory:
```env
DATABASE_URL="postgresql://user:password@localhost:5432/wikidb?schema=public"
GEMINI_API_KEY="your_google_gemini_api_key"
