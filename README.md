```markdown
# SemanticSearch Engine 🧠 🔍

An autonomous, AI-powered semantic search engine built from scratch. This system crawls Wikipedia, processes text through a local Machine Learning pipeline, stores the data as high-dimensional mathematical vectors, and retrieves results based on contextual meaning rather than exact keyword matches.

## 🏗 System Architecture

The architecture consists of a distributed, decoupled backend designed for scalability and fault tolerance:

1. **The Client (Next.js):** Sends natural language queries to the Express API.
2. **The Brain (Express API + Local ML):** Converts the user's sentence into a 384-dimensional vector using an in-memory Neural Network. Calculates the Cosine Similarity against the database.
3. **The Autonomous Scraper (Redis + BullMQ):** If the API determines its confidence score is too low (< 40% match), it dynamically resolves the user's intent using Wikipedia's Search API, dispatches a background job to a Redis queue, and triggers the Web Crawler.
4. **The NLP Worker (Transformers.js + Cheerio):** Bypasses WAFs, parses the DOM, strips HTML, truncates tokens, generates vector embeddings, and performs a raw SQL upsert into the Vector Database.
5. **The Storage (PostgreSQL + pgvector):** Stores raw text alongside vector embeddings, utilizing a GIN index for rapid mathematical distance calculations.

## ✨ Core Features

* **True Semantic Search:** Understands concepts and context, not just keywords (e.g., searching "the study of the physical world" returns "Physics").
* **Self-Healing Data Pipeline:** When a query yields no relevant results (Cache Miss), the system autonomously hunts down the missing information on the web, indexes it, and adds it to the database in real-time.
* **100% Local Machine Learning:** Utilizes Hugging Face's `Transformers.js` and the `all-MiniLM-L6-v2` model natively in Node.js via ONNX runtime. No expensive OpenAI API keys required.
* **Asynchronous Processing:** Built on BullMQ and Redis to handle heavy NLP embedding tasks without blocking the main API thread.
* **Fully Dockerized:** Seamlessly boots up across different operating systems with isolated volumes and networks.

## 🛠 Tech Stack

* **Frontend:** Next.js (App Router), React, Tailwind CSS, TypeScript
* **Backend:** Node.js, Express.js
* **Database:** PostgreSQL (with `pgvector` extension), Prisma ORM
* **Queue/Message Broker:** Redis, BullMQ
* **Machine Learning:** `@xenova/transformers` (ONNX Runtime, Debian-based container)
* **Web Scraping:** Cheerio
* **Infrastructure:** Docker, Docker Compose

---

## 🚀 Getting Started

### Prerequisites
* Docker and Docker Compose installed on your machine.
* Node.js v20+ (for local frontend development).

### 1. Boot up the Infrastructure
Start the PostgreSQL Vector database and Redis server using Docker.
```bash
docker-compose up -d

```

### 2. Configure the Environment

Create a `.env` file in the root backend directory:

```env
DATABASE_URL="postgresql://user:password@localhost:5432/wikidb?schema=public"

```

### 3. Initialize the Vector Database

Push the Prisma schema to the `pgvector` container to create the tables and the `Unsupported("vector")` columns.

```bash
npm install
npx prisma generate
npx prisma db push

```

### 4. Start the ML Worker & API

The worker requires a Debian-based environment (`node:22-bookworm-slim`) to successfully compile the C++ ONNX runtime for the neural networks.

Open two separate terminals:

**Terminal 1: The Worker**
On the first run, this will download the AI model weights directly from Hugging Face into memory.

```bash
node worker.js

```

*(Optional: Run `node seed.js` to begin the initial data population from a root URL).*

**Terminal 2: The API**

```bash
node server.js

```

The API will run on `http://localhost:3001`.

### 5. Start the Next.js UI

Navigate to your frontend directory:

```bash
cd search-ui
npm install
npm run dev

```

Open `http://localhost:3000` to interact with the engine.

---

## 📡 API Endpoints

### `GET /search`

Executes a semantic vector search against the database.

* **Query Params:** `?q=<your search concept>`
* **Response:** Returns an array of articles sorted by mathematically calculated Cosine Similarity scores.
* **Cache Miss Behavior:** Returns `202 Accepted` if the top result falls below the `0.4` confidence threshold, indicating that the autonomous web crawler has been dispatched.

---

## 🧠 Lessons Learned & Technical Hurdles

* **Alpine vs. Debian for ML:** Discovered that lightweight Alpine Linux images (using `musl`) crash when running heavy C++ ML libraries like ONNX. Transitioned the worker to a slim Debian image (`glibc`) to achieve stability.
* **Bypassing ORM Limitations:** Because Prisma does not natively support the `pgvector` array type natively in its standard `.create()` methods, engineered secure, raw SQL implementations (`$executeRawUnsafe`) while manually generating Node `crypto` UUIDs to maintain database integrity.
* **Translating Semantic Intent for Scrapers:** Realized that semantic sentences ("the machine that computes") cannot be used as direct URLs for web scraping. Implemented Wikipedia's full-text search API as a middle-layer to translate abstract human concepts into concrete URL targets for the BullMQ workers.

## 📜 License

This project is open-source and available under the MIT License.

```

```