import express from 'express';
import cors from 'cors';
import { Queue } from 'bullmq';
import { pipeline } from '@xenova/transformers';
import prisma from './db/db.mjs';
// 1. Import the Gemini SDK
import { GoogleGenerativeAI } from '@google/generative-ai';

const app = express();
app.use(cors());
app.use(express.json());

const redisConnection = { host: 'redis', port: 6379, maxRetriesPerRequest: null };
const crawlQueue = new Queue('wiki-crawler-v3', { connection: redisConnection });

// 2. Initialize Gemini using your environment variable
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
// We use gemini-1.5-flash because it is built for high-speed text processing
const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash" });

// 1. AI Singleton for the API
class VectorAI {
    static instance = null;
    static async getInstance() {
        if (this.instance === null) {
            console.log("[API] Loading Neural Network into memory...");
            this.instance = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
            console.log("[API] Neural Network loaded.");
        }
        return this.instance;
    }
}

app.get('/search', async (req, res) => {
    const { q } = req.query;

    if (!q || typeof q !== 'string') {
        return res.status(400).json({ error: 'A search query (q) is required.' });
    }

    try {
        console.log(`[API] Semantic Search for: "${q}"`);

        // 2. Convert the user's query into a vector
        const ai = await VectorAI.getInstance();
        const output = await ai(q, { pooling: 'mean', normalize: true });
        const embeddingArray = Array.from(output.data);
        const embeddingString = `[${embeddingArray.join(',')}]`;

        // 3. Query PostgreSQL using Cosine Distance (<=>)
        // Cosine distance: 0 means identical, 2 means completely opposite.
        // We convert it to a similarity score: 1 - distance.
        const results = await prisma.$queryRawUnsafe(`
            SELECT 
                title, 
                url, 
                LEFT(content, 250) AS snippet,
                1 - (embedding <=> $1::vector) AS similarity_score
            FROM "Article"
            ORDER BY embedding <=> $1::vector ASC
            LIMIT 100;
        `, embeddingString);

        // 4. Dynamic Threshold for the Crawler
        // If the best match is below our confidence threshold, trigger the worker.
        const hasGoodMatch = results.length > 0 && results[0].similarity_score > 0.4;

        if (!hasGoodMatch) {
            console.log(`[API] Low confidence match. Resolving semantic query to Wikipedia title...`);
            
            try {
                // Use Wikipedia's full-text search to understand the semantic sentence
                const wikiSearchApi = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json&srlimit=1`;
                const wikiRes = await fetch(wikiSearchApi);
                const wikiData = await wikiRes.json();
                
                // Extract the best matching article title
                if (wikiData.query && wikiData.query.search && wikiData.query.search.length > 0) {
                    const exactTitle = wikiData.query.search[0].title;
                    const formattedTopic = exactTitle.replace(/\s+/g, '_');
                    const targetUrl = `https://en.wikipedia.org/wiki/${formattedTopic}`;
                    
                    console.log(`[API] Resolved concept to: ${targetUrl}. Dispatching worker.`);
                    
                    await crawlQueue.add('crawl', { url: targetUrl });

                    return res.status(202).json({
                        status: "crawling",
                        message: `No highly relevant results found. Dispatched crawler to ${targetUrl}`,
                        targetUrl: targetUrl,
                        results: results 
                    });
                } else {
                    return res.status(404).json({
                        status: "not_found",
                        message: "Could not resolve this concept to any known Wikipedia article.",
                        results: results
                    });
                }
            } catch (err) {
                console.error("[API] Wikipedia resolution failed:", err);
                return res.status(500).json({ error: "Failed to resolve target URL." });
            }
        }

        console.log(`[API] Cache Hit. Top match score: ${results[0].similarity_score.toFixed(3)}`);
        return res.status(200).json({
            status: "success",
            query: q,
            results: results
        });

    } catch (error) {
        console.error('[API Error]:', error);
        res.status(500).json({ error: 'Internal server error during search execution.' });
    }
});

// 3. The New RAG Endpoint
app.post('/chat', async (req, res) => {
    const { message } = req.body;

    if (!message || typeof message !== 'string') {
        return res.status(400).json({ error: 'A user message is required.' });
    }

    try {
        console.log(`[RAG] Processing question: "${message}"`);

        // Phase 1: RETRIEVAL
        const ai = await VectorAI.getInstance();
        const output = await ai(message, { pooling: 'mean', normalize: true });
        const embeddingArray = Array.from(output.data);
        const embeddingString = `[${embeddingArray.join(',')}]`;

        const results = await prisma.$queryRawUnsafe(`
            SELECT title, url, LEFT(content, 1500) AS snippet, 1 - (embedding <=> $1::vector) AS similarity_score
            FROM "Article"
            ORDER BY embedding <=> $1::vector ASC
            LIMIT 3;
        `, embeddingString);

        const hasGoodMatch = results.length > 0 && results[0].similarity_score > 0.4;

        if (!hasGoodMatch) {
            // Trigger the crawler just like the search engine does
            const wikiSearchApi = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(message)}&utf8=&format=json&srlimit=1`;
            const wikiRes = await fetch(wikiSearchApi);
            const wikiData = await wikiRes.json();
            
            if (wikiData.query && wikiData.query.search && wikiData.query.search.length > 0) {
                const targetUrl = `https://en.wikipedia.org/wiki/${wikiData.query.search[0].title.replace(/\s+/g, '_')}`;
                await crawlQueue.add('crawl', { url: targetUrl });
                return res.status(202).json({
                    status: "crawling",
                    answer: "I don't have enough data in my knowledge base to answer this yet. I have dispatched a crawler to read Wikipedia and learn about this topic. Please ask me again in a few seconds.",
                    sources: []
                });
            }
        }

        // Phase 2: AUGMENTED GENERATION
        // Combine the text from the top 3 Wikipedia articles into one string
        const contextString = results.map(r => `Source: ${r.title}\nText: ${r.snippet}`).join('\n\n');

        // The Strict System Prompt
        const prompt = `
            You are a strict, highly accurate academic research assistant. 
            You must answer the user's question using ONLY the context provided below. 
            If the answer is not fully contained in the context, you must state: "I do not have enough data to answer this."
            Do not use your internal training data. Do not hallucinate.

            CONTEXT:
            ${contextString}

            USER QUESTION:
            ${message}
        `;

        console.log(`[RAG] Sending context to LLM...`);
        const result = await model.generateContent(prompt);
        const responseText = result.response.text();

        return res.status(200).json({
            status: "success",
            answer: responseText,
            // Only send back the unique URLs that we actually fetched from the DB
            sources: [...new Set(results.map(r => r.url))] 
        });

    } catch (error) {
        console.error('[RAG Error]:', error);
        res.status(500).json({ error: 'Internal server error during RAG execution.' });
    }
});

app.listen(3001, '0.0.0.0', () => {
    console.log(`Semantic Search API running on port 3001`);
});