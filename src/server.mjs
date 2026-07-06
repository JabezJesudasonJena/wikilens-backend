import express from 'express';
import cors from 'cors';
import { Queue } from 'bullmq';
import { pipeline } from '@xenova/transformers';
import prisma from './db/db.mjs';

const app = express();
app.use(cors());
app.use(express.json());

const redisConnection = { host: 'redis', port: 6379, maxRetriesPerRequest: null };
const crawlQueue = new Queue('wiki-crawler-v3', { connection: redisConnection });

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
            LIMIT 10;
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

app.listen(3001, '0.0.0.0', () => {
    console.log(`Semantic Search API running on port 3001`);
});